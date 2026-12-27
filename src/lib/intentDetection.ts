/**
 * Comprehensive Multi-Dialect Intent Detection (English, Hindi, Hinglish, Scene & AI Art Prompts)
 * Cleanly separates Image Generation, 3D Animation, 2D Graphs/Charts, Pure Math/Calculators, App Building, and Live Search.
 */

export function is3DGraphOrSurfaceIntent(prompt: string): boolean {
  if (!prompt || typeof prompt !== 'string') return false;
  const clean = prompt.trim();
  const lower = clean.toLowerCase();
  const explicit3DPlot =
    /\b(?:3d\s*(?:graph|plot|chart|surface|scatter|function|mesh|bar)|surface\s*plot|parametric\s*surface|z\s*=\s*f\s*\(\s*x\s*,\s*y\s*\)|z\s*=\s*[^,\n]*x[^,\n]*y)\b/i;
  const hindi3DPlot = /(?:3\s*डी|थ्री\s*डी)\s*(?:ग्राफ|चार्ट|प्लॉट|सतह)/i;
  return explicit3DPlot.test(lower) || hindi3DPlot.test(clean);
}

export function isGraphOrChartIntent(prompt: string): boolean {
  if (!prompt || typeof prompt !== 'string') return false;
  const clean = prompt.trim();
  const lower = clean.toLowerCase();

  // If user explicitly wants a 3D surface plot or Three.js scene, keep it in ANIMATION_3D
  if (is3DGraphOrSurfaceIntent(clean)) return false;
  if (/\b(?:3d|three\.?js|webgl)\b|3\s*डी|थ्री\s*डी/i.test(clean)) return false;

  // Exclude static image/poster requests unless explicitly asking for a chart/graph
  const chartNoun =
    /\b(?:bar\s*chart|bar\s*graph|line\s*chart|line\s*graph|pie\s*chart|donut\s*chart|doughnut\s*chart|radar\s*chart|scatter\s*plot|area\s*chart|histogram|chart\.js|chart|graph|plot|graphing|function\s*plot|parabola|hyperbola|ellipse|sine\s*wave\s*graph|cosine\s*graph)\b/i;
  const hindiChartNoun = /(?:चार्ट|ग्राफ|आलेख|रेखाचित्र|पाई\s*चार्ट|बार\s*ग्राफ|हिस्टोग्राम)/i;
  const mathFunctionPlot =
    /\b(?:plot|draw|sketch|graph|visualize)\b[\s\S]{0,40}(?:y\s*=|f\s*\(\s*x\s*\)|sin\s*\(|cos\s*\(|tan\s*\(|log\s*\(|x\s*\^\s*\d|x²|x³)/i;

  if (chartNoun.test(lower) || hindiChartNoun.test(clean) || mathFunctionPlot.test(lower)) {
    // Do not hijack full multi-screen dashboard app builds
    if (
      /\b(?:full[\s-]?stack|dashboard\s*(?:app|website|project)|admin\s*panel|saas)\b/i.test(lower) &&
      !/\b(?:chart|graph|plot)\b/i.test(lower)
    ) {
      return false;
    }
    return true;
  }
  return false;
}

export function isAnimation3DIntent(prompt: string): boolean {
  if (!prompt || typeof prompt !== 'string') return false;
  const clean = prompt.trim();
  const lower = clean.toLowerCase();

  // Explicit 3D math surface plots belong in 3D Studio
  if (is3DGraphOrSurfaceIntent(clean)) {
    return true;
  }

  // 2D charts, graphs & math function plots must NEVER be hijacked into 3D scenes
  if (isGraphOrChartIntent(clean)) {
    return false;
  }

  // Explicit playable 3D / arcade / runner game intents (English + Hindi + Transliterated Hinglish)
  const gameBuildMarker =
    /\b(?:3d\s*game|runner\s*game|arcade\s*game|temple\s*run|generate (?:a |an |me )?game|game generator|create (?:a |me )?game|build (?:a |me )?game|make (?:a |me )?game|playable game|game banao|game generate)\b/i;
  const hindiGameBuildMarker =
    /(?:गेम\s*(?:जनरेट|जेनरेट|बनाओ|बना\s*दो|बना\s*दे|बनाएं|बनाइए|चाहिए)|(?:जनरेटर|जेनरेटर)\s*गेम|टेंपल\s*रन|दौड़ने\s*वाला\s*गेम|3\s*डी\s*गेम)/i;

  const explicit3DMarker =
    /\b(?:3d|three\.?js|webgl|animation|animate|animated|solar\s*system|planetary\s*orbit|orbital\s*mechanics|simulation|simulate|physics\s*sim|3d\s*scene|3d\s*model|pendulum|raymarch|shader|procedural\s*3d)\b/i;
  const hindi3DMarker =
    /(?:3\s*डी|थ्री\s*डी|एनिमेशन|एनीमेशन|सिमुलेशन|सौर\s*मंडल|ग्रहों\s*की\s*गति|घूमता\s*हुआ)/i;

  if (gameBuildMarker.test(lower) || hindiGameBuildMarker.test(clean)) {
    const staticGameArtOnly =
      /\b(?:image|photo|picture|wallpaper|poster|logo|concept\s*art)\b/i.test(lower) &&
      !/(?:generate (?:a |me )?game|create (?:a )?game|build (?:a )?game|playable|गेम\s*(?:जनरेट|जेनरेट|बनाओ)|(?:जनरेटर|जेनरेटर)\s*गेम)/i.test(clean);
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
  // Never hijack chart/graph plotting requests into full-stack app build
  if (isGraphOrChartIntent(clean)) {
    return false;
  }
  // If user clearly asked for a game rather than an app/website, let ANIMATION_3D / interactive game handle it
  if (/(?:गेम\s*(?:जनरेट|जेनरेट|बनाओ)|(?:जनरेटर|जेनरेटर)\s*गेम|\bgame\s+(?:generator|banao|generate)\b)/i.test(clean)) {
    return false;
  }

  const appMarkers =
    /\b(?:app generator|website generator|web app generator|dashboard generator|app stack|website stack|web app stack|dashboard stack|app banao|website banao|web app banao|dashboard banao|app bana do|website bana do|generator app|app for me|full[\s-]?stack|react project|express server|landing page app|dev lab)\b/i;
  const appVerbRe = /\b(?:build|create|generate|make|develop)\s/i;
  const appNounRe = /\b(?:app|application|website|web app|webapp|dashboard|saas|portal|android apk|mobile app|clone|platform|software)\b/i;
  const matchesAppVerbWithModifier =
    appVerbRe.test(lower) && appNounRe.test(lower) && lower.split(/\s+/).length <= 16;
  const hindiAppMarkers =
    /(?:फुल[\s-]?स्टैक|वेब\s*ऐप|वेब\s*एप|मोबाइल\s*(?:ऐप|एप)|एंड्रॉइड\s*(?:ऐप|एप|एपीके)|(?:ऐप|एप)\s*(?:बनाओ|बना\s*दो|बना\s*दे|बनाएं|जनरेट|जेनरेट|स्टैक)|(?:जनरेटर|जेनरेटर)\s*(?:ऐप|एप)|वेबसाइट\s*(?:बनाओ|बना\s*दो|जनरेट|जेनरेट)|डैशबोर्ड\s*(?:बनाओ|बना\s*दो)|ऐप\s+स्टैक)/i;
  return appMarkers.test(lower) || matchesAppVerbWithModifier || hindiAppMarkers.test(clean);
}

export function isInteractiveCalculatorToolIntent(prompt: string): boolean {
  if (!prompt || typeof prompt !== 'string') return false;
  const clean = prompt.trim();
  const lower = clean.toLowerCase();
  if (isGraphOrChartIntent(clean) || is3DGraphOrSurfaceIntent(clean)) return false;

  const toolKeywords =
    /\b(?:emi|sip|bmi|gst|cagr|amortization)(?: calculator| tool| widget| app)?\b|\b(?:scientific|loan|mortgage|tax|discount|percentage|age|calorie|currency|unit) (?:calculator|converter)\b|\b(?:create|build|make|give|open|show) (?:me )?(?:a |an )?(?:calculator|converter)\b|\bcalculator\b|\bconverter\b/i;
  const hindiToolKeywords =
    /(?:कैलकुलेटर|कन्वर्टर|कनवर्टर)(?: बनाओ| बना दो| दो| चाहिए| विजेट)?/i;

  // Exclude direct arithmetic like "calculate 15% of 2400" unless "calculator" noun is present
  if (/\b(?:calculator|converter)\b|कैलकुलेटर|कन्वर्टर|कनवर्टर/i.test(clean)) return true;
  return toolKeywords.test(lower) && !/^(?:calculate|compute|find|what\s+is)\s+\d/i.test(lower) || hindiToolKeywords.test(clean);
}

export function isCalculationIntent(prompt: string): boolean {
  if (!prompt || typeof prompt !== 'string') return false;
  const clean = prompt.trim();
  const lower = clean.toLowerCase();

  // Do not treat plotting/graphing requests as plain calculations
  if (isGraphOrChartIntent(clean) || is3DGraphOrSurfaceIntent(clean)) return false;

  const mathExpr = /^\s*(?:what is )?[\d(][\d\s+\-*/().%^]+[\d)]\s*=?\s*\??\s*$/i;
  if (mathExpr.test(clean)) return true;

  const calcKeywords =
    /\b(?:calculate|compute|calculator|converter|emi|sip|bmi|gst|cagr|compound interest|simple interest|amortization|percentage|percent of|kitna hoga|hisab|square root|sqrt|factorial|derivative|integral|differentiate|integrate|standard deviation|variance|solve for|solve equation|solve this|solve|simplify|factorize|evaluate)\b/i;
  const unitConvertDecRe = /\bconvert \d+\.\d+ (?:usd|inr|eur|gbp|km|m|cm|kg|g|miles|lbs|c|f)\b/i;
  const unitConvertRe = /\bconvert \d+ (?:usd|inr|eur|gbp|km|m|cm|kg|g|miles|lbs|c|f)\b/i;
  const unitConvertCompactRe = /\bconvert \d+(?:usd|inr|eur|gbp|km|m|cm|kg|g|miles|lbs|c|f)\b/i;
  const hindiCalcKeywords =
    /(?:कैलकुलेटर|कन्वर्टर|गणना|हिसाब\s*(?:लगाओ|करो|बताओ|दो)|कितने\s*प्रतिशत|कितना\s*(?:ब्याज|प्रतिशत|होगा)|ब्याज\s*निकालो|समीकरण\s*हल|अवकलन|समाकलन|गुणा|भाग|जोड़|घटाना)/i;
  return calcKeywords.test(lower) || unitConvertDecRe.test(lower) || unitConvertRe.test(lower) || unitConvertCompactRe.test(lower) || hindiCalcKeywords.test(clean);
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

  // Never hijack interactive 3D animations / simulations / games, 2D charts/graphs, or app builds into static Image Studio
  if (isAnimation3DIntent(clean) || isGraphOrChartIntent(clean) || isAppBuildIntent(clean)) {
    return false;
  }

  // Exclude obvious code, document, email, planning, app-building, game-building, and text-generation prompts from hijacking into Image Studio
  const nonVisualTaskExclusion =
    /\b(?:app|application|website|webpage|webapp|game|temple\s*run|code|program|script|function|component|react|next\.?js|typescript|javascript|python|java|c\+\+|html|css|sql|query|database|schema|api|endpoint|server|algorithm|regex|unit test|test case|plan|roadmap|schedule|itinerary|strategy|report|summary|essay|article|blog|poem|story|novel|letter|email|resume|cv|cover letter|table|checklist|notes|outline|explanation|tutorial|guide|slides|deck|formula|equation|uploader|parser|bot|animation|simulation|three\.?js|webgl|chart|graph|plot|histogram)\b|(?:गेम|टेंपल|एप|ऐप|वेबसाइट|सॉफ्टवेयर|चार्ट|ग्राफ)/i;

  // 1. English intent triggers (Explicit visual verbs + image noun)
  const englishImageWord =
    /\b(?:image|images|picture|pictures|photo|photos|photograph|illustration|drawing|artwork|art|painting|sketch|wallpaper|portrait|avatar|logo|poster|posters|banner|banners|flyer|flyers|card|cards|icon|thumbnail|scene)\b/i;
  const englishActionWord =
    /\b(?:generate|create|draw|paint|sketch|make|render|illustrate|design|show|produce)\b/i;

  if (englishActionWord.test(lower) && englishImageWord.test(lower) && !nonVisualTaskExclusion.test(lower)) {
    return true;
  }
  const normalizedStarter = lower.replace(/^please /, '').replace(/^(?:draw|paint|sketch) me /, (m) => m.replace(' me', '')).replace(/^(?:draw|paint|sketch) an? /, (m) => m.split(' ')[0] + ' ');
  if (/^(?:draw|paint|sketch) \w+/i.test(normalizedStarter) && !nonVisualTaskExclusion.test(lower)) {
    return true;
  }
  if (/^(?:image|picture|photo|drawing|illustration|sketch|wallpaper|portrait|logo|poster|banner|card) of\b/i.test(lower.replace(/^an? /, '')) && !nonVisualTaskExclusion.test(lower)) {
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

  if (hindiImageWord.test(clean) && (hindiActionWord.test(clean) || /दीवाली|दिवाली|होली|त्योहार|पोस्टर|बैनर/.test(clean)) && !/(?:एनिमेशन|एनीमेशन|सिमुलेशन|गेम|ऐप|एप|चार्ट|ग्राफ)/.test(clean)) return true;
  if (/(?:की\s*फोटो|का\s*चित्र|की\s*तस्वीर|की\s*इमेज|का\s*स्केच|की\s*पेंटिंग|का\s*दृश्य|का\s*पोस्टर|का\s*बैनर)/i.test(clean)) return true;
  if (/^(?:एक )?(?:चित्र|फोटो|तस्वीर|इमेज|पेंटिंग|पोस्टर|बैनर) /i.test(clean)) return true;
  if (/(?:चित्र|फोटो|तस्वीर|पोस्टर|बैनर)\s*$/i.test(clean)) return true;

  // 4. Hinglish (Roman Hindi) intent triggers
  const hinglishImageWord = /\b(?:photo|pic|picture|image|drawing|painting|sketch|tasveer|chitra|wallpaper|scene|poster|posters|banner|banners|flyer|flyers|card|cards)\b/i;
  const hinglishActionWord = /\b(?:banao|bana do|bana de|dikhao|bhejo|create karo|generate karo|chahiye|lao)\b/i;

  if (hinglishImageWord.test(lower) && (hinglishActionWord.test(lower) || /diwali|holi|festival|poster|banner/.test(lower)) && !nonVisualTaskExclusion.test(lower)) return true;
  if (/\b(?:ki photo|ka photo|ki pic|ka pic|ki image|ka image|ki drawing|ka chitra|ki tasveer|ka poster|ka banner)\b/i.test(lower)) return true;
  if (/^(?:ek )?(?:photo|pic|image|drawing|sketch|poster|banner)\b/i.test(lower) && !nonVisualTaskExclusion.test(lower)) return true;

  return false;
}
