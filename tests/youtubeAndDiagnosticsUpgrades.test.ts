/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  buildYouTubeEmbedUrl,
  canonicalizeSourceUrlKey,
  extractYouTubeVideoId,
} from '../src/utils/youtubeEmbed.ts';
import { resolveSearchEngineBillingMeta } from '../src/utils/diagnosticsMeta.ts';
import { canonicalizeSearchUrl } from '../src/lib/tools/webMarketSearchTools.ts';
import {
  executeSearchYoutubeTool,
  verifyYouTubeVideoPlayable,
} from '../src/lib/tools/youtubeTools.ts';

test('buildYouTubeEmbedUrl adds cc_load_policy=1 and safe cc_lang_pref only when captionsEnabled is true', () => {
  const withCcHi = buildYouTubeEmbedUrl('dQw4w9WgXcQ', {
    captionsEnabled: true,
    captionsLang: 'hi-IN',
  });
  const parsedOn = new URL(withCcHi);
  assert.equal(parsedOn.searchParams.get('cc_load_policy'), '1');
  assert.equal(parsedOn.searchParams.get('cc_lang_pref'), 'hi');

  const withCcInvalidLang = buildYouTubeEmbedUrl('dQw4w9WgXcQ', {
    captionsEnabled: true,
    captionsLang: 'invalid-language-tag',
  });
  const parsedInvalid = new URL(withCcInvalidLang);
  assert.equal(parsedInvalid.searchParams.get('cc_load_policy'), '1');
  assert.equal(parsedInvalid.searchParams.get('cc_lang_pref'), null);

  const withoutCc = buildYouTubeEmbedUrl('dQw4w9WgXcQ', {
    captionsEnabled: false,
    captionsLang: 'en',
  });
  const parsedOff = new URL(withoutCc);
  assert.equal(parsedOff.searchParams.get('cc_load_policy'), null);
  assert.equal(parsedOff.searchParams.get('cc_lang_pref'), null);
});

test('resolveSearchEngineBillingMeta strips parenthetical suffixes and classifies opt-in engines accurately', () => {
  assert.deepEqual(resolveSearchEngineBillingMeta('Bright Data SERP (any)'), {
    engine: 'Bright Data SERP',
    billingTier: 'opt-in',
  });
  assert.deepEqual(resolveSearchEngineBillingMeta('brightdata (fallback)'), {
    engine: 'Bright Data SERP',
    billingTier: 'opt-in',
  });
  assert.deepEqual(resolveSearchEngineBillingMeta('Tavily (live)'), {
    engine: 'Tavily',
    billingTier: 'opt-in',
  });
  assert.deepEqual(resolveSearchEngineBillingMeta('Exa AI (any)'), {
    engine: 'Exa AI',
    billingTier: 'opt-in',
  });
  assert.deepEqual(resolveSearchEngineBillingMeta('Firecrawl v2 (scrape)'), {
    engine: 'Firecrawl v2',
    billingTier: 'opt-in',
  });
  assert.deepEqual(resolveSearchEngineBillingMeta('DuckDuckGo'), {
    engine: 'DuckDuckGo',
    billingTier: 'free',
  });
});

test('canonical URL deduplication merges YouTube variants (case-preserved) and strips tracking params', () => {
  const watchUrl = 'https://www.youtube.com/watch?v=AbC123_xyZ9&si=shareToken123&utm_source=x';
  const shortUrl = 'https://youtu.be/AbC123_xyZ9?si=otherToken&t=42';
  assert.equal(extractYouTubeVideoId(watchUrl), 'AbC123_xyZ9');
  assert.equal(extractYouTubeVideoId(shortUrl), 'AbC123_xyZ9');
  assert.equal(canonicalizeSourceUrlKey(watchUrl), 'yt:AbC123_xyZ9');
  assert.equal(canonicalizeSourceUrlKey(shortUrl), 'yt:AbC123_xyZ9');
  assert.equal(canonicalizeSearchUrl(watchUrl), 'yt:AbC123_xyZ9');
  assert.equal(canonicalizeSearchUrl(shortUrl), 'yt:AbC123_xyZ9');

  const webA = 'https://www.Example.COM/News/Article/?utm_source=google&ref=home&si=abc123&page=2';
  const webB = 'https://example.com/news/article?page=2';
  assert.equal(canonicalizeSourceUrlKey(webA), canonicalizeSourceUrlKey(webB));
  assert.equal(canonicalizeSearchUrl(webA), 'https://example.com/news/article?page=2');
});

test('verifyYouTubeVideoPlayable and executeSearchYoutubeTool drop dead/invalid IDs and promote next playable video', async () => {
  const origFetch = globalThis.fetch;
  const origYtKey = process.env.YOUTUBE_API_KEY;
  delete process.env.YOUTUBE_API_KEY;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('youtube.com/results')) {
      const payload = {
        contents: {
          twoColumnSearchResultsRenderer: {
            primaryContents: {
              sectionListRenderer: {
                contents: [
                  {
                    itemSectionRenderer: {
                      contents: [
                        {
                          videoRenderer: {
                            videoId: 'deadVideo01',
                            title: { runs: [{ text: 'Dead Video 1' }] },
                            ownerText: { runs: [{ text: 'Ghost Channel' }] },
                          },
                        },
                        {
                          videoRenderer: {
                            videoId: 'badJsonVid2',
                            title: { runs: [{ text: 'Bad JSON Video' }] },
                            ownerText: { runs: [{ text: 'Broken Channel' }] },
                          },
                        },
                        {
                          videoRenderer: {
                            videoId: 'LivePlay_03',
                            title: { runs: [{ text: 'Playable Song 3' }] },
                            ownerText: { runs: [{ text: 'Verified Artist' }] },
                          },
                        },
                      ],
                    },
                  },
                ],
              },
            },
          },
        },
      };
      return new Response(
        `<html><script>var ytInitialData = ${JSON.stringify(payload)};</script></html>`,
        { status: 200, headers: { 'Content-Type': 'text/html' } }
      );
    }
    if (url.includes('youtube.com/oembed')) {
      if (url.includes('deadVideo01')) {
        return new Response('Not Found', { status: 404 });
      }
      if (url.includes('badJsonVid2')) {
        return new Response('not valid json {{{', { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('LivePlay_03')) {
        return new Response(
          JSON.stringify({ title: 'Playable Song 3', author_name: 'Verified Artist' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
    }
    return new Response('', { status: 404 });
  }) as typeof fetch;

  try {
    assert.equal(await verifyYouTubeVideoPlayable('deadVideo01'), false);
    assert.equal(await verifyYouTubeVideoPlayable('badJsonVid2'), false);
    assert.equal(await verifyYouTubeVideoPlayable('LivePlay_03'), true);

    const result = await executeSearchYoutubeTool({ query: 'hindi song', limit: 2 });
    assert.equal(result.status, 'success');
    assert.equal(result.videos.length, 1);
    assert.equal(result.videos[0].videoId, 'LivePlay_03');
    assert.equal(result.videos[0].title, 'Playable Song 3');
  } finally {
    globalThis.fetch = origFetch;
    if (origYtKey !== undefined) {
      process.env.YOUTUBE_API_KEY = origYtKey;
    }
  }
});

test('server.ts uses pure semantic YouTube routing without English-only or regional keyword lists', () => {
  const serverSrc = fs.readFileSync('server.ts', 'utf8');
  assert.ok(serverSrc.includes("youtubeIntent?: 'play' | 'analyze' | 'none';"));
  assert.ok(serverSrc.includes("const semanticIsYouTubePlay = semanticRoute?.youtubeIntent === 'play';"));
  assert.ok(serverSrc.includes('const asksDirectYouTubeSearchPlay = !explicitYouTubeUrlId && semanticIsYouTubePlay;'));
  assert.equal(serverSrc.includes('hasEnglishYoutubePlayVerb'), false);
  assert.equal(serverSrc.includes('hasEnglishYoutubeNoun'), false);
  assert.equal(serverSrc.includes('hasHinglishYoutubeCue'), false);
  assert.ok(serverSrc.includes('stripUnverifiedYouTubeOutputs'));
});
