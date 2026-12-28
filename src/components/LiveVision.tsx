import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  useImperativeHandle,
  forwardRef,
} from 'react';
import {
  Camera,
  SwitchCamera,
  Flashlight,
  Monitor,
  MonitorOff,
  Scan,
  Maximize2,
  Minimize2,
  Sparkles,
  Brain,
  Crosshair,
  Play,
  Pause,
  Copy,
  Check,
  Zap,
  Radio,
  Eye,
  EyeOff,
  X,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Square,
  ShieldAlert,
} from 'lucide-react';
import { ThemeAccent } from '../types';
import { androidBridge } from '../bridge/AndroidBridge';
import { executeAndroidBridgeIntent } from '../lib/androidBridge';
import {
  VisionSourceType,
  VisionCapabilities,
  VisionAnalysisResult,
  FrameTransportStats,
  VisionFrameTransport,
  detectVisionCapabilities,
  queryCameraPermissionState,
  classifyMediaError,
  captureAndProcessVideoFrame,
  computeFrameDifference,
  stopMediaStreamSafely,
} from '../utils/VisionPipeline';
import { useI18n } from '../i18n';

export interface DetectedVisionElement {
  id: string;
  label: string;
  category: 'ui' | 'code' | 'object' | 'text' | 'document' | 'hardware' | 'person';
  confidence: number;
  box2d: [number, number, number, number]; // [ymin, xmin, ymax, xmax] normalized 0-1000
  detail?: string;
}

export interface LiveVisionHandle {
  startCamera: (preferredFacing?: 'user' | 'environment') => Promise<boolean>;
  startScreenShare: () => Promise<boolean>;
  stopVision: (reason?: string) => void;
  analyzeCurrentFrame: (mode?: VisionMode, customPrompt?: string) => Promise<void>;
  applyServerDetection: (result: VisionAnalysisResult) => void;
  captureSnapshotBase64: () => string | null;
  captureProactiveSnapshot: (
    prevSignature?: Uint8ClampedArray | null
  ) => { base64Jpeg: string; lumaSignature: Uint8ClampedArray; diffScore: number; width: number; height: number } | null;
  getActiveSource: () => VisionSourceType;
  getCapabilities: () => VisionCapabilities;
}

export interface LiveVisionProps {
  onSendWsVideoFrame?: (base64Jpeg: string) => void;
  onVisionInsightGenerated?: (result: VisionAnalysisResult) => void;
  onSourceChange?: (source: VisionSourceType) => void;
  onErrorNotice?: (message: string | null) => void;
  isCallConnected: boolean;
  sessionEpoch?: number;
  serverAckedFrames?: number;
  getWsBufferedAmount?: () => number;
  themeAccent: ThemeAccent;
  customGeminiKey?: string;
  isExpanded?: boolean;
  onToggleExpand?: () => void;
}

export type VisionMode = 'inspect' | 'detect_objects' | 'ocr' | 'screen' | 'insights' | 'focus';

const CATEGORY_COLORS: Record<string, { border: string; bg: string; text: string; dot: string }> = {
  code: { border: 'border-purple-500/80', bg: 'bg-purple-950/85', text: 'text-purple-200', dot: 'bg-purple-400' },
  ui: { border: 'border-cyan-500/80', bg: 'bg-cyan-950/85', text: 'text-cyan-200', dot: 'bg-cyan-400' },
  object: { border: 'border-emerald-500/80', bg: 'bg-emerald-950/85', text: 'text-emerald-200', dot: 'bg-emerald-400' },
  document: { border: 'border-amber-500/80', bg: 'bg-amber-950/85', text: 'text-amber-200', dot: 'bg-amber-400' },
  hardware: { border: 'border-sky-500/80', bg: 'bg-sky-950/85', text: 'text-sky-200', dot: 'bg-sky-400' },
  person: { border: 'border-rose-500/80', bg: 'bg-rose-950/85', text: 'text-rose-200', dot: 'bg-rose-400' },
  text: { border: 'border-teal-500/80', bg: 'bg-teal-950/85', text: 'text-teal-200', dot: 'bg-teal-400' },
};

export const LiveVision = forwardRef<LiveVisionHandle, LiveVisionProps>(
  (
    {
      onSendWsVideoFrame,
      onVisionInsightGenerated,
      onSourceChange,
      onErrorNotice,
      isCallConnected,
      sessionEpoch = 0,
      serverAckedFrames,
      getWsBufferedAmount,
      themeAccent,
      customGeminiKey,
      isExpanded = false,
      onToggleExpand,
    },
    ref
  ) => {
    const { t } = useI18n();
    const [capabilities, setCapabilities] = useState<VisionCapabilities>(() =>
      detectVisionCapabilities()
    );
    const [activeSource, setActiveSource] = useState<VisionSourceType>('none');
    const [cameraFacing, setCameraFacing] = useState<'user' | 'environment'>('environment');
    const [hasTorchCapability, setHasTorchCapability] = useState<boolean>(false);
    const [isTorchOn, setIsTorchOn] = useState<boolean>(false);
    const [permissionState, setPermissionState] = useState<'granted' | 'denied' | 'prompt' | 'unknown'>('unknown');
    const [visionError, setVisionError] = useState<string | null>(null);
    const [streamInterrupted, setStreamInterrupted] = useState<boolean>(false);
    const [isPaused, setIsPaused] = useState<boolean>(false);
    const [isHiddenBackground, setIsHiddenBackground] = useState<boolean>(false);
    const [targetFps, setTargetFps] = useState<0.5 | 1>(1);

    // Overlays & HUD States
    const [showOverlays, setShowOverlays] = useState<boolean>(true);
    const [showLaserScanner, setShowLaserScanner] = useState<boolean>(true);
    const [focusPoint, setFocusPoint] = useState<{ x: number; y: number } | null>(null);
    const [selectedElement, setSelectedElement] =
      useState<DetectedVisionElement | null>(null);

    // Telemetry & Analysis States
    const [transportStats, setTransportStats] = useState<FrameTransportStats>({
      framesCaptured: 0,
      framesTransmitted: 0,
      framesSkippedDuplicate: 0,
      framesDroppedBackpressure: 0,
      lastFrameBytes: 0,
      lastFrameDimensions: '0x0',
      lastTransmittedAt: null,
    });
    const [visionLatency, setVisionLatency] = useState<number>(0);
    const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
    const [autoPerception, setAutoPerception] = useState<boolean>(false);
    const [showDetailsDrawer, setShowDetailsDrawer] = useState<boolean>(false);
    const [copiedOcr, setCopiedOcr] = useState<boolean>(false);
    const [latestAnalysis, setLatestAnalysis] = useState<VisionAnalysisResult | null>(null);

    // Refs (avoiding stale closures inside intervals/listeners)
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const activeStreamRef = useRef<MediaStream | null>(null);
    const activeSourceRef = useRef<VisionSourceType>('none');
    const cameraFacingRef = useRef<'user' | 'environment'>('environment');
    const isCallConnectedRef = useRef<boolean>(isCallConnected);
    const isPausedRef = useRef<boolean>(false);
    const isHiddenBackgroundRef = useRef<boolean>(false);
    const transportRef = useRef<VisionFrameTransport>(new VisionFrameTransport());
    const frameLoopRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const autoPerceptionTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const lastAutoSignatureRef = useRef<Uint8ClampedArray | null>(null);
    const isAnalyzingRef = useRef<boolean>(false);

    useEffect(() => {
      isCallConnectedRef.current = isCallConnected;
    }, [isCallConnected]);

    useEffect(() => {
      isPausedRef.current = isPaused;
    }, [isPaused]);

    useEffect(() => {
      isHiddenBackgroundRef.current = isHiddenBackground;
    }, [isHiddenBackground]);

    useEffect(() => {
      cameraFacingRef.current = cameraFacing;
    }, [cameraFacing]);

    useEffect(() => {
      setCapabilities(detectVisionCapabilities());
    }, []);

    // Monitor Camera Permission State
    useEffect(() => {
      let permissionStatusObj: PermissionStatus | null = null;
      let mounted = true;

      void queryCameraPermissionState().then((state) => {
        if (mounted) setPermissionState(state);
      });

      if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
        navigator.permissions
          .query({ name: 'camera' as PermissionName })
          .then((status) => {
            if (!mounted) return;
            permissionStatusObj = status;
            setPermissionState(status.state);
            status.onchange = () => {
              if (mounted) setPermissionState(status.state);
            };
          })
          .catch(() => {});
      }

      return () => {
        mounted = false;
        if (permissionStatusObj) {
          permissionStatusObj.onchange = null;
        }
      };
    }, []);

    const reportError = useCallback(
      (msg: string | null) => {
        setVisionError(msg);
        onErrorNotice?.(msg);
      },
      [onErrorNotice]
    );

    const stopVision = useCallback(
      (reason?: string) => {
        if (frameLoopRef.current) {
          clearInterval(frameLoopRef.current);
          frameLoopRef.current = null;
        }
        if (autoPerceptionTimerRef.current) {
          clearInterval(autoPerceptionTimerRef.current);
          autoPerceptionTimerRef.current = null;
        }

        transportRef.current.reset();

        const prevSource = activeSourceRef.current;
        if (activeStreamRef.current) {
          stopMediaStreamSafely(activeStreamRef.current);
          activeStreamRef.current = null;
        }
        if (videoRef.current) {
          videoRef.current.srcObject = null;
        }

        activeSourceRef.current = 'none';
        setActiveSource('none');
        setHasTorchCapability(false);
        setIsTorchOn(false);
        setStreamInterrupted(false);
        setIsPaused(false);
        setAutoPerception(false);
        setFocusPoint(null);
        setSelectedElement(null);
        setTransportStats(transportRef.current.getStats());

        if (prevSource === 'camera') {
          void androidBridge.executeCommand({ action: 'CLOSE_CAMERA' });
          void executeAndroidBridgeIntent({
            type: 'TOGGLE_HARDWARE',
            action: 'CAMERA',
            target: 'Camera',
            value: false,
          }).catch(() => {});
        } else if (prevSource === 'screen') {
          void androidBridge.executeCommand({
            action: 'SET_STREAM_TYPE',
            payload: { streamType: 'none' },
          });
          void executeAndroidBridgeIntent({
            type: 'TOGGLE_HARDWARE',
            action: 'SCREEN_SHARE',
            target: 'ScreenShare',
            value: false,
          }).catch(() => {});
        }

        if (reason) {
          reportError(reason);
        }
        onSourceChange?.('none');
      },
      [onSourceChange, reportError]
    );

    // Attach MediaStream to <video> and wire track lifecycle listeners
    const attachMediaStream = useCallback(
      (stream: MediaStream, source: 'camera' | 'screen') => {
        activeStreamRef.current = stream;
        activeSourceRef.current = source;
        setActiveSource(source);
        setStreamInterrupted(false);
        setIsPaused(false);
        setLatestAnalysis(null);
        setAutoPerception(true);
        lastAutoSignatureRef.current = null;
        transportRef.current.reset();

        const [videoTrack] = stream.getVideoTracks();
        if (videoTrack) {
          // Check torch capability cleanly
          try {
            const caps = (videoTrack as any).getCapabilities?.();
            setHasTorchCapability(Boolean(source === 'camera' && caps && caps.torch));
          } catch {
            setHasTorchCapability(false);
          }

          videoTrack.onended = () => {
            // Detect user clicking browser's native "Stop sharing" or external camera revocation
            if (activeSourceRef.current === source) {
              stopVision();
            }
          };

          videoTrack.onmute = () => {
            if (activeSourceRef.current === source) {
              setStreamInterrupted(true);
            }
          };

          videoTrack.onunmute = () => {
            if (activeSourceRef.current === source) {
              setStreamInterrupted(false);
            }
          };
        }

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch((err) => {
            console.warn('[LiveVision] Video preview play notice:', err?.message || err);
          });
        }

        onSourceChange?.(source);
      },
      [onSourceChange, stopVision]
    );

    // Ensure video element receives activeStreamRef if mounted after stream acquisition
    useEffect(() => {
      if (activeSource !== 'none' && activeStreamRef.current && videoRef.current) {
        if (videoRef.current.srcObject !== activeStreamRef.current) {
          videoRef.current.srcObject = activeStreamRef.current;
          videoRef.current.play().catch(() => {});
        }
      }
    }, [activeSource]);

    // Explicit User-Initiated Camera Start
    const startCamera = useCallback(
      async (preferredFacing?: 'user' | 'environment'): Promise<boolean> => {
        const caps = detectVisionCapabilities();
        setCapabilities(caps);

        if (!caps.hasCameraApi) {
          reportError(caps.cameraUnsupportedReason || t('vision.errCameraUnsupported'));
          return false;
        }

        const facing = preferredFacing || cameraFacingRef.current;
        stopVision();
        reportError(null);

        try {
          let stream: MediaStream;
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              video: {
                facingMode: { ideal: facing },
                width: { ideal: 1280, max: 1920 },
                height: { ideal: 720, max: 1080 },
                frameRate: { ideal: 15, max: 30 },
              },
              audio: false,
            });
          } catch (constraintErr: any) {
            // Retry once with minimal video constraints if OverconstrainedError occurs on some Android devices
            if (
              constraintErr?.name === 'OverconstrainedError' ||
              constraintErr?.name === 'ConstraintNotSatisfiedError'
            ) {
              stream = await navigator.mediaDevices.getUserMedia({
                video: true,
                audio: false,
              });
            } else {
              throw constraintErr;
            }
          }

          setCameraFacing(facing);
          setPermissionState('granted');
          attachMediaStream(stream, 'camera');

          void androidBridge.executeCommand({
            action: 'SET_STREAM_TYPE',
            payload: { streamType: 'camera' },
          });
          void executeAndroidBridgeIntent({
            type: 'TOGGLE_HARDWARE',
            action: 'CAMERA',
            target: 'Camera',
            value: true,
          }).catch(() => {});

          return true;
        } catch (err: any) {
          const classified = classifyMediaError(err, 'camera');
          if (classified.code === 'PERMISSION_DENIED') {
            setPermissionState('denied');
          }
          reportError(classified.message);
          return false;
        }
      },
      [attachMediaStream, reportError, stopVision, t]
    );

    // Explicit User-Initiated Screen Sharing Start
    const startScreenShare = useCallback(async (): Promise<boolean> => {
      const caps = detectVisionCapabilities();
      setCapabilities(caps);

      const hasGetDisplayMediaFn =
        typeof navigator !== 'undefined' &&
        Boolean(navigator.mediaDevices) &&
        typeof navigator.mediaDevices.getDisplayMedia === 'function';

      if (!hasGetDisplayMediaFn) {
        reportError(
          caps.screenCaptureUnsupportedReason ||
            t('vision.errScreenUnsupported')
        );
        return false;
      }

      stopVision();
      reportError(null);

      try {
        const stream = await navigator.mediaDevices.getDisplayMedia({
          video: {
            frameRate: { ideal: 5, max: 10 },
            width: { max: 1920 },
            height: { max: 1080 },
          },
          audio: false,
        });

        attachMediaStream(stream, 'screen');

        void androidBridge.executeCommand({
          action: 'SET_STREAM_TYPE',
          payload: { streamType: 'screen' },
        });
        void executeAndroidBridgeIntent({
          type: 'TOGGLE_HARDWARE',
          action: 'SCREEN_SHARE',
          target: 'ScreenShare',
          value: true,
        }).catch(() => {});

        return true;
      } catch (err: any) {
        const classified = classifyMediaError(err, 'screen');
        // If the user simply closed the browser picker, do not display a scary error alert
        if (classified.code === 'USER_CANCELLED') {
          reportError(null);
        } else {
          reportError(classified.message);
        }
        return false;
      }
    }, [attachMediaStream, reportError, stopVision, t]);

    // Switch front/rear camera lens
    const handleToggleCameraFacing = async () => {
      const nextFacing: 'user' | 'environment' =
        cameraFacing === 'user' ? 'environment' : 'user';
      await startCamera(nextFacing);
    };

    // Toggle hardware torch if supported by camera track
    const handleToggleTorch = async () => {
      if (!activeStreamRef.current || activeSourceRef.current !== 'camera') return;
      const track = activeStreamRef.current.getVideoTracks()[0];
      if (!track) return;
      const nextTorch = !isTorchOn;
      try {
        await (track as any).applyConstraints({ advanced: [{ torch: nextTorch }] });
        setIsTorchOn(nextTorch);
        void executeAndroidBridgeIntent({
          type: 'TOGGLE_HARDWARE',
          action: 'FLASHLIGHT',
          target: 'Flashlight',
          value: nextTorch,
        }).catch(() => {});
      } catch {
        setHasTorchCapability(false);
        reportError(t('vision.errTorchUnavailable'));
      }
    };

    // Mobile & Desktop Browser Lifecycle: visibilitychange, orientationchange, devicechange
    useEffect(() => {
      const handleVisibilityChange = () => {
        const hidden = document.visibilityState === 'hidden';
        setIsHiddenBackground(hidden);
        isHiddenBackgroundRef.current = hidden;

        if (!hidden && activeSourceRef.current !== 'none') {
          const stream = activeStreamRef.current;
          const track = stream?.getVideoTracks()[0];
          if (!track || track.readyState === 'ended') {
            // Never silently restart without user authorization — clean up and inform user
            stopVision(
              t('vision.errBackgroundEnded')
            );
          } else if (videoRef.current && videoRef.current.paused) {
            videoRef.current.play().catch(() => {});
          }
        }
      };

      const handleOrientationOrResize = () => {
        // Re-sync video playback cleanly if mobile orientation changes
        if (activeSourceRef.current !== 'none' && videoRef.current && videoRef.current.paused) {
          videoRef.current.play().catch(() => {});
        }
      };

      const handleDeviceChange = () => {
        if (activeSourceRef.current === 'camera') {
          const track = activeStreamRef.current?.getVideoTracks()[0];
          if (!track || track.readyState === 'ended') {
            stopVision(t('vision.errCameraDisconnected'));
          }
        }
      };

      document.addEventListener('visibilitychange', handleVisibilityChange);
      window.addEventListener('orientationchange', handleOrientationOrResize);
      navigator.mediaDevices?.addEventListener?.('devicechange', handleDeviceChange);

      return () => {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
        window.removeEventListener('orientationchange', handleOrientationOrResize);
        navigator.mediaDevices?.removeEventListener?.('devicechange', handleDeviceChange);
      };
    }, [stopVision, t]);

    // Cleanup on component unmount
    useEffect(() => {
      const transport = transportRef.current;
      return () => {
        if (frameLoopRef.current) clearInterval(frameLoopRef.current);
        if (autoPerceptionTimerRef.current) clearInterval(autoPerceptionTimerRef.current);
        transport.reset();
        stopMediaStreamSafely(activeStreamRef.current);
        activeStreamRef.current = null;
      };
    }, []);

    const captureAndDispatchOnce = useCallback(() => {
      if (
        activeSourceRef.current === 'none' ||
        isPausedRef.current ||
        isHiddenBackgroundRef.current ||
        !videoRef.current
      ) {
        return;
      }

      if (!captureCanvasRef.current) {
        captureCanvasRef.current = document.createElement('canvas');
      }

      const track = activeStreamRef.current?.getVideoTracks()[0];
      if (!track || track.readyState !== 'live') {
        return;
      }

      const processed = captureAndProcessVideoFrame(
        videoRef.current,
        captureCanvasRef.current,
        {
          maxDimension: 768,
          quality: 0.7,
          mirrorHorizontal:
            activeSourceRef.current === 'camera' && cameraFacingRef.current === 'user',
          prevSignature: transportRef.current.getLastSignature(),
        }
      );

      if (!processed) return;

      const wsReady = Boolean(isCallConnectedRef.current && onSendWsVideoFrame);
      const buffered = getWsBufferedAmount ? getWsBufferedAmount() : 0;

      transportRef.current.tryDispatchWsFrame(
        processed,
        wsReady,
        buffered,
        (base64Jpeg) => {
          onSendWsVideoFrame?.(base64Jpeg);
        }
      );

      setTransportStats(transportRef.current.getStats());
    }, [getWsBufferedAmount, onSendWsVideoFrame]);

    // Immediately push a fresh keyframe whenever WS connects or sessionEpoch advances
    useEffect(() => {
      if (activeSource !== 'none' && isCallConnected) {
        transportRef.current.resetFrameCadence();
        captureAndDispatchOnce();
      }
    }, [activeSource, isCallConnected, sessionEpoch, captureAndDispatchOnce]);

    // Unified Frame Capture & Live WS Streaming Loop (1 FPS default)
    useEffect(() => {
      if (activeSource === 'none') {
        if (frameLoopRef.current) {
          clearInterval(frameLoopRef.current);
          frameLoopRef.current = null;
        }
        return;
      }

      if (!captureCanvasRef.current) {
        captureCanvasRef.current = document.createElement('canvas');
      }

      const intervalMs = Math.round(1000 / targetFps);
      captureAndDispatchOnce();
      frameLoopRef.current = setInterval(captureAndDispatchOnce, intervalMs);

      return () => {
        if (frameLoopRef.current) {
          clearInterval(frameLoopRef.current);
          frameLoopRef.current = null;
        }
      };
    }, [activeSource, targetFps, captureAndDispatchOnce]);

    // Analyze Current Frame via Gemini Multimodal Vision API (/api/live/vision-analyze)
    const analyzeCurrentFrame = useCallback(
      async (
        mode: VisionMode = 'inspect',
        customPrompt?: string,
        point?: { x: number; y: number },
        options?: { silent?: boolean; onlyIfSceneChanged?: boolean }
      ) => {
        if (activeSourceRef.current === 'none' || !videoRef.current) {
          return;
        }
        const silent = Boolean(options?.silent);
        if (silent && isAnalyzingRef.current) {
          return;
        }
        if (!captureCanvasRef.current) {
          captureCanvasRef.current = document.createElement('canvas');
        }

        const processed = captureAndProcessVideoFrame(
          videoRef.current,
          captureCanvasRef.current,
          {
            maxDimension: activeSourceRef.current === 'screen' ? 1280 : 960,
            quality: 0.84,
            mirrorHorizontal:
              activeSourceRef.current === 'camera' && cameraFacingRef.current === 'user',
          }
        );

        if (!processed) {
          if (!silent) {
            reportError(t('vision.errFrameNotReady'));
          }
          return;
        }

        if (
          options?.onlyIfSceneChanged &&
          lastAutoSignatureRef.current &&
          processed.lumaSignature
        ) {
          const diff = computeFrameDifference(
            lastAutoSignatureRef.current,
            processed.lumaSignature
          );
          if (diff < 0.025) {
            return;
          }
        }

        if (processed.lumaSignature) {
          lastAutoSignatureRef.current = processed.lumaSignature;
        }

        isAnalyzingRef.current = true;
        setIsAnalyzing(true);
        const t0 = Date.now();
        try {
          const result = await transportRef.current.analyzeFrame({
            base64Jpeg: processed.base64Jpeg,
            mode,
            streamType: activeSourceRef.current === 'screen' ? 'screen' : 'camera',
            prompt: customPrompt,
            focusPoint: point,
            customGeminiKey,
            maxRetries: silent ? 0 : 1,
          });

          setVisionLatency(Date.now() - t0);
          setLatestAnalysis(result);
          if (!silent) {
            reportError(null);
            onVisionInsightGenerated?.(result);
          }
        } catch (err: any) {
          if (!silent && err?.name !== 'AbortError') {
            reportError(err?.message || t('vision.errAnalyzeFailed'));
          }
        } finally {
          isAnalyzingRef.current = false;
          setIsAnalyzing(false);
        }
      },
      [customGeminiKey, onVisionInsightGenerated, reportError, t]
    );

    // Sync detections triggered directly by Gemini Live tool calls (detect_objects_and_vision)
    const applyServerDetection = useCallback(
      (result: VisionAnalysisResult) => {
        if (!result || result.status !== 'success') return;
        setLatestAnalysis(result);
        if (typeof result.latencyMs === 'number' && result.latencyMs > 0) {
          setVisionLatency(result.latencyMs);
        }
        reportError(null);
      },
      [reportError]
    );

    // Real-Time Object Detection HUD Loop (change-gated every 4.5s + quick initial scan)
    useEffect(() => {
      if (!autoPerception || activeSource === 'none') {
        if (autoPerceptionTimerRef.current) {
          clearInterval(autoPerceptionTimerRef.current);
          autoPerceptionTimerRef.current = null;
        }
        return;
      }

      const initialScanTimer = setTimeout(() => {
        if (
          activeSourceRef.current !== 'none' &&
          !isPausedRef.current &&
          !isHiddenBackgroundRef.current &&
          !lastAutoSignatureRef.current
        ) {
          void analyzeCurrentFrame(
            activeSourceRef.current === 'screen' ? 'screen' : 'detect_objects',
            undefined,
            undefined,
            { silent: true, onlyIfSceneChanged: false }
          );
        }
      }, 950);

      autoPerceptionTimerRef.current = setInterval(() => {
        if (!isPausedRef.current && !isHiddenBackgroundRef.current) {
          void analyzeCurrentFrame(
            activeSourceRef.current === 'screen' ? 'screen' : 'detect_objects',
            undefined,
            undefined,
            { silent: true, onlyIfSceneChanged: true }
          );
        }
      }, 4500);

      return () => {
        clearTimeout(initialScanTimer);
        if (autoPerceptionTimerRef.current) {
          clearInterval(autoPerceptionTimerRef.current);
          autoPerceptionTimerRef.current = null;
        }
      };
    }, [autoPerception, activeSource, analyzeCurrentFrame]);

    const captureSnapshotBase64 = useCallback((): string | null => {
      if (
        activeSourceRef.current === 'none' ||
        isPausedRef.current ||
        !videoRef.current
      ) {
        return null;
      }
      if (!captureCanvasRef.current) {
        captureCanvasRef.current = document.createElement('canvas');
      }
      const processed = captureAndProcessVideoFrame(
        videoRef.current,
        captureCanvasRef.current,
        {
          maxDimension: activeSourceRef.current === 'screen' ? 1280 : 960,
          quality: 0.85,
          mirrorHorizontal:
            activeSourceRef.current === 'camera' && cameraFacingRef.current === 'user',
        }
      );
      return processed ? `data:image/jpeg;base64,${processed.base64Jpeg}` : null;
    }, []);

    const captureProactiveSnapshot = useCallback(
      (prevSignature?: Uint8ClampedArray | null) => {
        if (
          activeSourceRef.current !== 'camera' ||
          isPausedRef.current ||
          !videoRef.current
        ) {
          return null;
        }
        if (!captureCanvasRef.current) {
          captureCanvasRef.current = document.createElement('canvas');
        }
        const processed = captureAndProcessVideoFrame(
          videoRef.current,
          captureCanvasRef.current,
          {
            maxDimension: 640,
            quality: 0.65,
            mirrorHorizontal: cameraFacingRef.current === 'user',
            prevSignature: prevSignature ?? undefined,
          }
        );
        if (!processed || !processed.lumaSignature) return null;
        return {
          base64Jpeg: processed.base64Jpeg,
          lumaSignature: processed.lumaSignature,
          diffScore: processed.diffScore,
          width: processed.width,
          height: processed.height,
        };
      },
      []
    );

    useImperativeHandle(
      ref,
      () => ({
        startCamera,
        startScreenShare,
        stopVision: (reason?: string) => stopVision(reason),
        analyzeCurrentFrame: (mode = 'inspect', prompt?: string) =>
          analyzeCurrentFrame(mode, prompt),
        applyServerDetection,
        captureSnapshotBase64,
        captureProactiveSnapshot,
        getActiveSource: () => activeSourceRef.current,
        getCapabilities: () => capabilities,
      }),
      [
        analyzeCurrentFrame,
        applyServerDetection,
        capabilities,
        captureProactiveSnapshot,
        captureSnapshotBase64,
        startCamera,
        startScreenShare,
        stopVision,
      ]
    );

    const handleVideoCanvasClick = (e: React.MouseEvent<HTMLDivElement>) => {
      if (activeSource === 'none') return;
      const rect = e.currentTarget.getBoundingClientRect();
      const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
      setFocusPoint({ x, y });
      void analyzeCurrentFrame(
        'focus',
        'Analyze and explain specifically what is at the selected focal point.',
        { x, y }
      );
    };

    const handleCopyOcr = () => {
      if (latestAnalysis?.ocrText) {
        void navigator.clipboard.writeText(latestAnalysis.ocrText);
        setCopiedOcr(true);
        setTimeout(() => setCopiedOcr(false), 2000);
      }
    };

    // If neither stream is active and there is no vision error to show, render only the hidden capture canvas
    // (component remains mounted to preserve ref imperative calls from MitraLiveModal)
    if (activeSource === 'none' && !visionError) {
      return <canvas ref={captureCanvasRef} className="hidden" aria-hidden="true" />;
    }

    const sourceBadgeText =
      activeSource === 'screen'
        ? t('vision.badgeScreenActive')
        : t('vision.badgeCameraActive', {
            facing: cameraFacing === 'user' ? t('vision.facingFront') : t('vision.facingRear'),
          });

    const confirmedFrames =
      typeof serverAckedFrames === 'number'
        ? serverAckedFrames
        : transportStats.framesTransmitted;

    const transmissionBadge =
      activeSource === 'none'
        ? { label: t('vision.statusIdle'), color: 'text-slate-400 border-slate-600/50 bg-slate-900/80' }
        : streamInterrupted
          ? { label: t('vision.statusInterrupted'), color: 'text-amber-300 border-amber-500/50 bg-amber-950/80' }
          : isPaused || isHiddenBackground
            ? { label: t('vision.statusPaused'), color: 'text-amber-300 border-amber-500/50 bg-amber-950/80' }
            : isCallConnected
              ? confirmedFrames > 0
                ? {
                    label: t('vision.statusLiveSync', { frames: confirmedFrames }),
                    color: 'text-emerald-300 border-emerald-500/50 bg-emerald-950/80',
                  }
                : {
                    label: t('vision.statusSyncing'),
                    color: 'text-amber-300 border-amber-500/50 bg-amber-950/80',
                  }
              : {
                  label: t('vision.statusLocalPreview'),
                  color: 'text-amber-300 border-amber-500/50 bg-amber-950/80',
                };

    if (activeSource === 'none' && !visionError) {
      return (
        <div className="hidden" aria-hidden="true">
          <canvas ref={captureCanvasRef} className="hidden" />
          <video ref={videoRef} className="hidden" autoPlay playsInline muted />
        </div>
      );
    }

    return (
      <div
        data-testid="live-vision-panel"
        className={`relative flex flex-col rounded-2xl bg-[#070910]/95 backdrop-blur-xl border ${
          visionError && activeSource === 'none'
            ? 'border-rose-500/45'
            : 'border-white/12'
        } overflow-hidden text-slate-100 shadow-[0_24px_70px_rgba(0,0,0,0.65)] transition-all duration-300 w-full max-w-4xl mx-auto`}
      >
        <canvas ref={captureCanvasRef} className="hidden" aria-hidden="true" />
        {/* Top Error Banner when source failed to start */}
        {visionError && activeSource === 'none' && (
          <div className="p-3.5 bg-rose-950/40 flex flex-col gap-2.5 text-xs">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2 text-rose-200">
                <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-semibold text-rose-100">{t('vision.errorTitle')}</p>
                  <p className="text-rose-200/90 leading-relaxed">{visionError}</p>
                  {permissionState === 'denied' && (
                    <p className="text-[11px] text-rose-300/80">
                      {t('vision.permissionDeniedHint')}
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => reportError(null)}
                className="p-1 rounded-lg text-rose-300 hover:bg-rose-900/50 cursor-pointer shrink-0"
                title={t('vision.dismissErrorTitle')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {capabilities.hasCameraApi && (
                <button
                  type="button"
                  onClick={() => void startCamera()}
                  className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>{t('vision.retryCameraBtn')}</span>
                </button>
              )}
              {capabilities.hasScreenCaptureApi && (
                <button
                  type="button"
                  onClick={() => void startScreenShare()}
                  className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Monitor className="w-3.5 h-3.5" />
                  <span>{t('vision.chooseScreenBtn')}</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Active Vision Header & Controls */}
        {activeSource !== 'none' && (
          <>
            <div className="flex items-center justify-between px-3 py-2 bg-black/55 backdrop-blur-md border-b border-white/10 text-xs gap-2">
              <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-cyan-950/75 border border-cyan-500/40 text-cyan-300 font-semibold text-[11px] whitespace-nowrap shrink-0">
                  <span className="w-2 h-2 rounded-full bg-cyan-400" />
                  <span>{sourceBadgeText}</span>
                </span>

                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-semibold whitespace-nowrap ${transmissionBadge.color}`}
                >
                  <span>{transmissionBadge.label}</span>
                </span>

                <span className="hidden sm:inline-block px-1.5 py-0.5 rounded bg-[#171B26] border border-[#262C3E] text-[10px] font-mono text-slate-400">
                  {targetFps} FPS • {Math.round(transportStats.lastFrameBytes / 1024)}KB
                </span>

                {visionLatency > 0 && (
                  <span className="hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-950/60 border border-emerald-500/40 text-emerald-300 text-[10px] font-mono">
                    <Zap className="w-2.5 h-2.5" />
                    {visionLatency}ms
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {/* Pause / Resume Frame Transmission */}
                <button
                  type="button"
                  onClick={() => setIsPaused((p) => !p)}
                  className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                    isPaused
                      ? 'bg-amber-950/70 border-amber-400/50 text-amber-300'
                      : 'bg-[#151924] border-[#262C3E] text-slate-300 hover:text-white'
                  }`}
                  title={isPaused ? t('vision.resumeTitle') : t('vision.pauseTitle')}
                >
                  {isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                </button>

                {/* Configurable Rate Toggle (0.5 / 1 FPS) */}
                <button
                  type="button"
                  onClick={() => setTargetFps((f) => (f === 1 ? 0.5 : 1))}
                  className="px-2 py-1 rounded-lg bg-[#151924] border border-[#262C3E] text-[10px] font-mono text-slate-300 hover:text-white cursor-pointer"
                  title={t('vision.fpsTitle')}
                >
                  {targetFps}fps
                </button>

                {/* Torch Toggle if hardware supports it */}
                {activeSource === 'camera' && hasTorchCapability && (
                  <button
                    type="button"
                    onClick={() => void handleToggleTorch()}
                    className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                      isTorchOn
                        ? 'bg-amber-500/20 border-amber-400/60 text-amber-300'
                        : 'bg-[#151924] border-[#262C3E] text-slate-300 hover:text-white'
                    }`}
                    title={isTorchOn ? t('vision.torchOffTitle') : t('vision.torchOnTitle')}
                  >
                    <Flashlight className="w-3.5 h-3.5" />
                  </button>
                )}

                {/* Front/Rear Camera Switch */}
                {activeSource === 'camera' && (
                  <button
                    type="button"
                    onClick={() => void handleToggleCameraFacing()}
                    className="p-1.5 rounded-lg bg-[#151924] border border-[#262C3E] text-slate-300 hover:text-white hover:bg-[#1E2433] transition-colors cursor-pointer"
                    title={t('vision.switchCameraTitle')}
                  >
                    <SwitchCamera className="w-3.5 h-3.5" />
                  </button>
                )}

                {/* Toggle Overlays */}
                <button
                  type="button"
                  onClick={() => setShowOverlays((v) => !v)}
                  aria-label={showOverlays ? t('vision.hideOverlays') : t('vision.showOverlays')}
                  className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                    showOverlays
                      ? 'bg-cyan-950/60 border-cyan-400/40 text-cyan-300'
                      : 'bg-[#151924] border-[#262C3E] text-slate-500 hover:text-slate-300'
                  }`}
                  title={showOverlays ? t('vision.hideOverlays') : t('vision.showOverlays')}
                >
                  {showOverlays ? <Eye className="w-3.5 h-3.5" aria-hidden="true" /> : <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />}
                </button>

                {onToggleExpand && (
                  <button
                    type="button"
                    onClick={onToggleExpand}
                    aria-label={isExpanded ? t('vision.minimizeAria') : t('vision.maximizeAria')}
                    className="p-1.5 rounded-lg bg-[#151924] border border-[#262C3E] text-slate-300 hover:text-white transition-colors cursor-pointer"
                    title={isExpanded ? t('vision.minimizeShort') : t('vision.maximizeShort')}
                  >
                    {isExpanded ? <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" /> : <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />}
                  </button>
                )}

                {/* Visible Stop Camera / Stop Sharing Control */}
                <button
                  type="button"
                  onClick={() => stopVision()}
                  className="px-2.5 py-1 rounded-lg bg-rose-600/90 hover:bg-rose-500 text-white font-semibold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                  title={activeSource === 'screen' ? t('vision.stopScreenTitle') : t('vision.stopCameraTitle')}
                >
                  <Square className="w-2.5 h-2.5 fill-current" />
                  <span>{activeSource === 'screen' ? t('vision.stopSharingBtn') : t('vision.stopCameraBtn')}</span>
                </button>
              </div>
            </div>

            {/* Inline Non-Blocking Warning Banner (if an error happened while keeping stream) */}
            {visionError && (
              <div className="px-3 py-1.5 bg-amber-950/80 border-b border-amber-500/40 text-amber-200 text-[11px] flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 truncate">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span className="truncate">{visionError}</span>
                </span>
                <button
                  type="button"
                  onClick={() => reportError(null)}
                  className="text-amber-300 hover:text-white shrink-0 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Full-Stage Video Preview + Interactive Overlays */}
            <div
              onClick={handleVideoCanvasClick}
              className={`relative w-full bg-[#04060B] flex items-center justify-center overflow-hidden cursor-crosshair select-none transition-all duration-300 ${
                isExpanded
                  ? 'aspect-video min-h-[280px] sm:min-h-[400px] max-h-[72vh]'
                  : 'aspect-[4/3] sm:aspect-video min-h-[240px] sm:min-h-[340px] max-h-[56vh]'
              }`}
            >
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                onLoadedData={() => captureAndDispatchOnce()}
                onPlaying={() => captureAndDispatchOnce()}
                className={`w-full h-full ${
                  activeSource === 'screen' ? 'object-contain bg-[#05070B]' : 'object-cover'
                } ${activeSource === 'camera' && cameraFacing === 'user' ? 'scale-x-[-1]' : ''}`}
              />

              {/* Red Privacy Guard Badge ("Live Sharing") */}
              <div
                data-testid="live-sharing-badge"
                className="absolute top-3 left-3 z-30 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-rose-600/95 border border-rose-300/60 text-white text-[10px] font-bold tracking-wide shadow-lg backdrop-blur-md pointer-events-none whitespace-nowrap"
              >
                <span className="w-2 h-2 rounded-full bg-white" />
                <span>{t('vision.liveSharing')}</span>
                <span className="opacity-90 font-mono tabular-nums">
                  • {activeSource === 'screen' ? t('vision.sourceScreen') : t('vision.sourceCamera')} • {targetFps} FPS
                </span>
              </div>

              {/* Stage Quick Overlay Controls: Front/Back Camera Flip + Maximize/Minimize */}
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute top-3 right-3 z-30 flex items-center gap-2"
              >
                {activeSource === 'camera' && (
                  <button
                    type="button"
                    data-testid="stage-flip-camera-btn"
                    onClick={() => void handleToggleCameraFacing()}
                    className="min-w-[40px] min-h-[40px] px-2.5 rounded-xl bg-black/75 hover:bg-black/90 border border-white/20 text-white shadow-lg backdrop-blur-md inline-flex items-center justify-center gap-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                    title={t('vision.switchCameraTitle')}
                    aria-label={t('vision.flipCameraAria')}
                  >
                    <SwitchCamera className="w-4 h-4" />
                    <span className="hidden sm:inline">
                      {cameraFacing === 'user' ? t('vision.facingFront') : t('vision.facingRear')}
                    </span>
                  </button>
                )}

                {onToggleExpand && (
                  <button
                    type="button"
                    data-testid="stage-maximize-btn"
                    onClick={onToggleExpand}
                    className="min-w-[40px] min-h-[40px] px-2.5 rounded-xl bg-black/75 hover:bg-black/90 border border-white/20 text-white shadow-lg backdrop-blur-md inline-flex items-center justify-center gap-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                    title={isExpanded ? t('vision.minimizeStageTitle') : t('vision.maximizeStageTitle')}
                    aria-label={isExpanded ? t('vision.minimizeStageAria') : t('vision.maximizeStageAria')}
                  >
                    {isExpanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                  </button>
                )}
              </div>

              {/* Live Object Count Pill */}
              {showOverlays && (latestAnalysis?.detectedElements?.length || 0) > 0 && (
                <div
                  data-testid="live-object-count-pill"
                  className="absolute top-12 left-3 z-30 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-950/90 border border-emerald-400/60 text-emerald-200 text-[10px] font-bold shadow-lg backdrop-blur-md pointer-events-none tabular-nums"
                >
                  <Crosshair className="w-3 h-3 text-emerald-400" />
                  <span>{t('vision.objectCount', { count: latestAnalysis!.detectedElements.length })}</span>
                </div>
              )}

              {/* Laser Scanner Overlay */}
              {showOverlays && showLaserScanner && !isPaused && !streamInterrupted && (
                <div className="absolute inset-0 pointer-events-none overflow-hidden z-10">
                  <div className="w-full h-0.5 bg-gradient-to-r from-transparent via-cyan-400 to-transparent shadow-[0_0_12px_#22D3EE] animate-[scanBeam_3.2s_ease-in-out_infinite]" />
                </div>
              )}

              {/* Viewfinder Reticles */}
              {showOverlays && (
                <div className="absolute inset-2 pointer-events-none z-10 flex flex-col justify-between">
                  <div className="flex justify-between">
                    <div className="w-4 h-4 border-t-2 border-l-2 border-cyan-400/65" />
                    <div className="w-4 h-4 border-t-2 border-r-2 border-cyan-400/65" />
                  </div>
                  <div className="flex justify-between">
                    <div className="w-4 h-4 border-b-2 border-l-2 border-cyan-400/65" />
                    <div className="w-4 h-4 border-b-2 border-r-2 border-cyan-400/65" />
                  </div>
                </div>
              )}

              {/* Bounding Boxes Overlay */}
              {showOverlays &&
                latestAnalysis?.detectedElements?.map((elem) => {
                  const [ymin, xmin, ymax, xmax] = elem.box2d;
                  const top = `${ymin / 10}%`;
                  const left = `${xmin / 10}%`;
                  const width = `${Math.max(4, (xmax - xmin) / 10)}%`;
                  const height = `${Math.max(4, (ymax - ymin) / 10)}%`;
                  const colors = CATEGORY_COLORS[elem.category] || CATEGORY_COLORS.object;
                  const isSelected = selectedElement?.id === elem.id;

                  return (
                    <div
                      key={elem.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedElement(elem);
                      }}
                      style={{ top, left, width, height }}
                      className={`absolute z-20 border-2 rounded transition-all duration-200 pointer-events-auto cursor-pointer ${
                        colors.border
                      } ${
                        isSelected
                          ? 'bg-cyan-500/20 shadow-[0_0_16px_rgba(6,182,212,0.45)] ring-2 ring-white/50'
                          : 'bg-black/10 hover:bg-black/25'
                      }`}
                    >
                      <div
                        className={`absolute -top-6 left-0 flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold tracking-tight whitespace-nowrap shadow-md backdrop-blur-md ${colors.bg} ${colors.text} border ${colors.border}`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${colors.dot}`} />
                        <span>{elem.label}</span>
                        <span className="opacity-75 font-mono">
                          {Math.round(elem.confidence * 100)}%
                        </span>
                      </div>
                    </div>
                  );
                })}

              {/* Interactive Focus Point Reticle */}
              {focusPoint && (
                <div
                  style={{ left: `${focusPoint.x * 100}%`, top: `${focusPoint.y * 100}%` }}
                  className="absolute z-30 -translate-x-1/2 -translate-y-1/2 pointer-events-none"
                >
                  <div className="relative flex items-center justify-center">
                    <div className="w-11 h-11 rounded-full border-2 border-cyan-400 border-dashed animate-spin" />
                    <Crosshair className="absolute w-5 h-5 text-cyan-300" />
                  </div>
                </div>
              )}

              {/* Processing Indicator */}
              {isAnalyzing && (
                <div className="absolute top-14 right-3 z-30 flex items-center gap-1.5 px-3 py-1 rounded-full bg-black/80 border border-cyan-400/60 text-cyan-300 text-[11px] font-semibold backdrop-blur-md">
                  <Sparkles className="w-3.5 h-3.5 animate-spin" />
                  <span>{t('vision.analyzing')}</span>
                </div>
              )}

              {/* Selected Bounding Box Detail Card */}
              {selectedElement && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="absolute bottom-2.5 left-2.5 right-2.5 z-30 p-3 rounded-xl bg-[#0F121C]/95 border border-cyan-500/50 text-xs shadow-2xl backdrop-blur-md flex flex-col gap-1.5"
                >
                  <div className="flex items-center justify-between text-cyan-300 font-semibold">
                    <span className="flex items-center gap-1.5">
                      <Brain className="w-4 h-4 text-cyan-400" />
                      {selectedElement.label} ({Math.round(selectedElement.confidence * 100)}%)
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedElement(null)}
                      className="text-slate-400 hover:text-white cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  {selectedElement.detail && <p className="text-slate-300">{selectedElement.detail}</p>}
                </div>
              )}
            </div>

            {/* Action Chips Bar */}
            <div className="px-2.5 py-2 bg-[#0D1018] border-t border-[#1F2536] flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              <button
                type="button"
                onClick={() => void analyzeCurrentFrame('inspect')}
                disabled={isAnalyzing}
                className="px-2.5 py-1.5 rounded-xl bg-cyan-950/75 border border-cyan-500/40 text-cyan-300 hover:bg-cyan-900/60 font-semibold text-[11px] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{t('vision.actionInspect')}</span>
              </button>

              <button
                type="button"
                onClick={() => void analyzeCurrentFrame('ocr')}
                disabled={isAnalyzing}
                className="px-2.5 py-1.5 rounded-xl bg-teal-950/75 border border-teal-500/40 text-teal-300 hover:bg-teal-900/60 font-semibold text-[11px] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer disabled:opacity-50"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>{t('vision.actionOcr')}</span>
              </button>

              <button
                type="button"
                onClick={() => void analyzeCurrentFrame('screen')}
                disabled={isAnalyzing}
                className="px-2.5 py-1.5 rounded-xl bg-purple-950/75 border border-purple-500/40 text-purple-300 hover:bg-purple-900/60 font-semibold text-[11px] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer disabled:opacity-50"
              >
                <Monitor className="w-3.5 h-3.5" />
                <span>{t('vision.actionUiCode')}</span>
              </button>

              <button
                type="button"
                onClick={() => setAutoPerception((v) => !v)}
                className={`px-2.5 py-1.5 rounded-xl border font-semibold text-[11px] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
                  autoPerception
                    ? 'bg-emerald-950/90 border-emerald-400 text-emerald-300'
                    : 'bg-[#151924] border-[#262C3E] text-slate-400 hover:text-slate-200'
                }`}
                title={t('vision.autoDetectTitle')}
              >
                <Radio className={`w-3 h-3 ${autoPerception ? 'animate-pulse text-emerald-400' : ''}`} />
                <span>
                  {autoPerception ? t('vision.autoDetectOn') : t('vision.autoDetectOff')}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setShowLaserScanner((v) => !v)}
                className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
                  showLaserScanner
                    ? 'bg-[#151924] border-cyan-500/40 text-cyan-300'
                    : 'bg-[#151924] border-[#262C3E] text-slate-500'
                }`}
              >
                <Scan className="w-3 h-3 inline mr-1" />
                {t('vision.beamBtn')}
              </button>
            </div>

            {/* Latest Visual Analysis Summary & OCR Panel */}
            {latestAnalysis && (
              <div className="bg-[#0B0D14] border-t border-[#1C2130] p-3 text-xs space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0">
                    <Sparkles className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-100 leading-snug">
                        {latestAnalysis.summary}
                      </p>
                      {latestAnalysis.voiceResponse && (
                        <p className="text-cyan-300 italic mt-0.5 leading-snug">
                          “{latestAnalysis.voiceResponse}”
                        </p>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowDetailsDrawer((v) => !v)}
                    className="text-slate-400 hover:text-white p-1 rounded hover:bg-[#1A1F2C] shrink-0 cursor-pointer"
                    title={t('vision.detailsTitle')}
                  >
                    {showDetailsDrawer ? (
                      <ChevronUp className="w-4 h-4" />
                    ) : (
                      <ChevronDown className="w-4 h-4" />
                    )}
                  </button>
                </div>

                {showDetailsDrawer && (
                  <div className="space-y-2 pt-2 border-t border-[#1C2130]">
                    {latestAnalysis.insights.length > 0 && (
                      <ul className="space-y-1 pl-4 list-disc text-slate-300">
                        {latestAnalysis.insights.map((ins, i) => (
                          <li key={i}>{ins}</li>
                        ))}
                      </ul>
                    )}

                    {latestAnalysis.ocrText && (
                      <div className="p-2.5 rounded-lg bg-[#07090E] border border-[#202738] space-y-1">
                        <div className="flex items-center justify-between text-slate-400 font-semibold text-[11px]">
                          <span>{t('vision.ocrLabel')}</span>
                          <button
                            type="button"
                            onClick={handleCopyOcr}
                            className="text-cyan-400 hover:text-cyan-300 inline-flex items-center gap-1 cursor-pointer"
                          >
                            {copiedOcr ? (
                              <Check className="w-3 h-3 text-emerald-400" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            <span>{copiedOcr ? t('vision.copiedBtn') : t('vision.copyBtn')}</span>
                          </button>
                        </div>
                        <pre className="text-[11px] font-mono text-slate-300 whitespace-pre-wrap max-h-28 overflow-y-auto custom-scrollbar">
                          {latestAnalysis.ocrText}
                        </pre>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    );
  }
);

LiveVision.displayName = 'LiveVision';
