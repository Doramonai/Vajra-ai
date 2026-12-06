/**
 * Comprehensive Multi-Dialect Intent Detection (English, Hindi, Hinglish, Scene & AI Art Prompts)
 * Cleanly separates Image Generation, 3D Animation, App Building, Calculations, and Live Web/Market Search.
 */

export function isAnimation3DIntent(prompt: string): boolean {
  if (!prompt || typeof prompt !== 'string') return false;
  const clean = prompt.trim();
  const lower = clean.toLowerCase();

  // Explicit playable 3D / arcade / runner game intents (English + Hindi + Transliterated Hinglish)
  const gameBuildMarker =
    /\b(?:3d\s*game|runner\s*game|arcade\s*game|temple\s*run|generate\s+(?:a\s+|an\s+|me\s+)?game|game\s+generator|create\s+(?:a\s+|me\s+)?game|build\s+(?:a\s+|me\s+)?game|make\s+(?:a\s+|me\s+)?game|playable\s+game|game\s+banao|game\s+generate)\b/i;
  const hindiGameBuildMarker =
    /(?:गेम\s*(?:जनरेट|जेनरेट|बनाओ|बना\s*दो|बना\s*दे|बनाएं|बनाइए|चाहिए)|(?:जनरेटर|जेनरेटर)\s*गेम|टेंपल\s*रन|दौड़ने\s*वाला\s*गेम|3\s*डी\s*गेम)/i;

  const explicit3DMarker =
    /\b(?:3d|three\.?js|webgl|animation|animate|animated|solar\s*system|planetary\s*orbit|simulation|simulate|physics\s*sim|3d\s*scene|3d\s*model|orbital\s*mechanics|pendulum|raymarch|shader|procedural\s*3d)\b/i;
  const hindi3DMarker =
    /(?:3\s*डी|थ्री\s*डी|एनिमेशन|एनीमेशन|सिमुलेशन|सौर\s*मंडल|ग्रहों\s*की\s*गति|घूमता\s*हुआ)/i;

  if (gameBuildMarker.test(lower) || hindiGameBuildMarker.test(clean)) {
    const staticGameArtOnly =
      /\b(?:image|photo|picture|wallpaper|poster|logo|concept\s*art)\b/i.test(lower) &&
      !/(?:generate\s+(?:a\s+|me\s+)?game|create\s+(?:a\s+)?game|build\s+(?:a\s+)?game|playable|गेम\s*(?:जनरेट|जेनरेट|बनाओ)|(?:जनरेटर|जेनरेटर)\s*गेम)/i.test(clean);
    return !staticGameArtOnly;
  }

  if (explicit3DMarker.test(lower) || hindi3DMarker.test(clean)) {
    // Avoid mistaking static picture/photo requests that happen to mention "3d render style wallpaper" with "photo/image/picture"
    const staticPictureOnly =
      /\b(?:image|photo|picture|wallpaper|portrait|poster|logo)\b/i.test(lower) &&
      !/\b(?:animation|animate|interactive|simulation|three\.?js|webgl|orbit|game|scene\s+viewer)\b/i.test(lower) &&
      !/(?:एनिमेशन|एनीमेशन|सिमुलेशन)/.test(clean);
    return !staticPictureOnly;
  }
  return false;
}

export function isAppBuildIntent(prompt: string): boolean {
  if (!prompt || typeof prompt !== 'string') return false;
  const clean = prompt.trim();
  const lower = clean.toLowerCase();

  // Never hijack pure image/photo/wallpaper generator requests into App Build
  if (/\b(?:image|photo|picture|pic|logo|wallpaper|avatar|art)\s*generator\b/i.test(lower)) {
    return false;
  }
  // If user clearly asked for a game rather than an app/website, let ANIMATION_3D / interactive game handle it
  if (/(?:गेम\s*(?:जनरेट|जेनरेट|बनाओ)|(?:जनरेटर|जेनरेटर)\s*गेम|\bgame\s+(?:generator|banao|generate)\b)/i.test(clean)) {
    return false;
  }

  const appMarkers =
    /\b(?:(?:build|create|generate|make|develop)\s+(?:an?\s+|me\s+)?(?:full[\s-]?stack\s+)?(?:app|application|website|web\s*app|webapp|dashboard|saas|portal|android\s*apk|mobile\s*app|tool|clone|platform|software)|(?:app|website|web\s*app|dashboard)\s+(?:generator|stack|banao|bana\s*do|generate)|generator\s+app|app\s+for\s+me|full[\s-]?stack|react\s+project|express\s+server|landing\s*page\s+app|dev\s*lab)\b/i;
  const hindiAppMarkers =
    /(?:फुल[\s-]?स्टैक|वेब\s*ऐप|वेब\s*एप|मोबाइल\s*(?:ऐप|एप)|एंड्रॉइड\s*(?:ऐप|एप|एपीके)|(?:ऐप|एप)\s*(?:बनाओ|बना\s*दो|बना\s*दे|बनाएं|जनरेट|जेनरेट|स्टैक)|(?:जनरेटर|जेनरेटर)\s*(?:ऐप|एप)|वेबसाइट\s*(?:बनाओ|बना\s*दो|जनरेट|जेनरेट)|डैशबोर्ड\s*(?:बनाओ|बना\s*दो)|ऐप\s+स्टैक)/i;
  return appMarkers.test(lower) || hindiAppMarkers.test(clean);
}

export function isCalculationIntent(prompt: string): boolean {
  if (!prompt || typeof prompt !== 'string') return false;
  const clean = prompt.trim();
  const lower = clean.toLowerCase();
  const mathExpr = /^\s*[\d(][\d\s+\-*/().%^]+[\d)]\s*=?\s*\??\s*$/;
  if (mathExpr.test(clean)) return true;

  const calcKeywords =
    /\b(?:calculate|calculator|emi|sip|bmi|gst|cagr|compound\s*interest|simple\s*interest|amortization|percentage|percent\s+of|kitna\s+hoga|hisab|square\s+root|factorial|derivative|integral|solve\s+(?:for|equation)|evaluate|convert\s+\d+(?:\.\d+)?\s*(?:usd|inr|eur|gbp|km|kg|miles|lbs|c|f))\b/i;
  const hindiCalcKeywords =
    /(?:कैलकुलेटर|गणना|हिसाब\s*(?:लगाओ|करो|बताओ|दो)|कितने\s*प्रतिशत|कितना\s*(?:ब्याज|प्रतिशत|होगा)|ब्याज\s*निकालो|समीकरण\s*हल|गुणा|भाग|जोड़|घटाना)/i;
  return calcKeywords.test(lower) || hindiCalcKeywords.test(clean);
}

export function isLiveDataSearchIntent(prompt: string): boolean {
  if (!prompt || typeof prompt !== 'string') return false;
  const clean = prompt.trim();
  const lower = clean.toLowerCase();
  const liveMarkers =
    /\b(?:today|latest|live|current|recent|right\s*now|breaking|news|score|match|gold\s*(?:price|rate)|silver\s*(?:price|rate)|sona|chandi|bhav|bitcoin|btc|ethereum|eth|crypto|nifty|sensex|stock\s*price|share\s*price|weather|mausam|forecast|temperature|exchange\s*rate|dollar\s*(?:rate|kitne|to|in|price)|kitne\s*rupaye|usd\s+(?:to|in)\s+inr|eur\s+(?:to|in)\s+inr|gbp\s+(?:to|in)\s+inr|who\s+is\s+the\s+current|election\s+results?|2026|2027)\b/i;
  const hindiLiveMarkers =
    /(?:आज\s*का|ताज़ा|ताजा|अभी\s*का|लाइव|मौसम|सोने\s*का\s*(?:भाव|रेट|दाम)|चांदी\s*का\s*(?:भाव|रेट)|बिटकॉइन|सेंसेक्स|निफ्टी|समाचार|खबर|भाव\s*क्या\s*है|रेट\s*क्या\s*है|डॉलर\s*(?:रेट|भाव|कितने\s*रुपये))/i;
  return liveMarkers.test(lower) || hindiLiveMarkers.test(clean);
}

export function isImageGenerationIntent(prompt: string): boolean {
  if (!prompt || typeof prompt !== 'string') return false;
  const raw = prompt.trim();
  const clean = raw.replace(/^["'“](.*)["'”]$/, '$1').trim();
  const lower = clean.toLowerCase();

  // Never hijack interactive 3D animations / simulations / games or app builds into static Image Studio
  if (isAnimation3DIntent(clean) || isAppBuildIntent(clean)) {
    return false;
  }

  // Exclude obvious code, document, email, planning, app-building, game-building, and text-generation prompts from hijacking into Image Studio
  const nonVisualTaskExclusion =
    /\b(?:app|application|website|webpage|webapp|game|temple\s*run|code|program|script|function|component|react|next\.?js|typescript|javascript|python|java|c\+\+|html|css|sql|query|database|schema|api|endpoint|server|algorithm|regex|unit test|test case|plan|roadmap|schedule|itinerary|strategy|report|summary|essay|article|blog|poem|story|novel|letter|email|resume|cv|cover letter|table|checklist|notes|outline|explanation|tutorial|guide|slides|deck|formula|equation|uploader|parser|bot|animation|simulation|three\.?js|webgl)\b|(?:गेम|टेंपल|एप|ऐप|वेबसाइट|सॉफ्टवेयर)/i;

  // 1. English intent triggers (Explicit visual verbs + image noun)
  const englishImageWord =
    /\b(?:image|images|picture|pictures|photo|photos|photograph|illustration|drawing|artwork|art|painting|sketch|wallpaper|portrait|avatar|logo|poster|posters|banner|banners|flyer|flyers|card|cards|icon|thumbnail|scene)\b/i;
  const englishActionWord =
    /\b(?:generate|create|draw|paint|sketch|make|render|illustrate|design|show|produce)\b/i;

  if (englishActionWord.test(lower) && englishImageWord.test(lower) && !nonVisualTaskExclusion.test(lower)) {
    return true;
  }
  if (/^(?:please\s+)?(?:draw|paint|sketch)\s+(?:me\s+)?(?:an?\s+)?\w+/i.test(lower) && !nonVisualTaskExclusion.test(lower)) {
    return true;
  }
  if (/^(?:an?\s+)?(?:image|picture|photo|drawing|illustration|sketch|wallpaper|portrait|logo|poster|banner|card)\s+of\b/i.test(lower) && !nonVisualTaskExclusion.test(lower)) {
    return true;
  }
  if (/\b(?:image|picture|photo|poster|banner)\s+(?:of|generator)\b/i.test(lower) && !nonVisualTaskExclusion.test(lower)) {
    return true;
  }
  if (/(?:image|picture|photo|drawing|wallpaper|poster|banner|card)$/i.test(lower) && !nonVisualTaskExclusion.test(lower)) {
    return true;
  }

  // 2. Visual Prompt & Scene Descriptors (AI Art / Midjourney / Imagen Prompt Syntax)
  const visualStyleMarkers =
    /\b(?:cinematic|photorealistic|hyperrealistic|ultra-realistic|majestic|moonlit|sunlit|neon|cyberpunk|steampunk|8k|4k resolution|octane render|unreal engine|digital art|matte painting|concept art|detailed portrait|macro lens|bokeh|volumetric lighting|ray tracing|dslr|vivid colors|intricate details|studio lighting|masterpiece)\b/i;
  const visualSubjectMarkers =
    /\b(?:tiger|lion|cat|dog|elephant|horse|bird|eagle|dragon|robot|car|supercar|bike|city|landscape|mountain|sunset|sunrise|forest|ocean|temple|palace|castle|galaxy|space|astronaut|warrior|goddess|flower|tree|scenery|portrait|diwali|holi|festival|diwali\s*poster|diwali\s*banner)\b/i;

  if (/^an?\s+(?:majestic|beautiful|futuristic|cute|hyperrealistic|cinematic|detailed|scenic|stunning|epic|vintage|mystical|golden|dark|magical|cyberpunk|glowing|fierce|royal)\b/i.test(lower)) {
    if (!nonVisualTaskExclusion.test(lower) && (visualStyleMarkers.test(lower) || visualSubjectMarkers.test(lower) || englishImageWord.test(lower))) {
      return true;
    }
  }

  if ((raw.startsWith('"') || raw.startsWith('“') || raw.startsWith("'")) && raw.length > 15 && !nonVisualTaskExclusion.test(lower)) {
    if (visualStyleMarkers.test(lower) || visualSubjectMarkers.test(lower)) {
      return true;
    }
  }

  if (visualStyleMarkers.test(lower) && visualSubjectMarkers.test(lower)) {
    if (!/\b(?:code|function|class|program|explain|definition|history|how to|why|what is|when did|solve|calculate)\b/i.test(lower) && !nonVisualTaskExclusion.test(lower)) {
      return true;
    }
  }

  // 3. Hindi Devanagari intent triggers
  const hindiImageWord = /(?:चित्र|फोटो|तस्वीर|इमेज|पेंटिंग|ड्राइंग|स्केच|आर्ट|दृश्य|पोस्टर|बैनर|कार्ड|विज्ञापन)/;
  const hindiActionWord = /(?:बनाओ|बनाइए|बनाएं|बना\s*दो|बना\s*दे|जनरेट|जेनरेट|दिखाओ|दिखाइए|क्रिएट|भेजो|लाओ|तैयार\s*करो|कीजिए)/;

  if (hindiImageWord.test(clean) && (hindiActionWord.test(clean) || /दीवाली|दिवाली|होली|त्योहार|पोस्टर|बैनर/.test(clean)) && !/(?:एनिमेशन|एनीमेशन|सिमुलेशन|गेम|ऐप|एप)/.test(clean)) return true;
  if (/(?:की\s*फोटो|का\s*चित्र|की\s*तस्वीर|की\s*इमेज|का\s*स्केच|की\s*पेंटिंग|का\s*दृश्य|का\s*पोस्टर|का\s*बैनर)/i.test(clean)) return true;
  if (/^(?:एक\s*)?(?:चित्र|फोटो|तस्वीर|इमेज|पेंटिंग|पोस्टर|बैनर)\s+/i.test(clean)) return true;
  if (/(?:चित्र|फोटो|तस्वीर|पोस्टर|बैनर)\s*$/i.test(clean)) return true;

  // 4. Hinglish (Roman Hindi) intent triggers
  const hinglishImageWord = /\b(?:photo|pic|picture|image|drawing|painting|sketch|tasveer|chitra|wallpaper|scene|poster|posters|banner|banners|flyer|flyers|card|cards)\b/i;
  const hinglishActionWord = /\b(?:banao|bana\s*do|bana\s*de|dikhao|bhejo|create\s*karo|generate\s*karo|chahiye|lao)\b/i;

  if (hinglishImageWord.test(lower) && (hinglishActionWord.test(lower) || /diwali|holi|festival|poster|banner/.test(lower)) && !nonVisualTaskExclusion.test(lower)) return true;
  if (/\b(?:ki\s*photo|ka\s*photo|ki\s*pic|ka\s*pic|ki\s*image|ka\s*image|ki\s*drawing|ka\s*chitra|ki\s*tasveer|ka\s*poster|ka\s*banner)\b/i.test(lower)) return true;
  if (/^(?:ek\s+)?(?:photo|pic|image|drawing|sketch|poster|banner)\b/i.test(lower) && !nonVisualTaskExclusion.test(lower)) return true;

  return false;
}
