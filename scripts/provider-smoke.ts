/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Provider Smoke Test (Group P6)
 * Sends one minimal request to every configured provider/model using real environment keys
 * and prints status, latency, first-token time (TTFT), and empty/non-empty result.
 *
 * Usage:
 *   npx tsx scripts/provider-smoke.ts
 */

import dotenv from 'dotenv';

dotenv.config();

interface SmokeTarget {
  provider: 'gemini' | 'groq' | 'nvidia' | 'openrouter' | 'cloudflare' | 'sarvam';
  model: string;
  keyPresent: boolean;
  run: () => Promise<{ status: number; ttftMs: number; totalMs: number; empty: boolean; detail: string }>;
}

const TIMEOUT_MS = 25_000;

async function smokeOpenAiCompat(params: {
  url: string;
  apiKey: string;
  model: string;
  extraHeaders?: Record<string, string>;
}): Promise<{ status: number; ttftMs: number; totalMs: number; empty: boolean; detail: string }> {
  const t0 = Date.now();
  const res = await fetch(params.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.apiKey}`,
      'Content-Type': 'application/json',
      ...(params.extraHeaders || {}),
    },
    body: JSON.stringify({
      model: params.model,
      messages: [{ role: 'user', content: 'Reply with exactly: OK' }],
      max_tokens: 32,
      stream: false,
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const ttftMs = Date.now() - t0;
  const raw = await res.text().catch(() => '');
  const totalMs = Date.now() - t0;
  if (!res.ok) {
    return { status: res.status, ttftMs, totalMs, empty: true, detail: raw.slice(0, 120).replace(/\s+/g, ' ') };
  }
  try {
    const parsed = JSON.parse(raw) as {
      choices?: Array<{ message?: { content?: string; reasoning_content?: string } }>;
      result?: { response?: string };
    };
    const text = String(parsed?.choices?.[0]?.message?.content ?? parsed?.result?.response ?? '').trim();
    return {
      status: res.status,
      ttftMs,
      totalMs,
      empty: text.length === 0,
      detail: text.length > 0 ? 'non-empty' : 'empty-content',
    };
  } catch {
    return { status: res.status, ttftMs, totalMs, empty: true, detail: 'invalid-json' };
  }
}

async function main() {
  const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
  const groqKey = (process.env.GROQ_API_KEY || '').trim();
  const nvidiaKey = (process.env.NVIDIA_API_KEY || '').trim();
  const openrouterKey = (process.env.OPENROUTER_API_KEY || '').trim();
  const sarvamKey = (process.env.SARVAM_API_KEY || '').trim();
  const cfAccount = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const cfToken = (process.env.CLOUDFLARE_API_TOKEN || '').trim();

  const targets: SmokeTarget[] = [
    {
      provider: 'gemini',
      model: 'gemini-flash-latest',
      keyPresent: Boolean(geminiKey),
      run: async () => {
        const t0 = Date.now();
        const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent?key=${encodeURIComponent(geminiKey)}`;
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: 'Reply with exactly: OK' }] }],
          }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        const ttftMs = Date.now() - t0;
        const raw = await res.text().catch(() => '');
        const totalMs = Date.now() - t0;
        if (!res.ok) return { status: res.status, ttftMs, totalMs, empty: true, detail: raw.slice(0, 120).replace(/\s+/g, ' ') };
        try {
          const parsed = JSON.parse(raw) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
          const text = String(parsed?.candidates?.[0]?.content?.parts?.[0]?.text ?? '').trim();
          return { status: res.status, ttftMs, totalMs, empty: !text, detail: text ? 'non-empty' : 'empty-content' };
        } catch {
          return { status: res.status, ttftMs, totalMs, empty: true, detail: 'invalid-json' };
        }
      },
    },
    {
      provider: 'groq',
      model: 'openai/gpt-oss-120b',
      keyPresent: Boolean(groqKey),
      run: () => smokeOpenAiCompat({ url: 'https://api.groq.com/openai/v1/chat/completions', apiKey: groqKey, model: 'openai/gpt-oss-120b' }),
    },
    {
      provider: 'nvidia',
      model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
      keyPresent: Boolean(nvidiaKey),
      run: () =>
        smokeOpenAiCompat({
          url: 'https://integrate.api.nvidia.com/v1/chat/completions',
          apiKey: nvidiaKey,
          model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
        }),
    },
    {
      provider: 'openrouter',
      model: 'openrouter/free',
      keyPresent: Boolean(openrouterKey),
      run: () =>
        smokeOpenAiCompat({
          url: 'https://openrouter.ai/api/v1/chat/completions',
          apiKey: openrouterKey,
          model: 'openrouter/free',
          extraHeaders: { 'HTTP-Referer': 'https://tattva-ai.local', 'X-Title': 'Tattva AI Smoke' },
        }),
    },
    {
      provider: 'cloudflare',
      model: '@cf/google/gemma-4-26b-a4b-it',
      keyPresent: Boolean(cfAccount && cfToken),
      run: () =>
        smokeOpenAiCompat({
          url: `https://api.cloudflare.com/client/v4/accounts/${cfAccount}/ai/v1/chat/completions`,
          apiKey: cfToken,
          model: '@cf/google/gemma-4-26b-a4b-it',
        }),
    },
    {
      provider: 'sarvam',
      model: 'sarvam-105b',
      keyPresent: Boolean(sarvamKey),
      run: () =>
        smokeOpenAiCompat({
          url: 'https://api.sarvam.ai/v1/chat/completions',
          apiKey: sarvamKey,
          model: 'sarvam-105b',
        }),
    },
  ];

  let executed = 0;
  console.log('provider\tmodel\tstatus\tttftMs\ttotalMs\toutput\tdetail');
  for (const t of targets) {
    if (!t.keyPresent) {
      console.log(`${t.provider}\t${t.model}\tSKIP\t-\t-\tno-key\tmissing env key`);
      continue;
    }
    executed += 1;
    try {
      const r = await t.run();
      console.log(`${t.provider}\t${t.model}\t${r.status}\t${r.ttftMs}\t${r.totalMs}\t${r.empty ? 'EMPTY' : 'NON-EMPTY'}\t${r.detail}`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.log(`${t.provider}\t${t.model}\tERR\t-\t-\tERROR\t${msg.slice(0, 120)}`);
    }
  }
  console.log(`SUMMARY: executed=${executed} total=${targets.length}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
