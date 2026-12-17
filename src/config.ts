export const SERVICE = {
  name: "TL;DL API",
  slug: "tldl-api",
  version: "1.0.0",
  repository: "https://github.com/Yas3tech/tldl-api",
} as const;

export const LIMITS = {
  maxAudioBytes: 4 * 1024 * 1024,
  maxAudioSeconds: 300,
  maxUnknownDurationBytes: 2 * 1024 * 1024,
  minTextChars: 20,
  maxTextChars: 8000,
  maxTextBodyBytes: 48 * 1024,
  voicePerMinute: 5,
  textPerMinute: 15,
} as const;

export const REPLY_LANGUAGES = ["auto", "fr", "nl", "en", "de", "es", "it", "pt", "ar", "tr", "pl"] as const;

export const REPLY_TONES = ["casual", "neutral", "formal"] as const;

export type ReplyLanguage = (typeof REPLY_LANGUAGES)[number];

export type ReplyTone = (typeof REPLY_TONES)[number];

export const LANGUAGE_NAMES: Record<string, string> = {
  fr: "French",
  nl: "Dutch",
  en: "English",
  de: "German",
  es: "Spanish",
  it: "Italian",
  pt: "Portuguese",
  ar: "Arabic",
  tr: "Turkish",
  pl: "Polish",
  ro: "Romanian",
  ru: "Russian",
  uk: "Ukrainian",
  sq: "Albanian",
  bg: "Bulgarian",
  el: "Greek",
  zh: "Chinese",
  ja: "Japanese",
  hi: "Hindi",
  ur: "Urdu",
};

export const TONE_STYLES: Record<ReplyTone, string> = {
  casual: "casual and friendly, like a text message to a friend",
  neutral: "neutral and polite",
  formal: "formal and professional",
};

export const LANGUAGE_HINTS: Record<string, string> = {
  nl: "Write natural Belgian Dutch: one word for time expressions (ce soir / tonight = vanavond, never \"vandaag avond\"; vanochtend, vanmiddag, morgenochtend, morgenavond, donderdagavond), \"uitgesteld\" or \"verschoven\" for a moved deadline, and \"de\" or \"het\" as a native speaker would.",
};

export const READING_WORDS_PER_SECOND = 4;
