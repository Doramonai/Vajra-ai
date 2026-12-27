/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { InChatArtifact, InChatSlide, InChatGmailDraft, InChatQuizData, InChatQuizQuestion } from '../types';
import { buildReactStandaloneHtml } from './widgetRuntime';

/**
 * Deterministic 32-bit FNV-1a content hash so artifact IDs remain stable across
 * re-renders for unchanged content and update immediately when content changes.
 */
export function computeArtifactId(type: string, title: string, content: string, index: number = 0): string {
  const input = `${type}::${title}::${content}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const hex = (hash >>> 0).toString(16).padStart(8, '0');
  return `artifact-${type}-${hex}-${content.length}-${index}`;
}

function parseCsvArtifact(rawContent: string): { headers: string[]; rows: string[][] } | null {
  try {
    const text = (rawContent || '').trim();
    if (!text || text.length < 3) return null;

    const parseLine = (line: string): string[] => {
      const result: string[] = [];
      let current = '';
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const char = line[i];
        if (char === '"') {
          if (inQuotes && line[i + 1] === '"') {
            current += '"';
            i++;
          } else {
            inQuotes = !inQuotes;
          }
        } else if (char === ',' && !inQuotes) {
          result.push(current.trim());
          current = '';
        } else {
          current += char;
        }
      }
      result.push(current.trim());
      return result;
    };

    const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) return null;

    const headers = parseLine(lines[0]);
    if (headers.length < 2) return null;

    const rows: string[][] = [];
    for (let i = 1; i < lines.length; i++) {
      const parsed = parseLine(lines[i]);
      if (parsed.length > 0 && parsed.some((cell) => cell.length > 0)) {
        while (parsed.length < headers.length) parsed.push('');
        rows.push(parsed.slice(0, Math.max(headers.length, 12)));
      }
    }

    if (rows.length === 0) return null;
    return { headers, rows };
  } catch {
    return null;
  }
}

function parseQuizPayload(rawContent: string, fallbackTitle: string): InChatQuizData | null {
  try {
    const cleaned = (rawContent || '').replace(/```json|```/gi, '').trim();
    const obj = JSON.parse(cleaned);
    const rawQuestions = Array.isArray(obj?.questions) ? obj.questions : Array.isArray(obj) ? obj : [];
    const questions: InChatQuizQuestion[] = [];
    for (let i = 0; i < rawQuestions.length; i++) {
      const q = rawQuestions[i];
      const questionText = typeof q?.question === 'string' ? q.question.trim() : '';
      const options = Array.isArray(q?.options)
        ? q.options.map((o: any) => String(o ?? '').trim()).filter(Boolean)
        : [];
      const correctIndex = typeof q?.correctIndex === 'number'
        ? Math.max(0, Math.min(options.length - 1, q.correctIndex))
        : 0;
      if (questionText && options.length >= 2) {
        questions.push({
          id: typeof q?.id === 'number' ? q.id : i + 1,
          question: questionText,
          options,
          correctIndex,
          explanation: typeof q?.explanation === 'string' ? q.explanation.trim() : '',
        });
      }
    }
    if (questions.length === 0) return null;

    const rawCards = Array.isArray(obj?.cards) ? obj.cards : [];
    const cards = rawCards
      .map((c: any) => ({
        front: String(c?.front || c?.question || '').trim(),
        back: String(c?.back || c?.answer || '').trim(),
      }))
      .filter((c: any) => c.front && c.back);

    const timeLimitSec =
      typeof obj?.timeLimitSec === 'number' && obj.timeLimitSec > 0
        ? Math.min(3600, Math.max(30, Math.round(obj.timeLimitSec)))
        : undefined;

    return {
      title: (typeof obj?.title === 'string' && obj.title.trim()) || fallbackTitle || 'इंटरएक्टिव स्टडी क्विज़',
      topic: typeof obj?.topic === 'string' ? obj.topic.trim() : undefined,
      difficulty:
        obj?.difficulty === 'easy' || obj?.difficulty === 'hard' || obj?.difficulty === 'medium'
          ? obj.difficulty
          : 'medium',
      timeLimitSec,
      questions,
      cards: cards.length > 0 ? cards : undefined,
    };
  } catch {
    return null;
  }
}

/**
 * Strictly extracts and validates an 11-character YouTube video ID from a URL or ID string.
 */
export function extractYouTubeVideoId(urlOrId: string): string | null {
  const raw = (urlOrId || '').trim();
  if (!raw) return null;
  if (/^[a-zA-Z0-9_-]{11}$/.test(raw)) {
    return raw;
  }
  const stripped = raw.replace(/^https?:\/\//i, '').replace(/^(?:www|m|music)\./i, '');
  const match = stripped.match(
    /^(?:youtube\.com\/(?:embed\/|shorts\/|live\/)|youtu\.be\/|youtube-nocookie\.com\/embed\/)([a-zA-Z0-9_-]{11})(?![a-zA-Z0-9_-])/i
  );
  if (match?.[1] && /^[a-zA-Z0-9_-]{11}$/.test(match[1])) {
    return match[1];
  }
  const watchMatch = raw.match(/youtube\.com\/watch\?([^\s"'<>]+)/i);
  if (watchMatch?.[1]) {
    const vMatch = watchMatch[1].match(/(?:^|&)v=([a-zA-Z0-9_-]{11})(?:&|$)/);
    if (vMatch?.[1]) return vMatch[1];
  }
  return null;
}

/**
 * Extracts in-chat dynamic artifacts from raw model response text.
 * Returns an array of detected artifacts and the cleaned message text.
 */
export function detectInChatArtifacts(
  rawText: string,
  isStreaming: boolean = false
): {
  artifacts: InChatArtifact[];
  cleanedText: string;
} {
  if (!rawText || typeof rawText !== 'string') {
    return { artifacts: [], cleanedText: rawText || '' };
  }

  const artifacts: InChatArtifact[] = [];
  let workingText = rawText;

  // 1. Check for explicit :::artifact{type="..." ...} ... ::: blocks
  const explicitArtifactRegex = /:::artifact\{([^}]+)\}\r?\n?([\s\S]*?)(?::::|$)/g;
  let match: RegExpExecArray | null;

  while ((match = explicitArtifactRegex.exec(rawText)) !== null) {
    const attrString = match[1];
    const bodyContent = match[2]?.trim() || '';

    // Parse attributes
    const typeMatch = attrString.match(/type=["']([^"']+)["']/i);
    const titleMatch = attrString.match(/title=["']([^"']+)["']/i);
    const toMatch = attrString.match(/to=["']([^"']+)["']/i);
    const subjectMatch = attrString.match(/subject=["']([^"']+)["']/i);
    const langMatch = attrString.match(/language=["']([^"']+)["']/i);

    const type = (typeMatch ? typeMatch[1].toLowerCase() : 'doc') as InChatArtifact['type'];
    const title = titleMatch
      ? titleMatch[1]
      : type === 'slides'
      ? 'गूगल स्लाइड प्रस्तुति (Google Slides Deck)'
      : type === 'gmail'
      ? 'ईमेल ड्राफ्ट (Email Draft)'
      : type === 'pdf'
      ? 'दस्तावेज़ (PDF Document)'
      : type === 'youtube'
      ? 'YouTube वीडियो प्लेयर (YouTube Video)'
      : 'कोड स्क्रिप्ट (Code Script)';

    if (type === 'slides') {
      const slides = parseSlidesFromText(bodyContent, title);
      artifacts.push({
        id: computeArtifactId('slides', title, bodyContent, artifacts.length),
        type: 'slides',
        title,
        rawContent: bodyContent,
        slides,
      });
    } else if (type === 'gmail') {
      const email = parseEmailDraft(bodyContent, toMatch?.[1], subjectMatch?.[1]);
      artifacts.push({
        id: computeArtifactId('gmail', title, bodyContent, artifacts.length),
        type: 'gmail',
        title,
        rawContent: bodyContent,
        email,
      });
    } else if (type === 'pdf') {
      artifacts.push({
        id: computeArtifactId('pdf', title, bodyContent, artifacts.length),
        type: 'pdf',
        title,
        rawContent: bodyContent,
        pageCount: Math.max(1, Math.ceil(bodyContent.split('\n').length / 35)),
      });
    } else if (type === 'code') {
      artifacts.push({
        id: computeArtifactId('code', title, bodyContent, artifacts.length),
        type: 'code',
        title,
        rawContent: bodyContent,
        language: langMatch?.[1] || 'html',
      });
    } else if (type === 'widget') {
      const category = detectWidgetCategory(bodyContent, title);
      artifacts.push({
        id: computeArtifactId('widget', title, bodyContent, artifacts.length),
        type: 'widget',
        title,
        rawContent: bodyContent,
        widgetCategory: category,
        language: 'html',
      });
    } else if (type === 'youtube') {
      const vidMatch = attrString.match(/(?:videoId|url|src)=["']([^"']+)["']/i);
      const videoId = extractYouTubeVideoId(vidMatch?.[1] || bodyContent);
      if (videoId) {
        artifacts.push({
          id: computeArtifactId('youtube', title, videoId, artifacts.length),
          type: 'youtube',
          title,
          rawContent: bodyContent || `https://www.youtube.com/watch?v=${videoId}`,
          youtubeVideoId: videoId,
          youtubeUrl: `https://www.youtube.com/watch?v=${videoId}`,
        });
      }
    }

    // Replace raw tag with a minimal clean placeholder in text
    workingText = workingText.replace(
      match[0],
      type === 'youtube'
        ? `\n> ▶️ **[YouTube वीडियो प्लेयर: ${title}]** नीचे एम्बेड किया गया है।\n`
        : `\n> ⚡ **[इंटरएक्टिव विजेट / कार्यक्षेत्र: ${title}]** नीचे संवादात्मक रूप से लोड किया गया है।\n`
    );
  }

  // 2. Check for explicit fenced code blocks: ```widget, ```slides, ```presentation, ```gmail, ```email, ```pdf, ```youtube
  // Note: If streaming has finished (!isStreaming), also recover unclosed ```widget blocks at EOF.
  // Use `(?:^|\n)```(?!\w)` as closing delimiter so an accidental nested ````html inside ````widget doesn't truncate the match to empty!
  const customFencedRegex = /```(widget[: ][^\r\n]+|widget|youtube[: ][^\r\n]+|youtube|quiz[: ][^\r\n]+|quiz|csv[: ][^\r\n]+|csv|slides|presentation|gmail|email|pdf)\r?\n([\s\S]*?)(?:\r?\n```(?=[ \t]*(?:\r?\n|$))|$)/gi;
  while ((match = customFencedRegex.exec(rawText)) !== null) {
    const isClosed = /```[ \t]*$/i.test(match[0]);
    if (!isClosed && isStreaming) {
      continue;
    }
    const rawHeader = match[1].trim();
    const rawTagFull = rawHeader.toLowerCase();
    const content = match[2]?.trim() || '';
    if (!isClosed && !rawTagFull.startsWith('widget')) {
      continue;
    }

    if (rawTagFull.startsWith('widget')) {
      // Strip any inner markdown code fences if model accidentally wrapped html inside
      let cleanContent = content;
      if (/^```(?:html|xml|svg)?/i.test(cleanContent)) {
        cleanContent = cleanContent.replace(/^```[^\r\n]*\r?\n?/i, '');
      }
      if (/```$/i.test(cleanContent)) {
        cleanContent = cleanContent.replace(/```$/i, '');
      }
      cleanContent = cleanContent.trim();

      // Skip stubs, ellipsis placeholders, or non-runnable fragments (e.g. "...", "…", "// TODO", "<p>...</p>")
      const textOnly = cleanContent.replace(/<[^>]+>/g, '').trim();
      if (
        !cleanContent ||
        cleanContent === '...' ||
        cleanContent === '…' ||
        textOnly === '...' ||
        textOnly === '…' ||
        (cleanContent.length < 80 && !/<(?:canvas|svg|script|input|button|form|table|div)/i.test(cleanContent))
      ) {
        continue;
      }

      const titleFromTag = rawHeader.includes(':')
        ? rawHeader.slice(rawHeader.indexOf(':') + 1).trim()
        : rawHeader.replace(/^widget\s*/i, '').trim();
      const category = detectWidgetCategory(cleanContent, titleFromTag);
      const title = titleFromTag || getFallbackWidgetTitle(category, cleanContent);

      artifacts.push({
        id: computeArtifactId('widget', title, cleanContent, artifacts.length),
        type: 'widget',
        title,
        rawContent: cleanContent,
        widgetCategory: category,
        language: 'html',
      });

      workingText = workingText.replace(
        match[0],
        `\n> ⚡ **[इंटरएक्टिव विजेट: ${title}]** नीचे लोड हो चुका है — आप इसे सीधे चला सकते हैं।\n`
      );
    } else if (rawTagFull.startsWith('youtube')) {
      let ytTitle = rawHeader.includes(':')
        ? rawHeader.slice(rawHeader.indexOf(':') + 1).trim()
        : rawHeader.replace(/^youtube\s*/i, '').trim();
      let ytSource = content;
      let ytSummary: string | undefined;
      if (content.startsWith('{')) {
        try {
          const parsed = JSON.parse(content);
          ytSource = parsed?.url || parsed?.videoId || parsed?.id || content;
          if (typeof parsed?.title === 'string' && parsed.title.trim()) ytTitle = parsed.title.trim();
          if (typeof parsed?.summary === 'string' && parsed.summary.trim()) ytSummary = parsed.summary.trim();
        } catch {
          // treat as plain text/URL
        }
      } else {
        const titleLine = content.match(/^title\s*:\s*(.+)$/im);
        if (titleLine?.[1] && !ytTitle) ytTitle = titleLine[1].trim();
      }
      const videoId = extractYouTubeVideoId(ytSource);
      if (videoId && !artifacts.some((a) => a.type === 'youtube' && a.youtubeVideoId === videoId)) {
        const finalTitle = ytTitle || 'YouTube वीडियो प्लेयर (YouTube Video)';
        artifacts.push({
          id: computeArtifactId('youtube', finalTitle, videoId, artifacts.length),
          type: 'youtube',
          title: finalTitle,
          rawContent: `https://www.youtube.com/watch?v=${videoId}`,
          youtubeVideoId: videoId,
          youtubeUrl: `https://www.youtube.com/watch?v=${videoId}`,
          summary: ytSummary,
        });
        workingText = workingText.replace(
          match[0],
          `\n> ▶️ **[YouTube वीडियो प्लेयर: ${finalTitle}]** नीचे एम्बेड किया गया है।\n`
        );
      }
    } else if (rawTagFull === 'slides' || rawTagFull === 'presentation') {
      const slides = parseSlidesFromText(content, 'गूगल स्लाइड प्रस्तुति (Google Slides Deck)');
      if (slides.length > 0) {
        artifacts.push({
          id: computeArtifactId('slides', 'गूगल स्लाइड प्रस्तुति (Google Slides Deck)', content, artifacts.length),
          type: 'slides',
          title: 'गूगल स्लाइड प्रस्तुति (Google Slides Deck)',
          rawContent: content,
          slides,
        });
        workingText = workingText.replace(match[0], `\n> 📊 **[Google Slides विजेट तैयार है — नीचे खोलें]**\n`);
      }
    } else if (rawTagFull === 'gmail' || rawTagFull === 'email') {
      const email = parseEmailDraft(content);
      artifacts.push({
        id: computeArtifactId('gmail', email.subject || 'Gmail ड्राफ्ट (Email Composer)', content, artifacts.length),
        type: 'gmail',
        title: email.subject || 'Gmail ड्राफ्ट (Email Composer)',
        rawContent: content,
        email,
      });
      workingText = workingText.replace(match[0], `\n> ✉️ **[Gmail कंपोज़र विजेट तैयार है]**\n`);
    } else if (rawTagFull.startsWith('quiz')) {
      const quizTitleFromTag = rawHeader.includes(':')
        ? rawHeader.slice(rawHeader.indexOf(':') + 1).trim()
        : rawHeader.replace(/^quiz\s*/i, '').trim();
      const parsedQuiz = parseQuizPayload(content, quizTitleFromTag);
      if (parsedQuiz) {
        artifacts.push({
          id: computeArtifactId('quiz', parsedQuiz.title, content, artifacts.length),
          type: 'quiz',
          title: parsedQuiz.title,
          rawContent: content,
          quiz: parsedQuiz,
        });
        workingText = workingText.replace(
          match[0],
          `\n> 🎯 **[इंटरएक्टिव स्टडी क्विज़: ${parsedQuiz.title}]** नीचे तैयार है — प्रश्न हल करें और तुरंत स्कोर जांचें!\n`
        );
      }
    } else if (rawTagFull.startsWith('csv')) {
      const csvTitleFromTag = rawHeader.includes(':')
        ? rawHeader.slice(rawHeader.indexOf(':') + 1).trim()
        : rawHeader.replace(/^csv\s*/i, '').trim();
      const parsedCsv = parseCsvArtifact(content);
      if (parsedCsv && parsedCsv.rows.length > 0) {
        const title = csvTitleFromTag || 'एक्सट्रैक्टेड डेटा तालिका (Extracted Table)';
        artifacts.push({
          id: computeArtifactId('csv', title, content, artifacts.length),
          type: 'csv',
          title,
          rawContent: content,
          csvHeaders: parsedCsv.headers,
          csvRows: parsedCsv.rows,
        });
        workingText = workingText.replace(
          match[0],
          `\n> 📊 **[डेटा तालिका: ${title}]** नीचे लोड हो चुकी है — 1-क्लिक में .csv डाउनलोड करें।\n`
        );
      }
    } else if (rawTagFull === 'pdf') {
      artifacts.push({
        id: computeArtifactId('pdf', 'पीडीएफ दस्तावेज़ (Printable Document)', content, artifacts.length),
        type: 'pdf',
        title: 'पीडीएफ दस्तावेज़ (Printable Document)',
        rawContent: content,
        pageCount: Math.max(1, Math.ceil(content.split('\n').length / 35)),
      });
      workingText = workingText.replace(match[0], `\n> 📄 **[PDF दस्तावेज़ विजेट तैयार है]**\n`);
    }
  }

  // 3. Heuristic: Slide Deck Detection (if model wrote "Slide 1:", "Slide 2:" or "## Slide 1" etc.)
  if (artifacts.length === 0) {
    const slideMatches = workingText.match(
      /(?:^|\n)(?:स्लाइड|Slide)\s+[0-9\u0966-\u096F]*[:\-–—\s]+([^\n]+)/gi
    ) || workingText.match(
      /(?:^|\n)(?:#{1,3}|\*{1,2})\s*(?:स्लाइड|Slide)\s+[0-9\u0966-\u096F]*[:\-–—\s]+([^\n]+)/gi
    );
    if (slideMatches && slideMatches.length >= 2) {
      const slides = parseSlidesFromText(workingText, 'गूगल स्लाइड प्रस्तुति (Google Slides Deck)');
      if (slides.length >= 2) {
        artifacts.push({
          id: computeArtifactId('slides', slides[0]?.title || 'गूगल स्लाइड प्रस्तुति (Google Slides Deck)', workingText, artifacts.length),
          type: 'slides',
          title: slides[0]?.title || 'गूगल स्लाइड प्रस्तुति (Google Slides Deck)',
          rawContent: workingText,
          slides,
        });

        // Strip the raw slide text so it doesn't double-render in chat
        const plainIdx = workingText.search(/(?:^|\n)(?:स्लाइड|Slide)\s+[0-9\u0966-\u096F]*[:\-–—\s]+/i);
        const mdIdx = workingText.search(/(?:^|\n)(?:#{1,3}|\*{1,2})\s*(?:स्लाइड|Slide)\s+[0-9\u0966-\u096F]*[:\-–—\s]+/i);
        const firstMatchIndex =
          plainIdx >= 0 && mdIdx >= 0 ? Math.min(plainIdx, mdIdx) : Math.max(plainIdx, mdIdx);
        if (firstMatchIndex > 0) {
          const preamble = workingText.slice(0, firstMatchIndex).trim();
          workingText = preamble
            ? `${preamble}\n\n> 📊 **[Google Slides प्रस्तुति तैयार है — नीचे खोलें या फुलस्क्रीन देखें]**`
            : `> 📊 **[Google Slides प्रस्तुति तैयार है — नीचे खोलें या फुलस्क्रीन देखें]**`;
        }
      }
    }
  }

  // 4. Heuristic: Gmail Draft Detection (if text contains "To: ...", "Subject: ...")
  if (artifacts.length === 0) {
    const hasTo = /(?:^|\n)(?:\*\*To:\*\*|To:)\s*([^\n]+)/i.test(workingText);
    const hasSubject = /(?:^|\n)(?:\*\*Subject:\*\*|Subject:|विषय:)\s*([^\n]+)/i.test(workingText);
    if (hasTo && hasSubject) {
      const email = parseEmailDraft(workingText);
      if (email.body.length > 20) {
        artifacts.push({
          id: computeArtifactId('gmail', email.subject || 'Gmail ईमेल ड्राफ्ट', workingText, artifacts.length),
          type: 'gmail',
          title: email.subject || 'Gmail ईमेल ड्राफ्ट',
          rawContent: workingText,
          email,
        });
      }
    }
  }

  // 5. Heuristic: Interactive HTML / Multi-block (HTML + CSS + JS) / Standalone SVG / React JSX App Widget
  const htmlBlockMatch = workingText.match(/```(?:html|svg|xml)\r?\n([\s\S]*?)(?:\r?\n```[ \t]*(?=\r?\n|$)|$)/i);
  const htmlIsClosed = htmlBlockMatch ? /\r?\n```[ \t]*$/.test(htmlBlockMatch[0]) : false;
  const hasSiblingAsset = /```(?:css|javascript|js)\r?\n[\s\S]*?\r?\n```[ \t]*(?=\r?\n|$)/i.test(workingText);
  if (htmlBlockMatch && (htmlIsClosed || !isStreaming) && (htmlBlockMatch[1].trim().length > 80 || (hasSiblingAsset && htmlBlockMatch[1].trim().length >= 12))) {
    let codeBody = htmlBlockMatch[1].trim();

    // Auto-merge sibling ```css and ```js/javascript blocks if the model emitted multi-block code
    let siblingCss = '';
    const siblingCssMatch = workingText.match(/```css\r?\n([\s\S]*?)\r?\n```[ \t]*(?=\r?\n|$)/i);
    if (siblingCssMatch && siblingCssMatch[1].trim() && !codeBody.includes(siblingCssMatch[1].trim().slice(0, 40))) {
      siblingCss = siblingCssMatch[1].trim();
    }

    let siblingJs = '';
    const siblingJsMatch = workingText.match(/```(?:javascript|js)\r?\n([\s\S]*?)\r?\n```[ \t]*(?=\r?\n|$)/i);
    if (siblingJsMatch && siblingJsMatch[1].trim() && !codeBody.includes(siblingJsMatch[1].trim().slice(0, 40))) {
      const candidateJs = siblingJsMatch[1].trim();
      if (!/\b(?:require\s*\(\s*['"]express['"]|app\.listen\s*\(|from\s+['"](?:express|node:))/.test(candidateJs)) {
        siblingJs = candidateJs;
      }
    }

    if (siblingCss) {
      const styleTag = `<style>\n${siblingCss}\n</style>`;
      codeBody = /<\/head>/i.test(codeBody)
        ? codeBody.replace(/<\/head>/i, `${styleTag}\n</head>`)
        : `${styleTag}\n${codeBody}`;
    }
    if (siblingJs) {
      const isModule = /\bimport\s+[\w{*\s,]+\s+from\s+['"]/.test(siblingJs);
      const scriptTag = `<script${isModule ? ' type="module"' : ''}>\n${siblingJs}\n</script>`;
      codeBody = /<\/body>/i.test(codeBody)
        ? codeBody.replace(/<\/body>/i, `${scriptTag}\n</body>`)
        : `${codeBody}\n${scriptTag}`;
    }

    const hasInteractive =
      /<script|<canvas|<input|<button|<form|chart\.js|three\.js|leaflet|plotly|p5\.js|new\s+Chart\b|onClick|addEventListener/i.test(codeBody) ||
      Boolean(siblingJs);
    const isDoc = /<!DOCTYPE html|<html|<svg|<div\s+(?:id|class)=/i.test(codeBody);
    if ((hasInteractive || isDoc) && !artifacts.some((a) => a.type === 'code' || a.type === 'slides' || a.type === 'widget')) {
      const category = detectWidgetCategory(codeBody);
      const title = getFallbackWidgetTitle(category, codeBody);
      artifacts.push({
        id: computeArtifactId('widget', title, codeBody, artifacts.length),
        type: 'widget',
        title,
        rawContent: codeBody,
        widgetCategory: category,
        language: 'html',
      });
      workingText = workingText.replace(
        htmlBlockMatch[0],
        `\n> ⚡ **[इंटरएक्टिव विजेट: ${title}]** नीचे लोड हो चुका है — आप इसे सीधे चला सकते हैं।\n`
      );
      if (siblingCssMatch) {
        workingText = workingText.replace(siblingCssMatch[0], '');
      }
      if (siblingJsMatch && siblingJs) {
        workingText = workingText.replace(siblingJsMatch[0], '');
      }
    }
  } else if (!artifacts.some((a) => a.type === 'code' || a.type === 'slides' || a.type === 'widget')) {
    // 6. Heuristic: Standalone React JSX / TSX App Block -> Convert to instant runnable HTML Widget
    const reactBlockMatch = workingText.match(/```(?:jsx|tsx|react)\r?\n([\s\S]*?)(?:\r?\n```[ \t]*(?=\r?\n|$)|$)/i);
    const reactIsClosed = reactBlockMatch ? /\r?\n```[ \t]*$/.test(reactBlockMatch[0]) : false;
    if (reactBlockMatch && (reactIsClosed || !isStreaming) && reactBlockMatch[1].trim().length > 140) {
      const reactCode = reactBlockMatch[1].trim();
      const looksLikeRunnableComponent =
        /(?:export\s+default\s+function|function\s+App\b|const\s+App\s*=)/i.test(reactCode) &&
        /(?:return\s*\(\s*<[A-Za-z>]|return\s*<[A-Za-z>]|=>\s*\(?\s*<[A-Za-z>])/.test(reactCode);
      if (looksLikeRunnableComponent) {
        const category = detectWidgetCategory(reactCode);
        const title = getFallbackWidgetTitle(category, reactCode);
        const runnableHtml = buildReactStandaloneHtml(reactCode, title);
        artifacts.push({
          id: computeArtifactId('widget', title, runnableHtml, artifacts.length),
          type: 'widget',
          title,
          rawContent: runnableHtml,
          widgetCategory: category,
          language: 'html',
        });
        workingText = workingText.replace(
          reactBlockMatch[0],
          `\n> ⚡ **[इंटरएक्टिव React विजेट: ${title}]** नीचे लोड हो चुका है — आप इसे सीधे चला सकते हैं।\n`
        );
      }
    }
  }

  // 7. Heuristic: YouTube URL cards inside normal chat text (skipping code/widget blocks already stripped into workingText)
  if (!isStreaming) {
    const textWithoutCode = workingText.replace(/```[\s\S]*?```/g, ' ');
    const ytRegex = /https?:\/\/(?:www\.|m\.|music\.)?(?:youtube\.com\/(?:shorts\/|live\/|embed\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})(?:[^\s"'<>)]*)?/gi;
    const ytWatchRegex = /https?:\/\/(?:www\.|m\.|music\.)?youtube\.com\/watch\?([^\s"'<>)]+)/gi;
    const addYtMatch = (rawLabel: string | undefined, videoId: string | undefined) => {
      if (!videoId || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return;
      if (artifacts.some((a) => a.type === 'youtube' && a.youtubeVideoId === videoId)) return;
      const label = (rawLabel || '').trim();
      const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
      artifacts.push({
        id: computeArtifactId('youtube', label || videoId, watchUrl, artifacts.length),
        type: 'youtube',
        title: label && !/^https?:\/\//i.test(label) ? label : 'YouTube वीडियो प्लेयर (YouTube Video)',
        rawContent: watchUrl,
        youtubeVideoId: videoId,
        youtubeUrl: watchUrl,
      });
    };
    const extractMdLabel = (idx: number): string | undefined => {
      if (idx < 2 || textWithoutCode.slice(idx - 2, idx) !== '](') return undefined;
      const openIdx = textWithoutCode.lastIndexOf('[', idx - 3);
      if (openIdx < 0 || idx - 2 - openIdx > 120) return undefined;
      return textWithoutCode.slice(openIdx + 1, idx - 2);
    };
    let ytMatch: RegExpExecArray | null;
    while ((ytMatch = ytRegex.exec(textWithoutCode)) !== null) {
      addYtMatch(extractMdLabel(ytMatch.index), ytMatch[1]);
    }
    let ytWatchMatch: RegExpExecArray | null;
    while ((ytWatchMatch = ytWatchRegex.exec(textWithoutCode)) !== null) {
      const vMatch = ytWatchMatch[1].match(/(?:^|&)v=([a-zA-Z0-9_-]{11})(?:&|$)/);
      if (vMatch?.[1]) addYtMatch(extractMdLabel(ytWatchMatch.index), vMatch[1]);
    }
  }

  return { artifacts, cleanedText: workingText.trim() };
}

/**
 * Detects the category of an interactive widget
 */
export function detectWidgetCategory(
  code: string,
  title?: string
): 'calculator' | 'chart' | 'simulation' | 'game' | 'map' | 'productivity' | 'general' {
  const combined = `${title || ''} ${code}`.toLowerCase();
  const hasExplicitThreeOrWebGL = /\b(?:three(?:\.min|\.module)?\.js|from\s+['"]three|webglrenderer|orbitcontrols|roomenvironment|unrealbloompass|4k\s*3d\s*studio)\b/i.test(
    combined
  );
  const hasPlayableGameSignals =
    /\b(?:game\s*over|high\s*score|restart\s*game|playable\s*game|arcade|puzzle|trivia|quiz|snake|chess|tictactoe)\b/i.test(combined) ||
    (/\bscore\b/i.test(combined) && /\b(?:lives|level|collision)\b/i.test(combined));

  // 1. Explicit 3D / WebGL scenes & 3D games
  if (hasExplicitThreeOrWebGL) {
    return hasPlayableGameSignals ? 'game' : 'simulation';
  }

  // 2. Charts, comparisons & mathematical function plotters (checked BEFORE generic requestAnimationFrame/physics words)
  if (
    /\b(?:chart\.js|new\s+chart|plotly|echarts|d3\.|bar\s*chart|bar\s*graph|line\s*chart|line\s*graph|pie\s*chart|radar\s*chart|scatter\s*plot|histogram|function\s*plotter|graphing\s*calculator|comparison\s*&\s*graph|चार्ट|ग्राफ)\b/i.test(
      combined
    )
  ) {
    return 'chart';
  }

  // 3. Maps
  if (/\b(?:leaflet|openstreetmap|l\.map|marker|tilelayer|latlng|route|coordinates|geomap)\b/i.test(combined)) {
    return 'map';
  }

  // 4. Calculators & Converters
  if (/\b(?:emi|sip|loan|bmi|calorie|macro|interest|tax|gst|compound|discount|calculator|converter|exchange\s*rate|currency|कैलकुलेटर|कन्वर्टर)\b/i.test(combined)) {
    return 'calculator';
  }

  // 5. 2D Physics / Canvas / P5 simulations
  if (/\b(?:p5\.js|physics|particle|solar\s*system|gravity|orbital|pendulum|simulation|simulator|requestanimationframe|सिमुलेशन|एनीमेशन)\b/i.test(combined)) {
    return 'simulation';
  }

  // 6. Games & Quizzes
  if (hasPlayableGameSignals || /\b(?:game|player|board|cards)\b/i.test(combined)) {
    return 'game';
  }

  // 7. Productivity utilities
  if (/\b(?:timer|stopwatch|pomodoro|kanban|todo|habit|tracker|notes|color\s*picker|formatter)\b/i.test(combined)) {
    return 'productivity';
  }
  return 'general';
}

function getFallbackWidgetTitle(
  category: 'calculator' | 'chart' | 'simulation' | 'game' | 'map' | 'productivity' | 'general',
  code: string
): string {
  const titleTagMatch = code.match(/<title>([^<]+)<\/title>/i);
  if (titleTagMatch && titleTagMatch[1].trim()) {
    return titleTagMatch[1].trim();
  }
  const h1Match = code.match(/<h1[^>]*>([^<]+)<\/h1>/i);
  if (h1Match && h1Match[1].trim()) {
    return h1Match[1].trim();
  }

  switch (category) {
    case 'calculator':
      return 'इंटरएक्टिव स्मार्ट कैलकुलेटर (Interactive Calculator)';
    case 'chart':
      return 'डायनामिक डेटा विज़ुअलाइज़ेशन (Dynamic Chart)';
    case 'simulation':
      return 'इंटरएक्टिव 3D सिमुलेशन (3D / Physics Simulation)';
    case 'game':
      return 'इंटरएक्टिव मिनी-गेम (Interactive Game / Quiz)';
    case 'map':
      return 'इंटरएक्टिव जियो मैप एक्सप्लोरर (Interactive Map)';
    case 'productivity':
      return 'प्रोडक्टिविटी यूटिलिटी ऐप (Productivity Tool)';
    default:
      return 'इंटरएक्टिव विजेट (Interactive Widget)';
  }
}

function parseSlidesFromText(text: string, defaultDeckTitle: string): InChatSlide[] {
  const slides: InChatSlide[] = [];

  // Split on Slide delimiters, horizontal rules, or Markdown headers
  const slideChunks = text
    .replace(/(?:^|\n)(?:---|\*\*\*|___)/g, '\n___SLIDE_SPLIT___')
    .replace(/(?:^|\n)(?:#{1,3}|\*{1,2})\s*(?:स्लाइड|Slide)\s+[0-9\u0966-\u096F]*[️⃣ ]*[:\-–—\s]+/gi, '\n___SLIDE_SPLIT___')
    .replace(/(?:^|\n)(?:स्लाइड|Slide)\s+[0-9\u0966-\u096F]*[️⃣ ]*[:\-–—\s]+/gi, '\n___SLIDE_SPLIT___')
    .split('___SLIDE_SPLIT___');

  let slideNumber = 1;
  for (const chunk of slideChunks) {
    const trimmed = chunk.trim();
    if (!trimmed || trimmed.length < 8) continue;

    // Filter lines
    const lines = trimmed.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) continue;

    let title = lines[0]
      .replace(/^[#*\s:–\-]+/, '')
      .replace(/[*#]+$/, '')
      .trim();

    if (!title || title.toLowerCase().startsWith('slide') || title.toLowerCase().startsWith('स्लाइड') || title.length < 3) {
      title = `${defaultDeckTitle} — स्लाइड ${slideNumber}`;
    }

    const bullets: string[] = [];
    let notes: string | undefined;

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      if (/^\[?(?:Notes?|स्पीकर नोट्स|प्रस्तोता नोट्स)[:\s]+/i.test(line)) {
        notes = line
          .replace(/^\[?(?:Notes?|स्पीकर नोट्स|प्रस्तोता नोट्स)[:\s]+/i, '')
          .replace(/\]$/, '')
          .trim();
        continue;
      }

      if (/^[-*•–]\s+/.test(line) || /^[0-9\u0966-\u096F]+[.)]\s+/.test(line)) {
        bullets.push(line.replace(/^[-*•–0-9\u0966-\u096F.)]\s*/, '').replace(/[*_]/g, '').trim());
      } else if (line.length > 5 && !line.startsWith('#')) {
        bullets.push(line.replace(/[*_]/g, '').trim());
      }
    }

    if (bullets.length === 0) {
      bullets.push(trimmed.slice(0, 140));
    }

    slides.push({
      title,
      bullets,
      notes,
    });

    slideNumber++;
  }

  return slides;
}

/**
 * Parses email components (to, subject, body, cc) from text
 */
function parseEmailDraft(text: string, defaultTo?: string, defaultSubject?: string): InChatGmailDraft {
  let to = defaultTo || '';
  let subject = defaultSubject || '';
  let cc = '';
  let body = '';

  const lines = text.split('\n');
  let bodyStartIndex = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const toMatch = line.match(/^(?:\*\*To:\*\*|To:)\s*(.+)$/i);
    if (toMatch && !to) {
      to = toMatch[1].replace(/[*_]/g, '').trim();
      bodyStartIndex = i + 1;
      continue;
    }

    const subjMatch = line.match(/^(?:\*\*Subject:\*\*|Subject:|विषय:)\s*(.+)$/i);
    if (subjMatch && !subject) {
      subject = subjMatch[1].replace(/[*_]/g, '').trim();
      bodyStartIndex = i + 1;
      continue;
    }

    const ccMatch = line.match(/^(?:\*\*Cc:\*\*|Cc:)\s*(.+)$/i);
    if (ccMatch && !cc) {
      cc = ccMatch[1].replace(/[*_]/g, '').trim();
      bodyStartIndex = i + 1;
      continue;
    }
  }

  body = lines
    .slice(bodyStartIndex)
    .join('\n')
    .replace(/^[:\s\-]+/, '')
    .trim();

  if (!to) to = 'contact@example.com';
  if (!subject) subject = 'तत्त्व AI ईमेल ड्राफ्ट';

  return { to, subject, body, cc };
}
