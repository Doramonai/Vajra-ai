/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * VoiceStreamManager
 * ------------------
 * Pure Audio-Only Web Audio API streaming engine for:
 *  1. Capturing live microphone audio via AudioContext + AudioWorkletProcessor
 *     (with automatic fallback & stall watchdog to ScriptProcessorNode)
 *     and downsampling/chunking into 16kHz signed 16-bit mono PCM frames.
 *  2. Gapless 24kHz PCM playback using an explicit buffer queue and
 *     sample-accurate AudioContext scheduling (with instant barge-in flush).
 *  3. Real-time capture & playback AnalyserNode hooks for waveform visualization.
 *
 * Strictly decoupled from any video, camera, or canvas elements.
 */

export const TARGET_CAPTURE_SAMPLE_RATE = 16000;
export const DEFAULT_PLAYBACK_SAMPLE_RATE = 24000;
export const DEFAULT_CAPTURE_CHUNK_SAMPLES = 1600; // 100ms at 16kHz

export type VoiceStreamState = 'idle' | 'initializing' | 'capturing' | 'paused' | 'error';
export type CaptureEngineType = 'audioworklet' | 'scriptprocessor' | null;
export type AcousticFidelityMode = 'high-fidelity' | 'voice-focus';

export interface AcousticAudioFeatures {
  rms: number;
  speechEnergy: number;
  musicHarmonicEnergy: number;
  ambientEnergy: number;
  isSpeechDetected: boolean;
  isMusicDetected: boolean;
  isAmbientDetected: boolean;
  activeMode: AcousticFidelityMode;
}

export interface PcmAudioChunk {
  /** Signed 16-bit little-endian PCM samples at 16kHz */
  pcm16: Int16Array;
  /** Underlying ArrayBuffer for binary WebSocket transfer */
  buffer: ArrayBuffer;
  /** Base64-encoded PCM16 payload for JSON-based transports */
  base64: string;
  /** Sample rate in Hz (always 16000) */
  sampleRate: number;
  /** Normalized RMS microphone energy [0..1] */
  rmsVolume: number;
  /** Epoch timestamp in milliseconds */
  timestamp: number;
}

export interface VoiceStreamDiagnostics {
  state: VoiceStreamState;
  captureEngine: CaptureEngineType;
  captureSampleRate: number | null;
  captureContextState: AudioContextState | 'none';
  playbackContextState: AudioContextState | 'none';
  chunksEmitted: number;
  bytesEmitted: number;
  lastChunkTimestamp: number | null;
  activeTrackLabel: string | null;
  activeTrackMuted: boolean;
  acousticMode?: AcousticFidelityMode;
}

export interface AudioTelemetryEvent {
  eventType: 'latency_spike' | 'buffer_underrun' | 'normal';
  latencyMs: number;
  bufferQueueSize: number;
  sampleRate: number;
  timestamp: number;
}

export interface VoiceStreamCallbacks {
  onPcmChunk?: (chunk: PcmAudioChunk) => void;
  onVolumeChange?: (rmsVolume: number) => void;
  onStateChange?: (state: VoiceStreamState) => void;
  onPlaybackStateChange?: (isPlaying: boolean) => void;
  onError?: (error: Error) => void;
  onAudioTelemetry?: (event: AudioTelemetryEvent) => void;
}

export interface VoiceStreamOptions {
  /** Number of 16kHz samples per emitted PCM chunk (default 1600 = 100ms) */
  chunkSamples?: number;
  /** Buffer size for ScriptProcessor fallback when AudioWorklet is unavailable (default 2048) */
  bufferSize?: 1024 | 2048 | 4096;
  /** Playback sample rate in Hz (default 24000 for Gemini Live PCM output) */
  playbackSampleRate?: number;
  /** Initial jitter buffer lead time in seconds before starting a new playback burst (default 0.04s) */
  playbackLeadTimeSec?: number;
  /** Enable AudioWorkletProcessor when supported (default true) */
  preferAudioWorklet?: boolean;
  /** Watchdog timeout (ms) before hot-swapping a stalled AudioWorklet to ScriptProcessor (default 1800ms) */
  workletStallTimeoutMs?: number;
  /** Acoustic capture fidelity profile: 'high-fidelity' preserves music & ambience; 'voice-focus' enables standard noise suppression (default: 'high-fidelity') */
  acousticMode?: AcousticFidelityMode;
}

interface QueuedPcmBuffer {
  float32: Float32Array;
  sampleRate: number;
}

/**
 * Self-contained AudioWorkletProcessor source executed on the dedicated Web Audio rendering thread.
 * Resamples from the AudioContext's native sampleRate (`sampleRate` global inside WorkletGlobalScope)
 * down to 16kHz, downmixes multi-channel mic inputs if needed, converts Float32 [-1, 1] -> signed Int16 PCM,
 * accumulates fixed-size chunks, zero-fills the keep-alive output, and transfers the ArrayBuffer to main thread.
 */
const AUDIO_WORKLET_PROCESSOR_SOURCE = `
class Pcm16CaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    this.targetRate = opts.targetSampleRate || 16000;
    this.chunkSize = opts.chunkSamples || 1600;
    this.outputChunk = new Int16Array(this.chunkSize);
    this.writeIndex = 0;
    this.sumSquares = 0;
    this.resampleOffset = 0;
  }

  flushChunk() {
    const count = this.writeIndex;
    const rmsVolume = count > 0 ? Math.sqrt(this.sumSquares / count) : 0;
    const transferCopy = this.outputChunk.slice(0, count);
    const buffer = transferCopy.buffer;
    this.port.postMessage({ pcmBuffer: buffer, rmsVolume }, [buffer]);
    this.writeIndex = 0;
    this.sumSquares = 0;
  }

  pushSample(floatSample) {
    const safe = Number.isFinite(floatSample) ? floatSample : 0;
    const clamped = safe < -1 ? -1 : safe > 1 ? 1 : safe;
    this.sumSquares += clamped * clamped;
    this.outputChunk[this.writeIndex++] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    if (this.writeIndex >= this.chunkSize) {
      this.flushChunk();
    }
  }

  process(inputs, outputs) {
    // Keep output strictly silent so routing to a zero-gain destination sink never produces feedback
    if (outputs && outputs[0]) {
      for (let ch = 0; ch < outputs[0].length; ch++) {
        outputs[0][ch].fill(0);
      }
    }

    const input = inputs[0];
    if (!input || input.length === 0 || !input[0] || input[0].length === 0) {
      return true;
    }

    const frameCount = input[0].length;
    let channelData = input[0];

    // Downmix to mono if device provides >1 channels so audio on channel 1 is never lost
    if (input.length > 1) {
      const mono = new Float32Array(frameCount);
      const inv = 1 / input.length;
      for (let i = 0; i < frameCount; i++) {
        let sum = 0;
        for (let c = 0; c < input.length; c++) {
          sum += input[c][i] || 0;
        }
        mono[i] = sum * inv;
      }
      channelData = mono;
    }

    const sourceRate = sampleRate; // WorkletGlobalScope global

    if (sourceRate === this.targetRate) {
      for (let i = 0; i < channelData.length; i++) {
        this.pushSample(channelData[i]);
      }
      return true;
    }

    // Streaming linear resampler from sourceRate -> 16kHz across render quanta
    const ratio = sourceRate / this.targetRate;
    let pos = this.resampleOffset;
    while (pos < channelData.length) {
      const low = Math.floor(pos);
      const high = low + 1 < channelData.length ? low + 1 : low;
      const frac = pos - low;
      const interpolated = channelData[low] * (1 - frac) + channelData[high] * frac;
      this.pushSample(interpolated);
      pos += ratio;
    }
    this.resampleOffset = pos - channelData.length;
    return true;
  }
}
registerProcessor('pcm16-capture-processor', Pcm16CaptureProcessor);
`;

/**
 * Downmixes multi-channel Float32 audio frames into a single mono Float32Array.
 */
export function downmixToMono(channels: readonly Float32Array[]): Float32Array {
  if (!channels || channels.length === 0) {
    return new Float32Array(0);
  }
  if (channels.length === 1) {
    return channels[0];
  }
  const length = channels[0].length;
  const mono = new Float32Array(length);
  const inv = 1 / channels.length;
  for (let i = 0; i < length; i++) {
    let sum = 0;
    for (let c = 0; c < channels.length; c++) {
      sum += channels.at(c)?.at(i) || 0;
    }
    mono.fill(sum * inv, i, i + 1);
  }
  return mono;
}

/**
 * Streaming resampler + fixed-size PCM16 chunk accumulator used by ScriptProcessor fallback
 * and deterministic tests. Preserves fractional resampling phase across frames.
 */
export class StreamingPcmChunker {
  private readonly targetRate: number;
  private readonly chunkSize: number;
  private readonly outputChunk: Int16Array;
  private writeIndex = 0;
  private sumSquares = 0;
  private resampleOffset = 0;

  constructor(
    targetRate: number = TARGET_CAPTURE_SAMPLE_RATE,
    chunkSize: number = DEFAULT_CAPTURE_CHUNK_SAMPLES
  ) {
    this.targetRate = targetRate > 0 ? targetRate : TARGET_CAPTURE_SAMPLE_RATE;
    this.chunkSize = chunkSize > 0 ? chunkSize : DEFAULT_CAPTURE_CHUNK_SAMPLES;
    this.outputChunk = new Int16Array(this.chunkSize);
  }

  public reset(): void {
    this.writeIndex = 0;
    this.sumSquares = 0;
    this.resampleOffset = 0;
  }

  public pushFrame(
    channelData: Float32Array,
    sourceRate: number
  ): Array<{ pcm16: Int16Array; rmsVolume: number }> {
    const emitted: Array<{ pcm16: Int16Array; rmsVolume: number }> = [];
    if (!channelData || channelData.length === 0) {
      return emitted;
    }

    const safeSourceRate = sourceRate > 0 ? sourceRate : this.targetRate;

    const pushSample = (rawSample: number) => {
      const safe = Number.isFinite(rawSample) ? rawSample : 0;
      const clamped = safe < -1 ? -1 : safe > 1 ? 1 : safe;
      this.sumSquares += clamped * clamped;
      this.outputChunk[this.writeIndex++] =
        clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);

      if (this.writeIndex >= this.chunkSize) {
        const rmsVolume = Math.sqrt(this.sumSquares / this.chunkSize);
        emitted.push({
          pcm16: this.outputChunk.slice(0, this.writeIndex),
          rmsVolume,
        });
        this.writeIndex = 0;
        this.sumSquares = 0;
      }
    };

    if (safeSourceRate === this.targetRate) {
      for (let i = 0; i < channelData.length; i++) {
        pushSample(channelData.at(i) ?? 0);
      }
      return emitted;
    }

    const ratio = safeSourceRate / this.targetRate;
    let pos = this.resampleOffset;
    while (pos < channelData.length) {
      const low = Math.floor(pos);
      const high = low + 1 < channelData.length ? low + 1 : low;
      const frac = pos - low;
      const interpolated = (channelData.at(low) ?? 0) * (1 - frac) + (channelData.at(high) ?? 0) * frac;
      pushSample(interpolated);
      pos += ratio;
    }
    this.resampleOffset = pos - channelData.length;
    return emitted;
  }
}

/**
 * Downsamples or resamples a Float32 mono audio buffer from `sourceRate` to `targetRate`
 * using linear interpolation. Returns the original array when rates already match.
 */
export function resampleFloat32(
  input: Float32Array,
  sourceRate: number,
  targetRate: number = TARGET_CAPTURE_SAMPLE_RATE
): Float32Array {
  if (sourceRate <= 0 || targetRate <= 0 || sourceRate === targetRate || input.length === 0) {
    return input;
  }

  const ratio = sourceRate / targetRate;
  const outputLength = Math.max(1, Math.round(input.length / ratio));
  const output = new Float32Array(outputLength);

  for (let i = 0; i < outputLength; i++) {
    const srcIndex = i * ratio;
    const low = Math.floor(srcIndex);
    const high = Math.min(low + 1, input.length - 1);
    const frac = srcIndex - low;
    const lowVal = input.at(low) ?? 0;
    const highVal = input.at(high) ?? 0;
    const a = Number.isFinite(lowVal) ? lowVal : 0;
    const b = Number.isFinite(highVal) ? highVal : 0;
    output.fill(a * (1 - frac) + b * frac, i, i + 1);
  }

  return output;
}

/**
 * Converts normalized Float32 samples [-1.0, 1.0] into signed 16-bit PCM (Int16Array)
 * and computes the RMS energy level.
 */
export function float32ToPcm16(samples: Float32Array): { pcm16: Int16Array; rmsVolume: number } {
  const pcm16 = new Int16Array(samples.length);
  let sumSquares = 0;

  for (let i = 0; i < samples.length; i++) {
    const sample = samples.at(i) ?? 0;
    const raw = Number.isFinite(sample) ? sample : 0;
    const clamped = Math.max(-1, Math.min(1, raw));
    sumSquares += clamped * clamped;
    pcm16.fill(clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff), i, i + 1);
  }

  const rmsVolume = samples.length > 0 ? Math.sqrt(sumSquares / samples.length) : 0;
  return { pcm16, rmsVolume };
}

/**
 * Encodes a binary ArrayBuffer (PCM16) to Base64 without stack overflow on large chunks.
 * Works in both browser (btoa) and Node (Buffer fallback).
 */
export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  if (typeof btoa === 'function') {
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }
  return Buffer.from(bytes).toString('base64');
}

/**
 * Decodes a Base64 PCM16 string into an Int16Array (byte-aligned safely).
 * Works in both browser (atob) and Node (Buffer fallback).
 */
export function base64ToPcm16(base64: string): Int16Array {
  const clean = base64.includes(',') ? base64.split(',')[1] : base64;
  if (!clean) return new Int16Array(0);

  if (typeof atob === 'function') {
    const binary = atob(clean);
    const alignedLen = binary.length - (binary.length % 2);
    const bytes = new Uint8Array(alignedLen);
    for (let i = 0; i < alignedLen; i++) {
      bytes.fill(binary.charCodeAt(i), i, i + 1);
    }
    return new Int16Array(bytes.buffer);
  }

  const buf = Buffer.from(clean, 'base64');
  const alignedLen = buf.length - (buf.length % 2);
  const copy = new Uint8Array(alignedLen);
  copy.set(buf.subarray(0, alignedLen));
  return new Int16Array(copy.buffer);
}

/**
 * Downsamples an Int16Array or Float32Array into `binCount` normalized peak-signed waveform points [-1..1]
 * suitable for lightweight canvas waveform rendering.
 */
export function extractWaveformSamples(
  samples: Int16Array | Float32Array,
  binCount = 48
): number[] {
  if (!samples || samples.length === 0 || binCount <= 0) {
    return new Array(Math.max(0, binCount)).fill(0);
  }
  const isInt16 = samples instanceof Int16Array;
  const out = new Array<number>(binCount);
  const step = samples.length / binCount;

  for (let b = 0; b < binCount; b++) {
    const start = Math.floor(b * step);
    const end = Math.max(start + 1, Math.min(samples.length, Math.floor((b + 1) * step)));
    let peak = 0;
    for (let i = start; i < end; i++) {
      const sample = samples.at(i) ?? 0;
      const val = isInt16 ? sample / 32768 : sample;
      if (Math.abs(val) > Math.abs(peak)) {
        peak = val;
      }
    }
    out.fill(Math.max(-1, Math.min(1, peak)), b, b + 1);
  }
  return out;
}

function getAudioContextConstructor(): typeof AudioContext {
  return (
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
  );
}

export class VoiceStreamManager {
  private callbacks: VoiceStreamCallbacks;
  private options: Required<VoiceStreamOptions>;

  private state: VoiceStreamState = 'idle';
  private captureEngine: CaptureEngineType = null;
  private captureContext: AudioContext | null = null;
  private captureAnalyser: AnalyserNode | null = null;
  private playbackContext: AudioContext | null = null;
  private playbackAnalyser: AnalyserNode | null = null;
  private playbackGainNode: GainNode | null = null;
  private mediaStream: MediaStream | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private scriptProcessorNode: ScriptProcessorNode | null = null;
  private silentSinkGain: GainNode | null = null;
  private workletBlobUrl: string | null = null;
  private workletWatchdogTimer: ReturnType<typeof setTimeout> | null = null;
  private scriptChunker: StreamingPcmChunker;
  private acousticMode: AcousticFidelityMode;

  // Diagnostic telemetry (metadata only — never stores raw audio or secrets)
  private chunksEmitted = 0;
  private bytesEmitted = 0;
  private lastChunkTimestamp: number | null = null;
  private workletChunksSinceStart = 0;

  // Explicit buffer queue & gapless scheduler state for 24kHz PCM playback
  private playbackQueue: QueuedPcmBuffer[] = [];
  private activePlaybackSources = new Set<AudioBufferSourceNode>();
  private nextPlaybackTime = 0;
  private isPlaying = false;

  constructor(callbacks: VoiceStreamCallbacks = {}, options: VoiceStreamOptions = {}) {
    this.callbacks = callbacks;
    this.acousticMode = options.acousticMode ?? 'voice-focus';
    this.options = {
      chunkSamples: options.chunkSamples ?? DEFAULT_CAPTURE_CHUNK_SAMPLES,
      bufferSize: options.bufferSize ?? 2048,
      playbackSampleRate: options.playbackSampleRate ?? DEFAULT_PLAYBACK_SAMPLE_RATE,
      playbackLeadTimeSec: options.playbackLeadTimeSec ?? 0.1,
      preferAudioWorklet: options.preferAudioWorklet ?? true,
      workletStallTimeoutMs: options.workletStallTimeoutMs ?? 1800,
      acousticMode: this.acousticMode,
    };
    this.scriptChunker = new StreamingPcmChunker(
      TARGET_CAPTURE_SAMPLE_RATE,
      this.options.chunkSamples
    );
  }

  public getState(): VoiceStreamState {
    return this.state;
  }

  public getCaptureEngine(): CaptureEngineType {
    return this.captureEngine;
  }

  public getCaptureAnalyser(): AnalyserNode | null {
    return this.captureAnalyser;
  }

  public getPlaybackAnalyser(): AnalyserNode | null {
    return this.playbackAnalyser;
  }

  public getDiagnostics(): VoiceStreamDiagnostics {
    const audioTrack = this.mediaStream?.getAudioTracks()[0];
    return {
      state: this.state,
      captureEngine: this.captureEngine,
      captureSampleRate: this.captureContext?.sampleRate ?? null,
      captureContextState: this.captureContext?.state ?? 'none',
      playbackContextState: this.playbackContext?.state ?? 'none',
      chunksEmitted: this.chunksEmitted,
      bytesEmitted: this.bytesEmitted,
      lastChunkTimestamp: this.lastChunkTimestamp,
      activeTrackLabel: audioTrack?.label || null,
      activeTrackMuted: Boolean(audioTrack?.muted),
      acousticMode: this.acousticMode,
    };
  }

  /**
   * Switches acoustic capture profile between 'high-fidelity' (preserves background music, instruments & ambient speech)
   * and 'voice-focus' (enables standard noise suppression).
   */
  public async setAcousticMode(mode: AcousticFidelityMode): Promise<void> {
    this.acousticMode = mode;
    const isHighFidelity = mode === 'high-fidelity';
    if (this.mediaStream) {
      const audioTrack = this.mediaStream.getAudioTracks()[0];
      if (audioTrack && typeof audioTrack.applyConstraints === 'function') {
        try {
          await audioTrack.applyConstraints({
            echoCancellation: true,
            noiseSuppression: !isHighFidelity,
            autoGainControl: true,
          });
          console.info(`[VoiceStreamManager] Acoustic fidelity switched: ${mode} (noiseSuppression=${!isHighFidelity})`);
        } catch (err) {
          console.warn('[VoiceStreamManager] Track applyConstraints notice:', err);
        }
      }
    }
  }

  public getAcousticMode(): AcousticFidelityMode {
    return this.acousticMode;
  }

  /**
   * Real-time spectral feature extraction from the capture AnalyserNode.
   * Classifies vocal formant energy vs musical harmonics vs ambient background presence.
   */
  public getAcousticFeatures(): AcousticAudioFeatures {
    if (!this.captureAnalyser || typeof window === 'undefined') {
      return {
        rms: 0,
        speechEnergy: 0,
        musicHarmonicEnergy: 0,
        ambientEnergy: 0,
        isSpeechDetected: false,
        isMusicDetected: false,
        isAmbientDetected: false,
        activeMode: this.acousticMode,
      };
    }

    const binCount = this.captureAnalyser.frequencyBinCount;
    const freqData = new Uint8Array(binCount);
    this.captureAnalyser.getByteFrequencyData(freqData);

    const sampleRate = this.captureContext?.sampleRate || 16000;
    const binHz = (sampleRate / 2) / binCount;

    let speechSum = 0;
    let speechBins = 0;
    let musicSum = 0;
    let musicBins = 0;
    let totalSum = 0;

    for (let i = 0; i < binCount; i++) {
      const freq = i * binHz;
      const val = (freqData.at(i) ?? 0) / 255.0;
      totalSum += val;

      // Vocal formant region (~250Hz - 3400Hz)
      if (freq >= 250 && freq <= 3400) {
        speechSum += val;
        speechBins++;
      }
      // Musical harmonics region (~3500Hz - 8000Hz)
      if (freq > 3500 && freq <= 8000) {
        musicSum += val;
        musicBins++;
      }
    }

    const speechEnergy = speechBins > 0 ? speechSum / speechBins : 0;
    const musicHarmonicEnergy = musicBins > 0 ? musicSum / musicBins : 0;
    const ambientEnergy = binCount > 0 ? totalSum / binCount : 0;

    const isSpeechDetected = speechEnergy > 0.12;
    const isMusicDetected = musicHarmonicEnergy > 0.14 && ambientEnergy > 0.07;
    const isAmbientDetected = ambientEnergy > 0.08 && !isSpeechDetected;

    return {
      rms: ambientEnergy,
      speechEnergy,
      musicHarmonicEnergy,
      ambientEnergy,
      isSpeechDetected,
      isMusicDetected,
      isAmbientDetected,
      activeMode: this.acousticMode,
    };
  }

  public getPlaybackQueueSize(): number {
    return this.playbackQueue.length;
  }

  public getQueuedDurationMs(): number {
    let totalMs = 0;
    for (const item of this.playbackQueue) {
      totalMs += (item.float32.length / item.sampleRate) * 1000;
    }
    if (this.playbackContext && this.nextPlaybackTime > this.playbackContext.currentTime) {
      totalMs += (this.nextPlaybackTime - this.playbackContext.currentTime) * 1000;
    }
    return Math.max(0, Math.round(totalMs));
  }

  public isPlaybackActive(): boolean {
    return this.isPlaying;
  }

  public setCallbacks(callbacks: VoiceStreamCallbacks): void {
    this.callbacks = { ...this.callbacks, ...callbacks };
  }

  private setState(next: VoiceStreamState): void {
    this.state = next;
    this.callbacks.onStateChange?.(next);
  }

  private setPlaying(playing: boolean): void {
    if (this.isPlaying !== playing) {
      this.isPlaying = playing;
      this.callbacks.onPlaybackStateChange?.(playing);
    }
  }

  private handleError(err: unknown): void {
    const error = err instanceof Error ? err : new Error(String(err));
    this.setState('error');
    this.callbacks.onError?.(error);
  }

  /**
   * Pre-creates and resumes both capture and playback AudioContexts inside a user gesture
   * so later async WebSocket `setupComplete` callbacks are never blocked by browser autoplay policy.
   */
  public async warmUpAudio(): Promise<void> {
    if (typeof window === 'undefined') return;
    await Promise.all([this.warmUpPlayback(), this.warmUpCapture()]);
  }

  public async warmUpCapture(): Promise<void> {
    if (typeof window === 'undefined') return;
    try {
      const ctx = this.ensureCaptureContext();
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
    } catch {
      // Ignore if AudioContext creation is restricted before gesture
    }
  }

  /**
   * Unlocks and resumes the 24kHz playback AudioContext immediately during a user gesture
   * so incoming WebSocket audio plays reliably on mobile and desktop browsers.
   */
  public async warmUpPlayback(): Promise<void> {
    if (typeof window === 'undefined') return;
    try {
      const ctx = this.ensurePlaybackContext(this.options.playbackSampleRate);
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
    } catch {
      // Ignore if AudioContext is restricted before gesture
    }
  }

  /**
   * Resumes suspended capture/playback contexts (e.g., on user tap inside the modal).
   */
  public async resumeSuspendedContexts(): Promise<void> {
    if (this.captureContext && this.captureContext.state === 'suspended') {
      await this.captureContext.resume().catch(() => {});
    }
    if (this.playbackContext && this.playbackContext.state === 'suspended') {
      await this.playbackContext.resume().catch(() => {});
    }
  }

  private ensureCaptureContext(): AudioContext {
    if (this.captureContext && this.captureContext.state !== 'closed') {
      return this.captureContext;
    }
    const AudioCtx = getAudioContextConstructor();
    let ctx: AudioContext;
    try {
      ctx = new AudioCtx({ sampleRate: TARGET_CAPTURE_SAMPLE_RATE, latencyHint: 'interactive' });
    } catch {
      // Fallback to hardware default sampleRate; Pcm16CaptureProcessor & StreamingPcmChunker resample cleanly to 16kHz
      ctx = new AudioCtx({ latencyHint: 'interactive' });
    }

    ctx.onstatechange = () => {
      if (this.state === 'capturing' && ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
    };

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.72;
    this.captureAnalyser = analyser;
    this.captureContext = ctx;
    return ctx;
  }

  /**
   * Starts microphone capture (audio-only, zero video tracks), initializes AudioContext +
   * AudioWorkletProcessor (with automatic ScriptProcessor fallback & stall watchdog),
   * and emits 16kHz PCM16 chunks.
   */
  public async startCapture(): Promise<void> {
    if (this.state === 'capturing' || this.state === 'initializing') {
      return;
    }

    if (typeof window === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      this.handleError(new Error('Web Audio API or microphone access is unavailable in this environment.'));
      return;
    }

    this.setState('initializing');
    this.chunksEmitted = 0;
    this.bytesEmitted = 0;
    this.lastChunkTimestamp = null;
    this.workletChunksSinceStart = 0;
    this.scriptChunker.reset();

    try {
      let stream: MediaStream;
      const isHighFidelity = this.acousticMode === 'high-fidelity';
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            sampleRate: { ideal: TARGET_CAPTURE_SAMPLE_RATE },
            channelCount: { ideal: 1 },
            echoCancellation: true,
            noiseSuppression: !isHighFidelity,
            autoGainControl: true,
          },
          video: false,
        });
      } catch {
        // Retry with minimal constraints in case strict ideal constraints are rejected by hardware driver
        stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      }

      const audioTracks = stream.getAudioTracks();
      if (audioTracks.length === 0) {
        stream.getTracks().forEach((t) => t.stop());
        throw new Error('माइक्रोफ़ोन ऑडियो ट्रैक नहीं मिला (No active audio track).');
      }

      const primaryTrack = audioTracks[0];
      if (!primaryTrack.enabled) {
        primaryTrack.enabled = true;
      }

      primaryTrack.onended = () => {
        if (this.state === 'capturing' || this.state === 'paused') {
          console.warn('[VoiceStreamManager] Microphone track ended unexpectedly');
          void this.stopCapture();
          this.handleError(new Error('माइक्रोफ़ोन कनेक्शन बंद हो गया (Microphone disconnected).'));
        }
      };

      this.mediaStream = stream;

      const ctx = this.ensureCaptureContext();
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }

      const source = ctx.createMediaStreamSource(stream);
      this.sourceNode = source;

      if (this.captureAnalyser) {
        source.connect(this.captureAnalyser);
      }

      const canUseWorklet =
        this.options.preferAudioWorklet &&
        typeof AudioWorkletNode !== 'undefined' &&
        Boolean(ctx.audioWorklet);

      let workletAttached = false;
      if (canUseWorklet) {
        try {
          await this.attachAudioWorklet(ctx, source);
          workletAttached = true;
          this.captureEngine = 'audioworklet';
        } catch (workletErr) {
          console.warn('[VoiceStreamManager] AudioWorklet init failed, falling back to ScriptProcessor:', workletErr);
          this.detachCaptureNodes();
        }
      }

      if (!workletAttached) {
        this.attachScriptProcessor(ctx, source);
        this.captureEngine = 'scriptprocessor';
      }

      this.setState('capturing');

      console.info(
        `[VoiceStreamManager] Capture started (engine=${this.captureEngine}, sampleRate=${ctx.sampleRate}Hz -> 16000Hz, ctxState=${ctx.state})`
      );

      // Watchdog: if AudioWorklet produces 0 chunks after stall timeout, auto-switch to ScriptProcessor
      if (workletAttached && this.options.workletStallTimeoutMs > 0) {
        this.clearWatchdog();
        this.workletWatchdogTimer = setTimeout(() => {
          if (
            this.state === 'capturing' &&
            this.captureEngine === 'audioworklet' &&
            this.workletChunksSinceStart === 0 &&
            this.captureContext &&
            this.sourceNode
          ) {
            console.warn(
              `[VoiceStreamManager] AudioWorklet stalled (0 chunks in ${this.options.workletStallTimeoutMs}ms); hot-swapping to ScriptProcessor fallback.`
            );
            this.detachCaptureNodes();
            this.attachScriptProcessor(this.captureContext, this.sourceNode);
            this.captureEngine = 'scriptprocessor';
          }
        }, this.options.workletStallTimeoutMs);
      }
    } catch (err) {
      await this.stopCapture();
      this.handleError(err);
    }
  }

  private clearWatchdog(): void {
    if (this.workletWatchdogTimer) {
      clearTimeout(this.workletWatchdogTimer);
      this.workletWatchdogTimer = null;
    }
  }

  private detachCaptureNodes(): void {
    this.clearWatchdog();

    if (this.workletNode) {
      this.workletNode.port.onmessage = null;
      this.workletNode.disconnect();
      this.workletNode = null;
    }

    if (this.scriptProcessorNode) {
      this.scriptProcessorNode.onaudioprocess = null;
      this.scriptProcessorNode.disconnect();
      this.scriptProcessorNode = null;
    }

    if (this.silentSinkGain) {
      this.silentSinkGain.disconnect();
      this.silentSinkGain = null;
    }

    if (this.workletBlobUrl) {
      URL.revokeObjectURL(this.workletBlobUrl);
      this.workletBlobUrl = null;
    }
  }

  private emitPcmChunk(pcm16: Int16Array, buffer: ArrayBuffer, rmsVolume: number): void {
    if (this.state !== 'capturing') return;
    if (pcm16.length === 0 || buffer.byteLength === 0) return;

    this.chunksEmitted += 1;
    this.bytesEmitted += buffer.byteLength;
    this.lastChunkTimestamp = Date.now();

    this.callbacks.onVolumeChange?.(rmsVolume);
    this.callbacks.onPcmChunk?.({
      pcm16,
      buffer,
      base64: arrayBufferToBase64(buffer),
      sampleRate: TARGET_CAPTURE_SAMPLE_RATE,
      rmsVolume,
      timestamp: this.lastChunkTimestamp,
    });
  }

  private async attachAudioWorklet(ctx: AudioContext, source: MediaStreamAudioSourceNode): Promise<void> {
    const blob = new Blob([AUDIO_WORKLET_PROCESSOR_SOURCE], { type: 'application/javascript' });
    this.workletBlobUrl = URL.createObjectURL(blob);

    await ctx.audioWorklet.addModule(this.workletBlobUrl);

    // Crucial: numberOfOutputs >= 1 + zero-gain connection to ctx.destination
    // guarantees Blink/Chromium & WebKit pull graphs continuously invoke process().
    const worklet = new AudioWorkletNode(ctx, 'pcm16-capture-processor', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      channelCount: 1,
      processorOptions: {
        targetSampleRate: TARGET_CAPTURE_SAMPLE_RATE,
        chunkSamples: this.options.chunkSamples,
      },
    });

    worklet.onprocessorerror = (err) => {
      console.warn('[VoiceStreamManager] AudioWorklet processor error; switching to ScriptProcessor:', err);
      if (this.captureContext && this.sourceNode && this.state === 'capturing') {
        this.detachCaptureNodes();
        this.attachScriptProcessor(this.captureContext, this.sourceNode);
        this.captureEngine = 'scriptprocessor';
      }
    };

    worklet.port.onmessage = (event: MessageEvent<{ pcmBuffer: ArrayBuffer; rmsVolume: number }>) => {
      this.workletChunksSinceStart += 1;
      if (this.workletChunksSinceStart === 1) {
        this.clearWatchdog();
      }
      if (this.state !== 'capturing') return;
      const { pcmBuffer, rmsVolume } = event.data || {};
      if (!pcmBuffer || pcmBuffer.byteLength === 0) return;

      const pcm16 = new Int16Array(pcmBuffer);
      this.emitPcmChunk(pcm16, pcmBuffer, Number.isFinite(rmsVolume) ? rmsVolume : 0);
    };

    const silentGain = ctx.createGain();
    silentGain.gain.value = 0;

    source.connect(worklet);
    worklet.connect(silentGain);
    silentGain.connect(ctx.destination);

    this.silentSinkGain = silentGain;
    this.workletNode = worklet;
  }

  private attachScriptProcessor(ctx: AudioContext, source: MediaStreamAudioSourceNode): void {
    const processor = ctx.createScriptProcessor(this.options.bufferSize, 1, 1);

    processor.onaudioprocess = (event: AudioProcessingEvent) => {
      // Zero output buffer explicitly to prevent any audio bleed
      if (event.outputBuffer.numberOfChannels > 0) {
        event.outputBuffer.getChannelData(0).fill(0);
      }
      if (this.state !== 'capturing') return;

      const inputBuffer = event.inputBuffer;
      const channels: Float32Array[] = [];
      for (let c = 0; c < inputBuffer.numberOfChannels; c++) {
        channels.push(inputBuffer.getChannelData(c));
      }
      const monoData = downmixToMono(channels);
      const chunks = this.scriptChunker.pushFrame(monoData, ctx.sampleRate);

      for (const chunk of chunks) {
        const buffer = chunk.pcm16.buffer.slice(
          chunk.pcm16.byteOffset,
          chunk.pcm16.byteOffset + chunk.pcm16.byteLength
        ) as ArrayBuffer;
        this.emitPcmChunk(chunk.pcm16, buffer, chunk.rmsVolume);
      }
    };

    const silentGain = ctx.createGain();
    silentGain.gain.value = 0;

    source.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(ctx.destination);

    this.silentSinkGain = silentGain;
    this.scriptProcessorNode = processor;
  }

  public pauseCapture(): void {
    if (this.state === 'capturing') {
      this.setState('paused');
      this.callbacks.onVolumeChange?.(0);
    }
  }

  public resumeCapture(): void {
    if (this.state === 'paused') {
      void this.resumeSuspendedContexts();
      this.setState('capturing');
    }
  }

  /**
   * Stops microphone capture and releases all capture nodes & tracks.
   */
  public async stopCapture(): Promise<void> {
    this.detachCaptureNodes();

    if (this.captureAnalyser) {
      this.captureAnalyser.disconnect();
      this.captureAnalyser = null;
    }

    if (this.sourceNode) {
      this.sourceNode.disconnect();
      this.sourceNode = null;
    }

    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((track) => {
        track.onended = null;
        track.stop();
      });
      this.mediaStream = null;
    }

    if (this.captureContext) {
      this.captureContext.onstatechange = null;
      await this.captureContext.close().catch(() => {});
      this.captureContext = null;
    }

    this.captureEngine = null;

    if (this.state !== 'error') {
      this.setState('idle');
    }
    this.callbacks.onVolumeChange?.(0);
  }

  /**
   * Ensures the 24kHz playback AudioContext, AnalyserNode, and output GainNode are initialized and active.
   */
  private ensurePlaybackContext(sampleRate: number): AudioContext {
    if (!this.playbackContext || this.playbackContext.state === 'closed') {
      const AudioCtx = getAudioContextConstructor();
      let ctx: AudioContext;
      try {
        ctx = new AudioCtx({ sampleRate });
      } catch {
        ctx = new AudioCtx();
      }
      this.playbackContext = ctx;

      const gainNode = ctx.createGain();
      gainNode.gain.value = 1.0;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.72;

      gainNode.connect(analyser);
      analyser.connect(ctx.destination);

      this.playbackGainNode = gainNode;
      this.playbackAnalyser = analyser;
    }

    if (this.playbackContext.state === 'suspended') {
      void this.playbackContext.resume().catch(() => {});
    }

    return this.playbackContext;
  }

  /**
   * Pushes an incoming 24kHz PCM16 audio chunk (Base64, ArrayBuffer, or Int16Array)
   * into the playback buffer queue and triggers gapless AudioContext scheduling.
   */
  public enqueuePlaybackChunk(
    pcmInput: ArrayBuffer | Int16Array | string,
    inputSampleRate: number = this.options.playbackSampleRate
  ): void {
    if (typeof window === 'undefined') return;

    const pcm16 =
      typeof pcmInput === 'string'
        ? base64ToPcm16(pcmInput)
        : pcmInput instanceof Int16Array
          ? pcmInput
          : new Int16Array(pcmInput);

    if (pcm16.length === 0) return;

    const float32 = new Float32Array(pcm16.length);
    for (let i = 0; i < pcm16.length; i++) {
      float32.fill((pcm16.at(i) ?? 0) / 32768.0, i, i + 1);
    }

    this.playbackQueue.push({ float32, sampleRate: inputSampleRate });
    this.drainPlaybackQueue();
  }

  /**
   * Drains queued PCM buffers into sample-aligned AudioBufferSourceNodes
   * up to a bounded lookahead horizon (~0.35s) for click-free, gapless 24kHz playback.
   */
  private drainPlaybackQueue(): void {
    if (this.playbackQueue.length === 0) return;

    const firstSampleRate = this.playbackQueue[0].sampleRate;
    const ctx = this.ensurePlaybackContext(firstSampleRate);
    const gainNode = this.playbackGainNode!;

    const MAX_LOOKAHEAD_SEC = 0.55;
    const now = ctx.currentTime;
    const isFreshStreamStart = this.nextPlaybackTime < now || this.activePlaybackSources.size === 0;

    // Reset timeline anchor with a smooth jitter lead when starting from idle
    if (this.nextPlaybackTime < now) {
      const underrunDeltaMs = Math.round((now - this.nextPlaybackTime) * 1000);
      this.nextPlaybackTime = now + this.options.playbackLeadTimeSec;

      const eventType: 'buffer_underrun' | 'latency_spike' = underrunDeltaMs > 50 ? 'buffer_underrun' : 'latency_spike';
      const event = {
        eventType,
        latencyMs: underrunDeltaMs,
        bufferQueueSize: this.playbackQueue.length,
        sampleRate: firstSampleRate,
        timestamp: Date.now(),
      };
      this.callbacks.onAudioTelemetry?.(event);
    }

    // Smoothly restore master playback gain in case previous clearPlaybackQueue ramped it down
    try {
      gainNode.gain.cancelScheduledValues(now);
      gainNode.gain.setValueAtTime(Math.max(0.001, gainNode.gain.value), now);
      gainNode.gain.linearRampToValueAtTime(1.0, now + 0.012);
    } catch {
      gainNode.gain.value = 1.0;
    }

    let firstBatchScheduled = false;

    // Coalesce consecutive queued chunks of identical sampleRate if queue grows
    while (this.playbackQueue.length > 0 && this.nextPlaybackTime - now < MAX_LOOKAHEAD_SEC) {
      const targetRate = this.playbackQueue[0].sampleRate;
      const batch: Float32Array[] = [];
      let totalSamples = 0;

      // Batch up to ~160ms per scheduled AudioBufferSourceNode to minimize node churn and clicks
      const maxBatchSamples = Math.round(targetRate * 0.16);
      while (
        this.playbackQueue.length > 0 &&
        this.playbackQueue[0].sampleRate === targetRate &&
        (batch.length === 0 || totalSamples + this.playbackQueue[0].float32.length <= maxBatchSamples)
      ) {
        const nextItem = this.playbackQueue.shift()!;
        batch.push(nextItem.float32);
        totalSamples += nextItem.float32.length;
      }

      const audioBuffer = ctx.createBuffer(1, totalSamples, targetRate);
      const channel = audioBuffer.getChannelData(0);
      let offset = 0;
      for (const segment of batch) {
        channel.set(segment, offset);
        offset += segment.length;
      }

      // Soft clamp samples to prevent harsh digital clipping/buzz
      for (let i = 0; i < channel.length; i++) {
        const s = channel.at(i) ?? 0;
        if (s > 0.98) channel.fill(0.98, i, i + 1);
        else if (s < -0.98) channel.fill(-0.98, i, i + 1);
      }

      // Gentle 3ms zero-crossing fade-in on stream start to eliminate click/pop artifacts
      if (isFreshStreamStart && !firstBatchScheduled) {
        const fadeSamples = Math.min(channel.length, Math.max(16, Math.round(targetRate * 0.003)));
        for (let i = 0; i < fadeSamples; i++) {
          channel.fill((channel.at(i) ?? 0) * (i / fadeSamples), i, i + 1);
        }
      }
      firstBatchScheduled = true;

      const source = ctx.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(gainNode);

      const startAt = Math.max(ctx.currentTime, this.nextPlaybackTime);
      source.start(startAt);
      this.nextPlaybackTime = startAt + audioBuffer.duration;

      this.activePlaybackSources.add(source);
      this.setPlaying(true);

      source.onended = () => {
        this.activePlaybackSources.delete(source);
        if (this.playbackQueue.length > 0) {
          this.drainPlaybackQueue();
        } else if (this.activePlaybackSources.size === 0) {
          this.setPlaying(false);
        }
      };
    }
  }

  /**
   * Smoothly fades out active playback sources (12ms linear ramp) and flushes the queue
   * (e.g., on user interruption / barge-in) without sudden DC clicks or buzzing.
   */
  public clearPlaybackQueue(): void {
    this.playbackQueue = [];

    const ctx = this.playbackContext;
    const stopDelaySec = 0.015;
    if (ctx && this.playbackGainNode) {
      try {
        const now = ctx.currentTime;
        this.playbackGainNode.gain.cancelScheduledValues(now);
        this.playbackGainNode.gain.setValueAtTime(this.playbackGainNode.gain.value, now);
        this.playbackGainNode.gain.linearRampToValueAtTime(0.0001, now + 0.012);
      } catch {
        // Ignore gain ramp errors on closed context
      }
    }

    const sourcesToStop = Array.from(this.activePlaybackSources);
    this.activePlaybackSources.clear();
    for (const source of sourcesToStop) {
      try {
        source.onended = null;
        if (ctx) {
          source.stop(ctx.currentTime + stopDelaySec);
          setTimeout(() => {
            try {
              source.disconnect();
            } catch {
              // ignore
            }
          }, 30);
        } else {
          source.stop();
          source.disconnect();
        }
      } catch {
        // Ignore already-ended nodes
      }
    }

    if (ctx) {
      this.nextPlaybackTime = ctx.currentTime + stopDelaySec + 0.005;
    } else {
      this.nextPlaybackTime = 0;
    }
    this.setPlaying(false);
  }

  /**
   * Full teardown of both capture and playback Web Audio contexts and buffer queues.
   */
  public async destroy(): Promise<void> {
    this.clearPlaybackQueue();
    await this.stopCapture();
    if (this.playbackGainNode) {
      this.playbackGainNode.disconnect();
      this.playbackGainNode = null;
    }
    if (this.playbackAnalyser) {
      this.playbackAnalyser.disconnect();
      this.playbackAnalyser = null;
    }
    if (this.playbackContext) {
      await this.playbackContext.close().catch(() => {});
      this.playbackContext = null;
    }
  }
}
