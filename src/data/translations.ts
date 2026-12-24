import { AgentMode } from '../types';

export const UI_STRINGS = {
  hi: {
    appTitle: 'तत्व AI',
    appSubtitle: 'अल्ट्रा-पावरफुल स्वायत्त मल्टी-मॉडल एजेंट ओएस',
    badgeStatus: 'कोर ऑनलाइन',
    badgeEngine: 'ट्राइ-ब्रेन सिंथेसिस इंजन (Gemini + ChatGPT + Claude)',
    searchGrounding: 'नेटिव टैविली सर्च ग्राउंडिंग',
    thinkingLevel: 'डीप थिंकिंग मोड',
    inputPlaceholder: 'कोई भी जटिल समस्या, अनुसंधान, कोड या सवाल पूछें...',
    sendBtn: 'एजेंट निष्पादित करें',
    executing: 'एजेंट विश्लेषण कर रहा है...',
    clearChat: 'इतिहास साफ़ करें',
    exportChat: 'डाउनलोड रिपोर्ट',
    modes: {
      autonomous: {
        name: 'स्वायत्त सुपर-एजेंट',
        desc: 'बहु-चरणीय योजना, वेब ग्राउंडिंग, आत्म-सुधार और निष्कर्ष',
        tag: 'फ्लैगशिप',
      },
      council: {
        name: 'त्रिमूर्ति मॉडल संगोष्ठी',
        desc: 'Gemini, ChatGPT और Claude के बीच लाइव क्रॉस-क्रिटीक व महा-सिंथेसिस',
        tag: 'बहु-मॉडल',
      },
      research: {
        name: 'गहन वेब अनुसंधान',
        desc: 'लाइव स्रोतों और संदर्भ उद्धरणों के साथ तथ्य-सत्यापित शोध दस्तावेज',
        tag: 'शोध',
      },
      code: {
        name: 'सिस्टम्स आर्किटेक्ट व सैंडबॉक्स',
        desc: 'उत्पादन-तैयार कोड, Big-O जटिलता विश्लेषण और निष्पादन सैंडबॉक्स',
        tag: 'कोडिंग',
      },
      prompt_optimizer: {
        name: 'प्रॉम्प्ट सुपरचार्जर',
        desc: 'किसी भी साधारण प्रॉम्प्ट को 10x अधिक शक्तिशाली व सटीक बनाना',
        tag: 'मेटा',
      },
    },
    traceTitle: 'संज्ञानात्मक तर्क प्रक्रिया (Cognitive Trace)',
    sourcesTitle: 'सत्यापित वेब स्रोत व उद्धरण',
    executionTime: 'निष्पादन समय',
    confidence: 'आत्मविश्वास सूचकांक',
    readAloud: 'आवाज़ में सुनें',
    stopAudio: 'आवाज़ रोकें',
    codeSandboxTitle: 'कोड निष्पादन व सैंडबॉक्स',
    runCodeBtn: 'सैंडबॉक्स में चलाएं',
    runningCode: 'निष्पादित हो रहा है...',
    outputTitle: 'सैंडबॉक्स आउटपुट',
    complexityTitle: 'जटिलता विश्लेषण',
    timeComplexity: 'समय जटिलता (Time)',
    spaceComplexity: 'स्थान जटिलता (Space)',
    copyBtn: 'कॉपी करें',
    copiedBtn: 'कॉपी हो गया!',
    quickPresetsHeader: 'त्वरित महा-कार्य (Quick Super Prompts):',
    whyBetterHeader: 'यह अकेला Gemini, ChatGPT या Claude से अधिक शक्तिशाली क्यों है?',
    whyBetterPoints: [
      {
        title: 'त्रिमूर्ति सर्वसम्मति (Tri-Brain Consensus)',
        desc: 'अकेला मॉडल पूर्वाग्रह या मतिभ्रम (hallucination) का शिकार हो सकता है। यह एजेंट तीनों की शक्तियों का समन्वय करके त्रुटियों को नष्ट करता है।',
      },
      {
        title: 'वास्तविक समय Tavily ग्राउंडिंग',
        desc: 'ताजा वेब जानकारी, शोध पत्र और वास्तविक उद्धरण सीधे उत्तर में शामिल होते हैं।',
      },
      {
        title: 'स्वायत्त निष्पादन व सैंडबॉक्स',
        desc: 'केवल बातचीत नहीं, बल्कि समस्या का विखंडन, लाइव कोड निष्पादन, और आर्टिफ़ैक्ट जनरेशन।',
      },
    ],
  },
  en: {
    appTitle: 'Tattva AI',
    appSubtitle: 'Ultra Autonomous Multi-Model Agent OS',
    badgeStatus: 'CORE ONLINE',
    badgeEngine: 'Tri-Brain Synthesis Engine (Gemini + ChatGPT + Claude)',
    searchGrounding: 'Native Tavily Search Grounding',
    thinkingLevel: 'Deep Thinking Mode',
    inputPlaceholder: 'Ask any complex challenge, research, code architecture, or strategic query...',
    sendBtn: 'Execute Agent',
    executing: 'Agent Reasoning...',
    clearChat: 'Clear History',
    exportChat: 'Export Report',
    modes: {
      autonomous: {
        name: 'Autonomous Super-Agent',
        desc: 'Multi-step planning, live grounding, self-correction & master synthesis',
        tag: 'Flagship',
      },
      council: {
        name: 'Council of Models',
        desc: 'Gemini, ChatGPT & Claude cross-critique and battle-tested consensus',
        tag: 'Multi-Model',
      },
      research: {
        name: 'Deep Web Research',
        desc: 'Fact-verified intelligence dossier with real web citations',
        tag: 'Research',
      },
      code: {
        name: 'Systems Architect & Sandbox',
        desc: 'Production-grade code, Big-O complexity, and runnable sandbox',
        tag: 'Coding',
      },
      prompt_optimizer: {
        name: 'Prompt Supercharger',
        desc: 'Transform any basic prompt into an elite, multi-layered master prompt',
        tag: 'Meta-Opt',
      },
    },
    traceTitle: 'Cognitive Trace & Subtasks',
    sourcesTitle: 'Verified Grounded Sources & Citations',
    executionTime: 'Latency',
    confidence: 'Confidence Score',
    readAloud: 'Read Aloud',
    stopAudio: 'Stop Audio',
    codeSandboxTitle: 'Code Execution & Sandbox',
    runCodeBtn: 'Run in Sandbox',
    runningCode: 'Simulating...',
    outputTitle: 'Sandbox Console Output',
    complexityTitle: 'Algorithmic Complexity',
    timeComplexity: 'Time Complexity',
    spaceComplexity: 'Space Complexity',
    copyBtn: 'Copy',
    copiedBtn: 'Copied!',
    quickPresetsHeader: 'Quick Super Prompts:',
    whyBetterHeader: 'Why is this more powerful than Gemini, ChatGPT, or Claude standalone?',
    whyBetterPoints: [
      {
        title: 'Tri-Brain Consensus & Debias',
        desc: 'Single models possess blindspots. Multi-brain synthesis cross-critiques Claude, GPT, and Gemini perspectives to eliminate hallucinations.',
      },
      {
        title: 'Live Tavily Web Grounding',
        desc: 'Real-time facts, recent events, and academic literature verified live through search grounding.',
      },
      {
        title: 'Autonomous Code & Artifact Sandbox',
        desc: 'Moves beyond plain chat into active goal decomposition, code simulation, and verified solution delivery.',
      },
    ],
  },
};

export const PRESET_PROMPTS = [
  {
    mode: 'council' as AgentMode,
    titleHi: 'जेमिनी vs चैटजीपीटी vs क्लॉड तुलना व महा-सिंथेसिस',
    titleEn: 'Gemini vs ChatGPT vs Claude: Comparative Super-Synthesis',
    promptHi:
      'क्या तुम जेमिनी, चैटजीपीटी (o3/GPT-4o) और क्लॉड (3.7 Sonnet) की शक्तियों और कमज़ोरियों का वस्तुनिष्ठ विश्लेषण करके यह बताओ कि एक एकीकृत स्वायत्त एजेंट (जैसे तुम) उन सब से कैसे अधिक शक्तिशाली, सटीक और उपयोगी है?',
    promptEn:
      'Objectively analyze the strengths and vulnerabilities of Gemini, ChatGPT (o3/GPT-4o), and Claude 3.7. Demonstrate how an integrated Autonomous Agent combining their paradigms surpasses any single model in accuracy, safety, and capability.',
    icon: '⚔️',
  },
  {
    mode: 'autonomous' as AgentMode,
    titleHi: 'अगले 10 साल: AI और क्वांटम कंप्यूटिंग का प्रभाव',
    titleEn: 'Next 10 Years: AI & Quantum Computing Convergence',
    promptHi:
      '2026 से 2035 के बीच आर्टिफिशियल सुपर-इंटेलिजेंस (ASI) और क्वांटम कंप्यूटिंग के संयोजन से दुनिया की अर्थव्यवस्था, साइबर सुरक्षा और चिकित्सा पर क्या प्रभाव पड़ेगा? एक रणनीतिक रोडमैप तैयार करो।',
    promptEn:
      'Synthesize a strategic roadmap on the convergence of Artificial Super-Intelligence (ASI) and Quantum Computing between 2026-2035, covering cybersecurity implications, post-quantum cryptography, and economic transformation.',
    icon: '⚡',
  },
  {
    mode: 'code' as AgentMode,
    titleHi: '10M RPS स्केलेबल आर्किटेक्चर व कोड',
    titleEn: '10M RPS Ultra-Scalable Distributed Architecture',
    promptHi:
      'एक अल्ट्रा-स्केलेबल वितरित सिस्टम (Distributed System) का आर्किटेक्चर डिज़ाइन करो जो 10 मिलियन Requests/Sec और 500k WebSocket कनेक्शन संभाल सके। इसमें Caching, Sharding, Failover और TypeScript/Node.js इंप्लीमेंटेशन शामिल करो।',
    promptEn:
      'Design an ultra-scalable distributed microservice architecture capable of handling 10 million RPS and 500k concurrent WebSockets. Include failover strategies, database sharding, latency minimization, and TypeScript implementation.',
    icon: '💻',
  },
  {
    mode: 'research' as AgentMode,
    titleHi: 'कैंसर इम्यूनोथेरेपी व CAR-T सेल में आधुनिक अनुसंधान',
    titleEn: 'Cancer Immunotherapy & Next-Gen CAR-T Breakthroughs',
    promptHi:
      'कैंसर के उपचार में CAR-T सेल थेरेपी और CRISPR जीन एडिटिंग के हालिया ब्रेकथ्रू का एक संपूर्ण वैज्ञानिक शोध दस्तावेज तैयार करो, जिसमें वर्तमान क्लीनिकल ट्रायल और चुनौतियों की पुष्टि हो।',
    promptEn:
      'Conduct a deep intelligence dossier on next-generation CAR-T cell therapy, CRISPR gene editing in oncology, clinical efficacy rates, solid tumor challenges, and ongoing global trials.',
    icon: '🔬',
  },
  {
    mode: 'prompt_optimizer' as AgentMode,
    titleHi: 'प्रॉम्प्ट ऑप्टिमाइज़र: किसी भी विचार को सुपरचार्जर में बदलें',
    titleEn: 'Prompt Supercharger: Transform Basic Idea into Masterpiece',
    promptHi:
      'साधारण प्रॉम्प्ट: "मुझे एक स्टार्टअप का बिज़नेस प्लान बना कर दो।" — इसे एक शीर्ष-स्तरीय वेंचर कैपिटलिस्ट ग्रेड, बहु-चरणीय Chain-of-Thought मास्टर प्रॉम्प्ट में रूपांतरित करो और कारण बताओ।',
    promptEn:
      'Raw Prompt: "Help me write a business plan for an AI startup." — Transform this into an elite, multi-layered venture-grade prompt with CoT, constraints, persona directives, and risk modeling.',
    icon: '🎯',
  },
];
