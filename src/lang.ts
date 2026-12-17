const STOPWORDS: Record<string, Set<string>> = {
  fr: new Set(["le", "les", "et", "est", "je", "tu", "pas", "que", "qui", "une", "pour", "avec", "ça", "on", "vous", "mais", "dans", "sur", "ce", "il", "elle", "nous", "moi", "toi", "suis", "bien", "oui", "faire", "comme"]),
  nl: new Set(["het", "een", "en", "ik", "je", "niet", "dat", "van", "voor", "met", "maar", "we", "dus", "ook", "naar", "als", "wat", "er", "zijn", "jij", "hij", "zij", "nog", "wel", "kan", "moet", "dan", "ja"]),
  en: new Set(["the", "and", "is", "you", "i", "to", "of", "that", "it", "for", "with", "but", "so", "are", "this", "can", "not", "be", "have", "your", "my", "will", "just", "what", "if", "me"]),
  de: new Set(["der", "die", "das", "und", "ist", "ich", "du", "nicht", "ein", "eine", "mit", "aber", "wir", "auch", "auf", "für", "zu", "es", "sie", "noch", "kannst", "bitte", "dann", "mir"]),
  es: new Set(["el", "los", "las", "y", "es", "que", "no", "una", "por", "con", "pero", "para", "yo", "tú", "lo", "se", "del", "muy", "está", "puedes", "hola", "mañana"]),
  it: new Set(["il", "che", "di", "non", "una", "per", "con", "ma", "sono", "io", "è", "gli", "della", "sei", "puoi", "anche", "ciao", "domani"]),
  pt: new Set(["os", "não", "um", "uma", "para", "com", "mas", "eu", "você", "é", "do", "da", "está", "muito", "obrigado", "amanhã", "tu", "ao"]),
};

export function detectLanguage(text: string): string | null {
  const letters = text.match(/\p{L}/gu) ?? [];
  if (letters.length === 0) return null;
  const arabic = letters.filter((char) => /[؀-ۿ]/.test(char)).length;
  if (arabic / letters.length > 0.3) return "ar";
  const words = (text.toLowerCase().match(/[\p{L}]+/gu) ?? []).slice(0, 400);
  const scores = Object.entries(STOPWORDS)
    .map(([code, list]) => [code, words.filter((word) => list.has(word)).length] as const)
    .sort((a, b) => b[1] - a[1]);
  const [best, second] = scores;
  if (!best || best[1] < 3) return null;
  if (second && best[1] < second[1] * 1.3) return null;
  return best[0];
}

export function isLanguageCode(value: string | null | undefined): value is string {
  return typeof value === "string" && /^[a-z]{2}$/.test(value);
}

const DUTCH_TIME_WORDS: [RegExp, string][] = [
  [/\bvandaag[ -]?avond\b/gi, "vanavond"],
  [/\bvandaag[ -]?ochtend\b/gi, "vanochtend"],
  [/\bvandaag[ -]?middag\b/gi, "vanmiddag"],
  [/\bmorgen[ -]ochtend\b/gi, "morgenochtend"],
  [/\bmorgen[ -]middag\b/gi, "morgenmiddag"],
  [/\bmorgen[ -]avond\b/gi, "morgenavond"],
];

export function polishDutch(text: string): string {
  return DUTCH_TIME_WORDS.reduce(
    (result, [pattern, word]) =>
      result.replace(pattern, (match) => (match[0] === match[0].toUpperCase() ? word[0].toUpperCase() + word.slice(1) : word)),
    text,
  );
}
