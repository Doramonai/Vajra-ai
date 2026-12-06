/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Comprehensive categorized Emoji Catalog for Chat Composer & AI Reply Reactions.
 * Supports full Unicode emoji picker sections + bilingual (Hindi/English) keyword search.
 */

export interface EmojiEntry {
  emoji: string;
  label: string;
  keywords: string;
}

export interface EmojiCategory {
  id: string;
  icon: string;
  labelHi: string;
  labelEn: string;
  emojis: EmojiEntry[];
}

export const QUICK_REACTION_EMOJIS: string[] = ['👍', '❤️', '🔥', '💡', '🤩', '🙏', '😂', '💪'];

export const EMOJI_CATEGORIES: EmojiCategory[] = [
  {
    id: 'smileys',
    icon: '😀',
    labelHi: 'चेहरे व भावनाएँ',
    labelEn: 'Smileys',
    emojis: [
      { emoji: '😀', label: 'Grinning', keywords: 'happy smile khush hasi मुस्कान खुश' },
      { emoji: '😃', label: 'Big Smile', keywords: 'happy joy smile खुशी' },
      { emoji: '😄', label: 'Cheerful', keywords: 'laugh happy smile हंसी' },
      { emoji: '😁', label: 'Beaming', keywords: 'grin happy teeth दांत' },
      { emoji: '😆', label: 'Laughing', keywords: 'haha lol funny मजेदार' },
      { emoji: '😅', label: 'Sweat Smile', keywords: 'relief phew nervous राहत' },
      { emoji: '🤣', label: 'ROFL', keywords: 'laughing funny comedy लोटपोट' },
      { emoji: '😂', label: 'Joy Tears', keywords: 'lol funny laugh हंसते रोना' },
      { emoji: '🙂', label: 'Gentle Smile', keywords: 'calm nice polite अच्छा' },
      { emoji: '🙃', label: 'Upside Down', keywords: 'silly playful मजाक' },
      { emoji: '😉', label: 'Wink', keywords: 'playful hint इशारा' },
      { emoji: '😊', label: 'Warm Smile', keywords: 'blush kind sweet प्यारा' },
      { emoji: '😇', label: 'Innocent', keywords: 'angel good अच्छा' },
      { emoji: '🥰', label: 'Smiling Hearts', keywords: 'love adore care प्यार अपनापन' },
      { emoji: '😍', label: 'Heart Eyes', keywords: 'love amazing wow शानदार' },
      { emoji: '🤩', label: 'Star Struck', keywords: 'awesome amazed wow गजब जबरदस्त' },
      { emoji: '😘', label: 'Blow Kiss', keywords: 'love affection प्यार' },
      { emoji: '😋', label: 'Yum', keywords: 'tasty delicious स्वादिष्ट' },
      { emoji: '😛', label: 'Tongue', keywords: 'playful fun मस्ती' },
      { emoji: '😜', label: 'Wink Tongue', keywords: 'crazy fun मस्त' },
      { emoji: '🤪', label: 'Zany', keywords: 'silly fun पागलपन' },
      { emoji: '🤑', label: 'Money Face', keywords: 'rich profit paisa पैसा' },
      { emoji: '🤗', label: 'Hug', keywords: 'hug warm support गले लगना साथ' },
      { emoji: '🤭', label: 'Giggle', keywords: 'oops shy मुस्कान' },
      { emoji: '🤫', label: 'Shh', keywords: 'secret quiet चुप' },
      { emoji: '🤔', label: 'Thinking', keywords: 'hmm think idea सोचना' },
      { emoji: '🫡', label: 'Salute', keywords: 'respect salute सलाम सम्मान' },
      { emoji: '🤨', label: 'Raised Brow', keywords: 'doubt question शक' },
      { emoji: '😐', label: 'Neutral', keywords: 'meh okay ठीक' },
      { emoji: '😑', label: 'Expressionless', keywords: 'flat blank भावहीन' },
      { emoji: '😏', label: 'Smirk', keywords: 'clever confident चतुर' },
      { emoji: '😒', label: 'Unamused', keywords: 'bored annoyed बोर' },
      { emoji: '🙄', label: 'Eye Roll', keywords: 'whatever अरे' },
      { emoji: '😬', label: 'Grimace', keywords: 'awkward अजीब' },
      { emoji: '😌', label: 'Relieved', keywords: 'peace calm शांत सुकून' },
      { emoji: '😔', label: 'Pensive', keywords: 'sad down उदास' },
      { emoji: '😪', label: 'Sleepy', keywords: 'tired नींद' },
      { emoji: '😴', label: 'Sleeping', keywords: 'sleep rest सोना' },
      { emoji: '🤯', label: 'Mind Blown', keywords: 'shocked wow brain कमाल' },
      { emoji: '🥳', label: 'Party Face', keywords: 'celebrate birthday बधाई जश्न' },
      { emoji: '😎', label: 'Cool', keywords: 'swag sunglasses awesome कूल मस्त' },
      { emoji: '🤓', label: 'Nerd', keywords: 'study smart geek पढ़ाई होशियार' },
      { emoji: '🧐', label: 'Monocle', keywords: 'inspect analyze जांच' },
      { emoji: '😕', label: 'Confused', keywords: 'unsure confused उलझन' },
      { emoji: '😟', label: 'Worried', keywords: 'anxious concern चिंता' },
      { emoji: '😮', label: 'Surprised', keywords: 'wow oh हैरान' },
      { emoji: '😲', label: 'Astonished', keywords: 'shocked wow दंग' },
      { emoji: '😳', label: 'Flushed', keywords: 'shy surprised शर्म' },
      { emoji: '🥺', label: 'Pleading', keywords: 'please cute रिक्वेस्ट' },
      { emoji: '🥹', label: 'Touched', keywords: 'grateful emotional भावुक आभार' },
      { emoji: '😢', label: 'Crying', keywords: 'sad tear दुख रोना' },
      { emoji: '😭', label: 'Sobbing', keywords: 'very sad cry रोना' },
      { emoji: '😤', label: 'Determined', keywords: 'focus effort जोश मेहनत' },
      { emoji: '😡', label: 'Angry', keywords: 'mad गुस्सा' },
    ],
  },
  {
    id: 'hearts',
    icon: '❤️',
    labelHi: 'दिल व अपनापन',
    labelEn: 'Hearts',
    emojis: [
      { emoji: '❤️', label: 'Red Heart', keywords: 'love heart pyar दिल प्यार' },
      { emoji: '🧡', label: 'Orange Heart', keywords: 'warmth care ऊर्जा' },
      { emoji: '💛', label: 'Yellow Heart', keywords: 'friendship dosti दोस्ती' },
      { emoji: '💚', label: 'Green Heart', keywords: 'growth nature हरा' },
      { emoji: '💙', label: 'Blue Heart', keywords: 'trust calm भरोसा' },
      { emoji: '💜', label: 'Purple Heart', keywords: 'magic respect सम्मान' },
      { emoji: '🤎', label: 'Brown Heart', keywords: 'earth warmth स्नेह' },
      { emoji: '🖤', label: 'Black Heart', keywords: 'sleek deep काला' },
      { emoji: '🤍', label: 'White Heart', keywords: 'pure peace शांति' },
      { emoji: '💖', label: 'Sparkling Heart', keywords: 'love shine चमक' },
      { emoji: '💗', label: 'Growing Heart', keywords: 'affection लगाव' },
      { emoji: '💓', label: 'Beating Heart', keywords: 'alive love धड़कन' },
      { emoji: '💞', label: 'Revolving Hearts', keywords: 'love bond बंधन' },
      { emoji: '💕', label: 'Two Hearts', keywords: 'care friendship स्नेह' },
      { emoji: '💘', label: 'Arrow Heart', keywords: 'love पसंद' },
      { emoji: '💝', label: 'Gift Heart', keywords: 'gift care तोहफा' },
      { emoji: '❤️‍🔥', label: 'Heart on Fire', keywords: 'passion जुनून' },
      { emoji: '❤️‍🩹', label: 'Mending Heart', keywords: 'healing care सहारा' },
      { emoji: '💔', label: 'Broken Heart', keywords: 'hurt sad टूटा दिल' },
      { emoji: '💌', label: 'Love Letter', keywords: 'message note पत्र' },
      { emoji: '🫶', label: 'Heart Hands', keywords: 'support love साथ' },
      { emoji: '🫂', label: 'People Hugging', keywords: 'comfort hug साथ सहारा' },
      { emoji: '🌹', label: 'Rose', keywords: 'flower respect गुलाब' },
      { emoji: '💐', label: 'Bouquet', keywords: 'congrats gift गुलदस्ता' },
      { emoji: '🪷', label: 'Lotus', keywords: 'peace pure कमल' },
    ],
  },
  {
    id: 'gestures',
    icon: '👍',
    labelHi: 'हाव-भाव व साथ',
    labelEn: 'Gestures',
    emojis: [
      { emoji: '👍', label: 'Thumbs Up', keywords: 'like yes good अच्छा पसंद' },
      { emoji: '👎', label: 'Thumbs Down', keywords: 'dislike no नापसंद गलत' },
      { emoji: '👌', label: 'OK Hand', keywords: 'perfect good बढ़िया सही' },
      { emoji: '✌️', label: 'Peace', keywords: 'victory peace जीत' },
      { emoji: '🤞', label: 'Crossed Fingers', keywords: 'luck hope उम्मीद' },
      { emoji: '🤟', label: 'Love You', keywords: 'support rock साथ' },
      { emoji: '🤘', label: 'Rock On', keywords: 'cool energy रॉक' },
      { emoji: '🤙', label: 'Call Me', keywords: 'chill bro दोस्त' },
      { emoji: '👋', label: 'Wave', keywords: 'hello bye नमस्ते अलविदा' },
      { emoji: '🤝', label: 'Handshake', keywords: 'deal partner साथी समझौता' },
      { emoji: '👏', label: 'Clap', keywords: 'bravo congrats ताली शाबाश' },
      { emoji: '🙌', label: 'Raising Hands', keywords: 'yay celebrate वाह' },
      { emoji: '🙏', label: 'Namaste', keywords: 'thanks please namaste धन्यवाद नमस्ते प्रार्थना' },
      { emoji: '💪', label: 'Strong', keywords: 'power motivation ताकत हिम्मत मेहनत' },
      { emoji: '✍️', label: 'Writing', keywords: 'notes write लिखना' },
      { emoji: '👀', label: 'Eyes', keywords: 'look see देखना' },
      { emoji: '🧠', label: 'Brain', keywords: 'smart logic बुद्धि दिमाग' },
      { emoji: '👑', label: 'Crown', keywords: 'king best top राजा सर्वश्रेष्ठ' },
      { emoji: '🎓', label: 'Graduation', keywords: 'study exam degree पढ़ाई परीक्षा' },
      { emoji: '🏃', label: 'Runner', keywords: 'action progress दौड़ प्रगति' },
    ],
  },
  {
    id: 'celebration',
    icon: '🔥',
    labelHi: 'ऊर्जा व जश्न',
    labelEn: 'Energy',
    emojis: [
      { emoji: '🔥', label: 'Fire', keywords: 'lit awesome hot कमाल जबरदस्त आग' },
      { emoji: '✨', label: 'Sparkles', keywords: 'magic clean nice चमक जादू' },
      { emoji: '⚡', label: 'Lightning', keywords: 'fast power तेज़ ऊर्जा बिजली' },
      { emoji: '💥', label: 'Boom', keywords: 'impact धमाका' },
      { emoji: '💫', label: 'Dizzy Star', keywords: 'bright तारा' },
      { emoji: '🌟', label: 'Glowing Star', keywords: 'favorite shine सितारा' },
      { emoji: '⭐', label: 'Star', keywords: 'rating best स्टार' },
      { emoji: '💯', label: '100', keywords: 'perfect full 100 शत-प्रतिशत' },
      { emoji: '🎉', label: 'Party Popper', keywords: 'celebrate congrats बधाई जश्न' },
      { emoji: '🎊', label: 'Confetti', keywords: 'festive खुशी' },
      { emoji: '🏆', label: 'Trophy', keywords: 'winner success जीत सफलता' },
      { emoji: '🥇', label: 'Gold Medal', keywords: 'first win प्रथम' },
      { emoji: '🎯', label: 'Target', keywords: 'goal focus लक्ष्य निशाना' },
      { emoji: '🚀', label: 'Rocket', keywords: 'launch fast growth रॉकेट तेज़' },
      { emoji: '💎', label: 'Gem', keywords: 'valuable rare हीरा कीमती' },
      { emoji: '🪄', label: 'Magic Wand', keywords: 'ai create जादू' },
      { emoji: '🎶', label: 'Music Notes', keywords: 'song music गाना संगीत' },
      { emoji: '🎵', label: 'Music', keywords: 'audio tune धुन' },
      { emoji: '🔔', label: 'Bell', keywords: 'alert remind घंटी अलार्म' },
      { emoji: '🏅', label: 'Medal', keywords: 'honor सम्मान' },
    ],
  },
  {
    id: 'work_study',
    icon: '💡',
    labelHi: 'पढ़ाई व काम',
    labelEn: 'Work & Tech',
    emojis: [
      { emoji: '💡', label: 'Lightbulb', keywords: 'idea insight smart आइडिया सुझाव' },
      { emoji: '📚', label: 'Books', keywords: 'study read किताबें पढ़ाई' },
      { emoji: '📖', label: 'Open Book', keywords: 'read learn ज्ञान' },
      { emoji: '📝', label: 'Memo', keywords: 'note summary नोट्स' },
      { emoji: '✏️', label: 'Pencil', keywords: 'edit write पेंसिल' },
      { emoji: '📌', label: 'Pin', keywords: 'important save महत्वपूर्ण' },
      { emoji: '📎', label: 'Paperclip', keywords: 'attach file फ़ाइल' },
      { emoji: '💻', label: 'Laptop', keywords: 'code tech dev कोडिंग कंप्यूटर' },
      { emoji: '🖥️', label: 'Desktop', keywords: 'screen system मॉनिटर' },
      { emoji: '📱', label: 'Phone', keywords: 'mobile app फोन मोबाइल' },
      { emoji: '⌨️', label: 'Keyboard', keywords: 'type code कीबोर्ड' },
      { emoji: '🔬', label: 'Microscope', keywords: 'science research विज्ञान शोध' },
      { emoji: '🔭', label: 'Telescope', keywords: 'space explore अंतरिक्ष' },
      { emoji: '🧪', label: 'Test Tube', keywords: 'experiment lab प्रयोग' },
      { emoji: '🧬', label: 'DNA', keywords: 'biology science विज्ञान' },
      { emoji: '📊', label: 'Bar Chart', keywords: 'data analytics ग्राफ डेटा' },
      { emoji: '📈', label: 'Trending Up', keywords: 'growth profit वृद्धि' },
      { emoji: '💼', label: 'Briefcase', keywords: 'work job business काम व्यापार' },
      { emoji: '🗂️', label: 'Folders', keywords: 'organize memory संग्रह' },
      { emoji: '🔍', label: 'Search', keywords: 'find lookup खोज' },
      { emoji: '🛠️', label: 'Tools', keywords: 'fix build मरम्मत' },
      { emoji: '⚙️', label: 'Gear', keywords: 'settings engine सेटिंग्स' },
      { emoji: '🔒', label: 'Lock', keywords: 'safe private सुरक्षित' },
      { emoji: '✅', label: 'Check Mark', keywords: 'done correct सही पूर्ण' },
      { emoji: '❌', label: 'Cross Mark', keywords: 'wrong error गलत' },
    ],
  },
  {
    id: 'nature_life',
    icon: '🌟',
    labelHi: 'प्रकृति व जीवन',
    labelEn: 'Nature & Life',
    emojis: [
      { emoji: '☀️', label: 'Sun', keywords: 'morning bright सूरज सुबह' },
      { emoji: '🌤️', label: 'Sun Cloud', keywords: 'weather मौसम' },
      { emoji: '🌈', label: 'Rainbow', keywords: 'hope colors इंद्रधनुष' },
      { emoji: '🌙', label: 'Crescent Moon', keywords: 'night calm चांद रात' },
      { emoji: '🌧️', label: 'Rain', keywords: 'monsoon बारिश' },
      { emoji: '❄️', label: 'Snowflake', keywords: 'cool winter ठंड बर्फ' },
      { emoji: '🌊', label: 'Wave', keywords: 'ocean flow लहर' },
      { emoji: '🌸', label: 'Blossom', keywords: 'flower fresh फूल' },
      { emoji: '🌻', label: 'Sunflower', keywords: 'bright positive सूरजमुखी' },
      { emoji: '🌿', label: 'Herb', keywords: 'green fresh प्रकृति' },
      { emoji: '🍀', label: 'Four Leaf Clover', keywords: 'luck सौभाग्य' },
      { emoji: '🌳', label: 'Tree', keywords: 'nature growth पेड़' },
      { emoji: '🇮🇳', label: 'India Flag', keywords: 'india bharat भारत तिरंगा' },
      { emoji: '☕', label: 'Chai / Coffee', keywords: 'tea coffee chai चाय कॉफी' },
      { emoji: '🍵', label: 'Warm Tea', keywords: 'tea relax चाय' },
      { emoji: '🍎', label: 'Apple', keywords: 'health fruit सेब स्वास्थ्य' },
      { emoji: '🥭', label: 'Mango', keywords: 'fruit india आम' },
      { emoji: '🍕', label: 'Pizza', keywords: 'food snack खाना' },
      { emoji: '🍰', label: 'Cake', keywords: 'birthday sweet केक' },
      { emoji: '🪔', label: 'Diya', keywords: 'light hope diya दीया रोशनी' },
    ],
  },
];

export const ALL_EMOJI_ENTRIES: EmojiEntry[] = EMOJI_CATEGORIES.flatMap((c) => c.emojis);

export function searchEmojiEntries(query: string): EmojiEntry[] {
  const q = (query || '').trim().toLowerCase();
  if (!q) return ALL_EMOJI_ENTRIES;
  return ALL_EMOJI_ENTRIES.filter(
    (item) =>
      item.emoji.includes(q) ||
      item.label.toLowerCase().includes(q) ||
      item.keywords.toLowerCase().includes(q)
  );
}
