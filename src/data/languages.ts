export interface WorldLanguageItem {
  id: string;
  nameEn: string;
  nameNative: string;
  nameHi: string;
  region: 'auto' | 'indian' | 'world';
  sttCode?: string;
}

export const WORLD_LANGUAGES: WorldLanguageItem[] = [
  // Auto-Detection Mode (Default)
  {
    id: 'auto',
    nameEn: 'Auto-Detect (Mirror User Language)',
    nameNative: 'Auto / स्वतः पहचानें',
    nameHi: 'स्वतः पहचानें (जिस भाषा में पूछें, उसी में जवाब)',
    region: 'auto',
    sttCode: 'auto',
  },

  // ============================================================================
  // INDIAN SCHEDULED & REGIONAL LANGUAGES (भारत की भाषाएँ एवं बोलियाँ)
  // ============================================================================
  { id: 'hi', nameEn: 'Hindi', nameNative: 'हिन्दी', nameHi: 'हिन्दी', region: 'indian', sttCode: 'hi-IN' },
  { id: 'en-IN', nameEn: 'English (India)', nameNative: 'English (India)', nameHi: 'अंग्रेज़ी (भारत)', region: 'indian', sttCode: 'en-IN' },
  { id: 'hinglish', nameEn: 'Hinglish', nameNative: 'Hinglish (Hindi + English)', nameHi: 'हिंग्लिश (मिक्स)', region: 'indian', sttCode: 'hi-IN' },
  { id: 'bn', nameEn: 'Bengali', nameNative: 'বাংলা', nameHi: 'बंगाली', region: 'indian', sttCode: 'bn-IN' },
  { id: 'te', nameEn: 'Telugu', nameNative: 'తెలుగు', nameHi: 'तेलुगु', region: 'indian', sttCode: 'te-IN' },
  { id: 'mr', nameEn: 'Marathi', nameNative: 'मराठी', nameHi: 'मराठी', region: 'indian', sttCode: 'mr-IN' },
  { id: 'ta', nameEn: 'Tamil', nameNative: 'தமிழ்', nameHi: 'तमिल', region: 'indian', sttCode: 'ta-IN' },
  { id: 'ur', nameEn: 'Urdu', nameNative: 'اردو', nameHi: 'उर्दू', region: 'indian', sttCode: 'ur-IN' },
  { id: 'gu', nameEn: 'Gujarati', nameNative: 'ગુજરાતી', nameHi: 'गुजराती', region: 'indian', sttCode: 'gu-IN' },
  { id: 'kn', nameEn: 'Kannada', nameNative: 'ಕನ್ನಡ', nameHi: 'कन्नड़', region: 'indian', sttCode: 'kn-IN' },
  { id: 'or', nameEn: 'Odia', nameNative: 'ଓଡ଼ିଆ', nameHi: 'ओड़िया', region: 'indian', sttCode: 'or-IN' },
  { id: 'ml', nameEn: 'Malayalam', nameNative: 'മലയാളം', nameHi: 'मलयालम', region: 'indian', sttCode: 'ml-IN' },
  { id: 'pa', nameEn: 'Punjabi', nameNative: 'ਪੰਜਾਬੀ', nameHi: 'पंजाबी', region: 'indian', sttCode: 'pa-IN' },
  { id: 'as', nameEn: 'Assamese', nameNative: 'অসমীয়া', nameHi: 'असमिया', region: 'indian', sttCode: 'as-IN' },
  { id: 'mai', nameEn: 'Maithili', nameNative: 'मैथिली', nameHi: 'मैथिली', region: 'indian', sttCode: 'hi-IN' },
  { id: 'sat', nameEn: 'Santali', nameNative: 'ᱥᱟᱱᱛᱟᱲᱤ', nameHi: 'संथाली', region: 'indian', sttCode: 'hi-IN' },
  { id: 'ks', nameEn: 'Kashmiri', nameNative: 'कॉशुर / کٲشُر', nameHi: 'कश्मीरी', region: 'indian', sttCode: 'hi-IN' },
  { id: 'ne', nameEn: 'Nepali', nameNative: 'नेपाली', nameHi: 'नेपाली', region: 'indian', sttCode: 'ne-NP' },
  { id: 'kok', nameEn: 'Konkani', nameNative: 'कोंकणी', nameHi: 'कोंकणी', region: 'indian', sttCode: 'hi-IN' },
  { id: 'sd', nameEn: 'Sindhi', nameNative: 'सिन्धी / سنڌي', nameHi: 'सिंधी', region: 'indian', sttCode: 'hi-IN' },
  { id: 'doi', nameEn: 'Dogri', nameNative: 'डोगरी', nameHi: 'डोगरी', region: 'indian', sttCode: 'hi-IN' },
  { id: 'mni', nameEn: 'Manipuri (Meitei)', nameNative: 'মৈতৈলোন্ / ꯃꯩꯇꯩꯂꯣꯟ', nameHi: 'मणिपुरी', region: 'indian', sttCode: 'hi-IN' },
  { id: 'brx', nameEn: 'Bodo', nameNative: 'बड़ो', nameHi: 'बोडो', region: 'indian', sttCode: 'hi-IN' },
  { id: 'sa', nameEn: 'Sanskrit', nameNative: 'संस्कृतम्', nameHi: 'संस्कृत', region: 'indian', sttCode: 'sa-IN' },
  { id: 'bho', nameEn: 'Bhojpuri', nameNative: 'भोजपुरी', nameHi: 'भोजपुरी', region: 'indian', sttCode: 'hi-IN' },
  { id: 'raj', nameEn: 'Rajasthani / Marwari', nameNative: 'राजस्थानी / मारवाड़ी', nameHi: 'राजस्थानी / मारवाड़ी', region: 'indian', sttCode: 'hi-IN' },
  { id: 'bgc', nameEn: 'Haryanvi', nameNative: 'हरियाणवी', nameHi: 'हरियाणवी', region: 'indian', sttCode: 'hi-IN' },
  { id: 'hne', nameEn: 'Chhattisgarhi', nameNative: 'छत्तीसगढ़ी', nameHi: 'छत्तीसगढ़ी', region: 'indian', sttCode: 'hi-IN' },
  { id: 'awa', nameEn: 'Awadhi', nameNative: 'अवधी', nameHi: 'अवधी', region: 'indian', sttCode: 'hi-IN' },
  { id: 'tcy', nameEn: 'Tulu', nameNative: 'ತುಳು', nameHi: 'तुलु', region: 'indian', sttCode: 'kn-IN' },
  { id: 'mag', nameEn: 'Magahi', nameNative: 'मगही', nameHi: 'मगही', region: 'indian', sttCode: 'hi-IN' },

  // ============================================================================
  // GLOBAL / WORLD LANGUAGES (दुनिया भर की प्रमुख भाषाएँ)
  // ============================================================================
  { id: 'en', nameEn: 'English (Global)', nameNative: 'English', nameHi: 'अंग्रेज़ी (ग्लोबल)', region: 'world', sttCode: 'en-US' },
  { id: 'es', nameEn: 'Spanish', nameNative: 'Español', nameHi: 'स्पैनिश', region: 'world', sttCode: 'es-ES' },
  { id: 'fr', nameEn: 'French', nameNative: 'Français', nameHi: 'फ़्रेंच', region: 'world', sttCode: 'fr-FR' },
  { id: 'de', nameEn: 'German', nameNative: 'Deutsch', nameHi: 'जर्मन', region: 'world', sttCode: 'de-DE' },
  { id: 'zh', nameEn: 'Chinese (Mandarin)', nameNative: '中文 (简体)', nameHi: 'चीनी (मंदारिन)', region: 'world', sttCode: 'zh-CN' },
  { id: 'zh-TW', nameEn: 'Chinese (Traditional)', nameNative: '中文 (繁體)', nameHi: 'चीनी (पारंपरिक)', region: 'world', sttCode: 'zh-TW' },
  { id: 'yue', nameEn: 'Cantonese', nameNative: '粵語', nameHi: 'कैंटोनीज़', region: 'world', sttCode: 'zh-HK' },
  { id: 'ja', nameEn: 'Japanese', nameNative: '日本語', nameHi: 'जापानी', region: 'world', sttCode: 'ja-JP' },
  { id: 'ko', nameEn: 'Korean', nameNative: '한국어', nameHi: 'कोरियाई', region: 'world', sttCode: 'ko-KR' },
  { id: 'ar', nameEn: 'Arabic', nameNative: 'العربية', nameHi: 'अरबी', region: 'world', sttCode: 'ar-SA' },
  { id: 'pt', nameEn: 'Portuguese', nameNative: 'Português', nameHi: 'पुर्तगाली', region: 'world', sttCode: 'pt-BR' },
  { id: 'ru', nameEn: 'Russian', nameNative: 'Русский', nameHi: 'रूसी', region: 'world', sttCode: 'ru-RU' },
  { id: 'it', nameEn: 'Italian', nameNative: 'Italiano', nameHi: 'इतालवी', region: 'world', sttCode: 'it-IT' },
  { id: 'nl', nameEn: 'Dutch', nameNative: 'Nederlands', nameHi: 'डच', region: 'world', sttCode: 'nl-NL' },
  { id: 'tr', nameEn: 'Turkish', nameNative: 'Türkçe', nameHi: 'तुर्की', region: 'world', sttCode: 'tr-TR' },
  { id: 'fa', nameEn: 'Persian (Farsi)', nameNative: 'فارسی', nameHi: 'फ़ारसी', region: 'world', sttCode: 'fa-IR' },
  { id: 'id', nameEn: 'Indonesian', nameNative: 'Bahasa Indonesia', nameHi: 'इंडोनेशियाई', region: 'world', sttCode: 'id-ID' },
  { id: 'ms', nameEn: 'Malay', nameNative: 'Bahasa Melayu', nameHi: 'मलय', region: 'world', sttCode: 'ms-MY' },
  { id: 'vi', nameEn: 'Vietnamese', nameNative: 'Tiếng Việt', nameHi: 'वियतनामी', region: 'world', sttCode: 'vi-VN' },
  { id: 'th', nameEn: 'Thai', nameNative: 'ไทย', nameHi: 'थाई', region: 'world', sttCode: 'th-TH' },
  { id: 'tl', nameEn: 'Filipino / Tagalog', nameNative: 'Filipino / Tagalog', nameHi: 'फ़िलिपिनो', region: 'world', sttCode: 'fil-PH' },
  { id: 'pl', nameEn: 'Polish', nameNative: 'Polski', nameHi: 'पोलिश', region: 'world', sttCode: 'pl-PL' },
  { id: 'uk', nameEn: 'Ukrainian', nameNative: 'Українська', nameHi: 'यूक्रेनी', region: 'world', sttCode: 'uk-UA' },
  { id: 'sv', nameEn: 'Swedish', nameNative: 'Svenska', nameHi: 'स्वीडिश', region: 'world', sttCode: 'sv-SE' },
  { id: 'no', nameEn: 'Norwegian', nameNative: 'Norsk', nameHi: 'नॉर्वेजियन', region: 'world', sttCode: 'nb-NO' },
  { id: 'da', nameEn: 'Danish', nameNative: 'Dansk', nameHi: 'डेनिश', region: 'world', sttCode: 'da-DK' },
  { id: 'fi', nameEn: 'Finnish', nameNative: 'Suomi', nameHi: 'फ़िनिश', region: 'world', sttCode: 'fi-FI' },
  { id: 'el', nameEn: 'Greek', nameNative: 'Ελληνικά', nameHi: 'यूनानी (ग्रीक)', region: 'world', sttCode: 'el-GR' },
  { id: 'he', nameEn: 'Hebrew', nameNative: 'עברית', nameHi: 'हिब्रू', region: 'world', sttCode: 'he-IL' },
  { id: 'cs', nameEn: 'Czech', nameNative: 'Čeština', nameHi: 'चेक', region: 'world', sttCode: 'cs-CZ' },
  { id: 'ro', nameEn: 'Romanian', nameNative: 'Română', nameHi: 'रोमानियाई', region: 'world', sttCode: 'ro-RO' },
  { id: 'hu', nameEn: 'Hungarian', nameNative: 'Magyar', nameHi: 'हंगेरियाई', region: 'world', sttCode: 'hu-HU' },
  { id: 'bg', nameEn: 'Bulgarian', nameNative: 'Български', nameHi: 'बुल्गारियाई', region: 'world', sttCode: 'bg-BG' },
  { id: 'sk', nameEn: 'Slovak', nameNative: 'Slovenčina', nameHi: 'स्लोवाक', region: 'world', sttCode: 'sk-SK' },
  { id: 'hr', nameEn: 'Croatian', nameNative: 'Hrvatski', nameHi: 'क्रोएशियाई', region: 'world', sttCode: 'hr-HR' },
  { id: 'sr', nameEn: 'Serbian', nameNative: 'Српски', nameHi: 'सर्बियाई', region: 'world', sttCode: 'sr-RS' },
  { id: 'sl', nameEn: 'Slovenian', nameNative: 'Slovenščina', nameHi: 'स्लोवेनियाई', region: 'world', sttCode: 'sl-SI' },
  { id: 'lt', nameEn: 'Lithuanian', nameNative: 'Lietuvių', nameHi: 'लिथुआनियाई', region: 'world', sttCode: 'lt-LT' },
  { id: 'lv', nameEn: 'Latvian', nameNative: 'Latviešu', nameHi: 'लातवियाई', region: 'world', sttCode: 'lv-LV' },
  { id: 'et', nameEn: 'Estonian', nameNative: 'Eesti', nameHi: 'एस्टोनियाई', region: 'world', sttCode: 'et-EE' },
  { id: 'ca', nameEn: 'Catalan', nameNative: 'Català', nameHi: 'कातालान', region: 'world', sttCode: 'ca-ES' },
  { id: 'eu', nameEn: 'Basque', nameNative: 'Euskara', nameHi: 'बास्क', region: 'world', sttCode: 'eu-ES' },
  { id: 'gl', nameEn: 'Galician', nameNative: 'Galego', nameHi: 'गैलिशियन', region: 'world', sttCode: 'gl-ES' },
  { id: 'ga', nameEn: 'Irish', nameNative: 'Gaeilge', nameHi: 'आयरिश', region: 'world', sttCode: 'ga-IE' },
  { id: 'cy', nameEn: 'Welsh', nameNative: 'Cymraeg', nameHi: 'वेल्श', region: 'world', sttCode: 'cy-GB' },
  { id: 'is', nameEn: 'Icelandic', nameNative: 'Íslenska', nameHi: 'आइसलैंडिक', region: 'world', sttCode: 'is-IS' },
  { id: 'sq', nameEn: 'Albanian', nameNative: 'Shqip', nameHi: 'अल्बानियाई', region: 'world', sttCode: 'sq-AL' },
  { id: 'mk', nameEn: 'Macedonian', nameNative: 'Македонски', nameHi: 'मकदूनियाई', region: 'world', sttCode: 'mk-MK' },
  { id: 'be', nameEn: 'Belarusian', nameNative: 'Беларуская', nameHi: 'बेलारूसी', region: 'world', sttCode: 'be-BY' },
  { id: 'ka', nameEn: 'Georgian', nameNative: 'ქართული', nameHi: 'जॉर्जियाई', region: 'world', sttCode: 'ka-GE' },
  { id: 'hy', nameEn: 'Armenian', nameNative: 'Հայերեն', nameHi: 'आर्मीनियाई', region: 'world', sttCode: 'hy-AM' },
  { id: 'az', nameEn: 'Azerbaijani', nameNative: 'Azərbaycan', nameHi: 'अज़रबैजानी', region: 'world', sttCode: 'az-AZ' },
  { id: 'kk', nameEn: 'Kazakh', nameNative: 'Қазақ тілі', nameHi: 'कज़ाख', region: 'world', sttCode: 'kk-KZ' },
  { id: 'uz', nameEn: 'Uzbek', nameNative: 'Oʻzbekcha', nameHi: 'उज़्बेक', region: 'world', sttCode: 'uz-UZ' },
  { id: 'ky', nameEn: 'Kyrgyz', nameNative: 'Кыргызча', nameHi: 'किर्गिज़', region: 'world', sttCode: 'ky-KG' },
  { id: 'tg', nameEn: 'Tajik', nameNative: 'Тоҷикӣ', nameHi: 'ताजिक', region: 'world', sttCode: 'tg-TJ' },
  { id: 'tk', nameEn: 'Turkmen', nameNative: 'Türkmençe', nameHi: 'तुर्कमेन', region: 'world', sttCode: 'tk-TM' },
  { id: 'mn', nameEn: 'Mongolian', nameNative: 'Монгол', nameHi: 'मंगोलियाई', region: 'world', sttCode: 'mn-MN' },
  { id: 'si', nameEn: 'Sinhala', nameNative: 'සිංහල', nameHi: 'सिंहली', region: 'world', sttCode: 'si-LK' },
  { id: 'my', nameEn: 'Burmese (Myanmar)', nameNative: 'မြန်မာဘာသာ', nameHi: 'बर्मी', region: 'world', sttCode: 'my-MM' },
  { id: 'km', nameEn: 'Khmer', nameNative: 'ខ្មែរ', nameHi: 'खमेर', region: 'world', sttCode: 'km-KH' },
  { id: 'lo', nameEn: 'Lao', nameNative: 'ລາວ', nameHi: 'लाओ', region: 'world', sttCode: 'lo-LA' },
  { id: 'bo', nameEn: 'Tibetan', nameNative: 'བོད་སྐད', nameHi: 'तिब्बती', region: 'world', sttCode: 'bo-CN' },
  { id: 'ps', nameEn: 'Pashto', nameNative: 'پښتو', nameHi: 'पश्तो', region: 'world', sttCode: 'ps-AF' },
  { id: 'ku', nameEn: 'Kurdish', nameNative: 'Kurdî / کوردی', nameHi: 'कुर्दिश', region: 'world', sttCode: 'ku-TR' },
  { id: 'sw', nameEn: 'Swahili', nameNative: 'Kiswahili', nameHi: 'स्वाहिली', region: 'world', sttCode: 'sw-KE' },
  { id: 'am', nameEn: 'Amharic', nameNative: 'አማርኛ', nameHi: 'अम्हारिक', region: 'world', sttCode: 'am-ET' },
  { id: 'af', nameEn: 'Afrikaans', nameNative: 'Afrikaans', nameHi: 'अफ़्रीकी', region: 'world', sttCode: 'af-ZA' },
  { id: 'zu', nameEn: 'Zulu', nameNative: 'isiZulu', nameHi: 'ज़ुलु', region: 'world', sttCode: 'zu-ZA' },
  { id: 'xh', nameEn: 'Xhosa', nameNative: 'isiXhosa', nameHi: 'खोसा', region: 'world', sttCode: 'xh-ZA' },
  { id: 'yo', nameEn: 'Yoruba', nameNative: 'Yorùbá', nameHi: 'योरूबा', region: 'world', sttCode: 'yo-NG' },
  { id: 'ig', nameEn: 'Igbo', nameNative: 'Asụsụ Igbo', nameHi: 'इग्बो', region: 'world', sttCode: 'ig-NG' },
  { id: 'ha', nameEn: 'Hausa', nameNative: 'Hausa', nameHi: 'हौसा', region: 'world', sttCode: 'ha-NG' },
  { id: 'so', nameEn: 'Somali', nameNative: 'Soomaali', nameHi: 'सोमाली', region: 'world', sttCode: 'so-SO' },
  { id: 'mg', nameEn: 'Malagasy', nameNative: 'Malagasy', nameHi: 'मालागासी', region: 'world', sttCode: 'mg-MG' },
  { id: 'mt', nameEn: 'Maltese', nameNative: 'Malti', nameHi: 'माल्टीज़', region: 'world', sttCode: 'mt-MT' },
  { id: 'mi', nameEn: 'Maori', nameNative: 'Te Reo Māori', nameHi: 'माओरी', region: 'world', sttCode: 'mi-NZ' },
  { id: 'haw', nameEn: 'Hawaiian', nameNative: 'ʻŌlelo Hawaiʻi', nameHi: 'हवाईयन', region: 'world', sttCode: 'en-US' },
  { id: 'la', nameEn: 'Latin', nameNative: 'Latina', nameHi: 'लैटिन', region: 'world', sttCode: 'en-US' },
  { id: 'eo', nameEn: 'Esperanto', nameNative: 'Esperanto', nameHi: 'एस्पेरान्तो', region: 'world', sttCode: 'en-US' },
];

export function getLanguageItem(codeOrCustom?: string): WorldLanguageItem | null {
  if (!codeOrCustom || codeOrCustom === 'auto') {
    return WORLD_LANGUAGES[0];
  }
  return (
    WORLD_LANGUAGES.find(
      (l) => l.id.toLowerCase() === codeOrCustom.trim().toLowerCase()
    ) || null
  );
}

export function getLanguageDisplayLabel(codeOrCustom?: string): string {
  if (!codeOrCustom || codeOrCustom === 'auto') {
    return 'Auto-Detect (स्वतः पहचानें — हर भाषा समर्थित)';
  }
  const found = getLanguageItem(codeOrCustom);
  if (found) {
    return `${found.nameNative} (${found.nameEn})`;
  }
  return codeOrCustom;
}
