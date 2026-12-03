/**
 * Kannada script to Latin.
 *
 * The content files carry a hand-written `translit` for every authored
 * line, so nothing on screen needed this until the microphone started
 * answering back. What the recognizer returns is arbitrary Kannada that
 * nobody wrote a transliteration for, and the whole point of this app is
 * that the player is still learning to read the script. Telling someone
 * "Heard ನಮಸ್ಕಾರ ಗುರು, ಉಂಗುಚೆ" is telling them nothing: they cannot
 * check it against what they just said.
 *
 * The scheme matches the authored `translit` fields (ISO 15919 with
 * macrons and under-dots) so the two never look like different systems
 * sitting next to each other: ಚ is c, ಶ is ś, ಳ is ḷ, long vowels take
 * macrons. Validated against all 262 native/translit pairs in the
 * content; the disagreements that remain are places the author wrote the
 * anusvara by ear.
 *
 * Anything that is not Kannada - Latin loan words, digits, punctuation -
 * passes through untouched, because our lines code-switch constantly and
 * "Indiranagar" should not come back mangled.
 */

const VOWELS: Record<string, string> = {
  "ಅ": "a", // ಅ
  "ಆ": "ā", // ಆ
  "ಇ": "i", // ಇ
  "ಈ": "ī", // ಈ
  "ಉ": "u", // ಉ
  "ಊ": "ū", // ಊ
  "ಋ": "ṛ", // ಋ
  "ೠ": "ṝ", // ೠ
  "ಌ": "ḷ", // ಌ
  "ೡ": "ḹ", // ೡ
  "ಎ": "e", // ಎ
  "ಏ": "ē", // ಏ
  "ಐ": "ai", // ಐ
  "ಒ": "o", // ಒ
  "ಓ": "ō", // ಓ
  "ಔ": "au", // ಔ
};

/** Vowel signs (matras). Same values, attached to a consonant. */
const SIGNS: Record<string, string> = {
  "ಾ": "ā",
  "ಿ": "i",
  "ೀ": "ī",
  "ು": "u",
  "ೂ": "ū",
  "ೃ": "ṛ",
  "ೄ": "ṝ",
  "ೆ": "e",
  "ೇ": "ē",
  "ೈ": "ai",
  "ೊ": "o",
  "ೋ": "ō",
  "ೌ": "au",
};

/** Consonants, bare - the inherent "a" is added by the walker. */
const CONSONANTS: Record<string, string> = {
  "ಕ": "k",
  "ಖ": "kh",
  "ಗ": "g",
  "ಘ": "gh",
  "ಙ": "ṅ",
  "ಚ": "c",
  "ಛ": "ch",
  "ಜ": "j",
  "ಝ": "jh",
  "ಞ": "ñ",
  "ಟ": "ṭ",
  "ಠ": "ṭh",
  "ಡ": "ḍ",
  "ಢ": "ḍh",
  "ಣ": "ṇ",
  "ತ": "t",
  "ಥ": "th",
  "ದ": "d",
  "ಧ": "dh",
  "ನ": "n",
  "ಪ": "p",
  "ಫ": "ph",
  "ಬ": "b",
  "ಭ": "bh",
  "ಮ": "m",
  "ಯ": "y",
  "ರ": "r",
  "ಱ": "ṟ",
  "ಲ": "l",
  "ಳ": "ḷ",
  "ೞ": "ḻ",
  "ವ": "v",
  "ಶ": "ś",
  "ಷ": "ṣ",
  "ಸ": "s",
  "ಹ": "h",
};

const VIRAMA = "್";
const ANUSVARA = "ಂ";
const VISARGA = "ಃ";
/** Combining length marks that some input methods leave standing alone. */
const LENGTH = "ೕ";
const AI_LENGTH = "ೖ";
const JOINERS = /[​-‍﻿]/;

/**
 * The anusvara is a dot, not a sound: it takes the nasal of whatever
 * follows it. Writing every one of them as "ṁ" would hand the player
 * "saṁdhya" where every Kannada speaker hears "sandhya", so assimilate
 * by the place of the next consonant and keep "ṁ" only for the end of a
 * word, where there is nothing to assimilate to.
 */
const NASAL_CLASS: Record<string, string> = {};
for (const c of "ಕಖಗಘಙ") NASAL_CLASS[c] = "ṅ";
for (const c of "ಚಛಜಝಞ") NASAL_CLASS[c] = "ñ";
for (const c of "ಟಠಡಢಣ") NASAL_CLASS[c] = "ṇ";
for (const c of "ತಥದಧನ") NASAL_CLASS[c] = "n";
for (const c of "ಪಫಬಭಮ") NASAL_CLASS[c] = "m";

/** Kannada digits. The recognizer returns these for spoken numbers. */
const DIGITS: Record<string, string> = {
  "೦": "0",
  "೧": "1",
  "೨": "2",
  "೩": "3",
  "೪": "4",
  "೫": "5",
  "೬": "6",
  "೭": "7",
  "೮": "8",
  "೯": "9",
};

/** True if the string contains any Kannada letter at all. */
export function hasKannada(s: string): boolean {
  return /[ಀ-೿]/.test(s);
}

/**
 * Transliterate Kannada script to Latin, leaving everything else alone.
 *
 * Returns the input unchanged when there is no Kannada in it, so callers
 * can hand it a code-switched line without checking first.
 */
export function toLatin(input: string): string {
  if (!input || !hasKannada(input)) return input;
  const s = input.normalize("NFC");
  let out = "";

  for (let i = 0; i < s.length; i++) {
    const ch = s[i];

    if (JOINERS.test(ch) || ch === LENGTH || ch === AI_LENGTH) continue;

    if (DIGITS[ch]) {
      out += DIGITS[ch];
      continue;
    }

    if (VOWELS[ch]) {
      out += VOWELS[ch];
      continue;
    }

    if (ch === ANUSVARA) {
      // Look past joiners for the consonant this dot is leaning on.
      let j = i + 1;
      while (j < s.length && JOINERS.test(s[j])) j++;
      out += NASAL_CLASS[s[j]] ?? "ṁ";
      continue;
    }

    if (ch === VISARGA) {
      out += "ḥ";
      continue;
    }

    const base = CONSONANTS[ch];
    if (!base) {
      // Latin, punctuation, spaces, and any Kannada mark we do not model.
      out += ch;
      continue;
    }

    out += base;

    // What follows decides the vowel: a sign, a virama (none), or the
    // inherent "a".
    let j = i + 1;
    while (j < s.length && JOINERS.test(s[j])) j++;
    const next = s[j];

    if (next === VIRAMA) {
      i = j; // consumed; no vowel
    } else if (next && SIGNS[next]) {
      let vowel = SIGNS[next];
      // ೆ + ೕ and ೆ + ೖ spell the long forms in some input methods.
      const after = s[j + 1];
      if (after === LENGTH && vowel === "e") vowel = "ē";
      else if (after === LENGTH && vowel === "o") vowel = "ō";
      else if (after === AI_LENGTH && vowel === "e") vowel = "ai";
      out += vowel;
      i = j;
    } else {
      out += "a";
    }
  }

  return out;
}

/**
 * The script and its reading, for showing both at once.
 *
 * Returns null for the Latin half when the text had no Kannada in it,
 * so a caller can skip the parenthesis rather than print the same string
 * twice.
 */
export function withLatin(text: string): { native: string; latin: string | null } {
  if (!hasKannada(text)) return { native: text, latin: null };
  return { native: text, latin: toLatin(text) };
}
