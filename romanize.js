// Write lyrics in English letters ("Hinglish" style), for songs whose lyrics only exist in
// their own script: Hindi/Marathi (Devanagari), Punjabi (Gurmukhi), Bengali, Gujarati, Odia,
// Tamil, Telugu, Kannada, Malayalam, Korean (Hangul), Japanese kana, Russian and Greek.
// It aims for how people casually type these songs ("tere bina", "dil diyan gallan"), not a
// scholarly transliteration. Chinese characters, Japanese kanji, Arabic/Urdu and Thai can't be
// spelled out without a dictionary, so lyrics in those scripts are left as they are.

// ---------------------------------------------------------------- telling scripts apart
const SCRIPTS = [
  ['devanagari', 0x0900, 0x097f], ['bengali', 0x0980, 0x09ff], ['gurmukhi', 0x0a00, 0x0a7f], ['gujarati', 0x0a80, 0x0aff],
  ['oriya', 0x0b00, 0x0b7f], ['tamil', 0x0b80, 0x0bff], ['telugu', 0x0c00, 0x0c7f], ['kannada', 0x0c80, 0x0cff],
  ['malayalam', 0x0d00, 0x0d7f], ['thai', 0x0e00, 0x0e7f], ['greek', 0x0370, 0x03ff], ['cyrillic', 0x0400, 0x04ff],
  ['arabic', 0x0600, 0x06ff], ['arabic', 0x0750, 0x077f], ['arabic', 0xfb50, 0xfdff], ['arabic', 0xfe70, 0xfeff],
  ['hangul', 0xac00, 0xd7a3], ['hangul', 0x1100, 0x11ff], ['hangul', 0x3130, 0x318f],
  ['kana', 0x3040, 0x30ff], ['kana', 0x31f0, 0x31ff], ['kana', 0xff66, 0xff9f], ['han', 0x4e00, 0x9fff], ['han', 0x3400, 0x4dbf],
];
export function scriptOf(ch) {
  const c = ch.codePointAt(0);
  if ((c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || (c >= 0xc0 && c <= 0x24f) || (c >= 0x1e00 && c <= 0x1eff)) return 'latin';
  for (const [name, lo, hi] of SCRIPTS) if (c >= lo && c <= hi) return name;
  return null; // digits, punctuation, spaces, emoji...
}

// How many letters of each script a text has, e.g. { latin: 120, devanagari: 4 }.
export function scriptCounts(text) {
  const n = {};
  for (const ch of String(text || '')) { const s = scriptOf(ch); if (s) n[s] = (n[s] || 0) + 1; }
  return n;
}

// The script a text is mostly written in: "latin", or the main other script if it has a fair
// share of the letters (so English lyrics with a few Punjabi words still count as English).
export function mainScript(text) {
  const n = scriptCounts(text);
  const total = Object.values(n).reduce((x, y) => x + y, 0);
  if (!total) return 'latin';
  if (n.kana) { n.japanese = n.kana + (n.han || 0); delete n.kana; delete n.han; } // Japanese mixes kana and kanji
  const [best, count] = Object.entries(n).filter(([k]) => k !== 'latin').sort((x, y) => y[1] - x[1])[0] || [];
  return best && count / total >= 0.3 ? best : 'latin';
}

// The share of a text's letters written in one script (0 to 1).
export function scriptShare(text, script) {
  const n = scriptCounts(text);
  const total = Object.values(n).reduce((x, y) => x + y, 0);
  return total ? (n[script] || 0) / total : 0;
}

// Punjabi (Gurmukhi) -> Hindi (Devanagari). Both follow the same layout, so it's letter for
// letter, apart from a few Gurmukhi-only signs. Used for Hindi film songs whose lyrics mix
// the two scripts, so they read in one.
const GUR_VOWEL_CARRIER = { 0x72: { '': 'इ', 'ਿ': 'इ', 'ੀ': 'ई', 'ੇ': 'ए', 'ੈ': 'ऐ' }, 0x73: { '': 'उ', 'ੁ': 'उ', 'ੂ': 'ऊ', 'ੋ': 'ओ', 'ੌ': 'औ' } };
export function gurmukhiToDevanagari(text) {
  const chars = [...String(text || '')];
  let out = '';
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i].codePointAt(0);
    if (c < 0x0a00 || c > 0x0a7f) { out += chars[i]; continue; }
    const o = c - 0x0a00;
    if (o === 0x70) out += 'ं'; // tippi: a nasal, like anusvara
    else if (o === 0x71) { // addak doubles the next consonant: ਗੱਲ -> गल्ल
      const n = chars[i + 1]?.codePointAt(0);
      if (n >= 0x0a15 && n <= 0x0a39) out += String.fromCodePoint(n - 0x100) + '्';
    } else if (GUR_VOWEL_CARRIER[o]) {
      const sign = GUR_VOWEL_CARRIER[o][chars[i + 1]];
      if (sign && chars[i + 1]) { out += sign; i++; } else out += GUR_VOWEL_CARRIER[o][''];
    } else out += String.fromCodePoint(c - 0x100);
  }
  return out;
}

// Scripts we can spell out fully. Japanese only counts when it's (nearly) all kana.
export function canRomanize(text) {
  const n = scriptCounts(text);
  return !n.arabic && !n.thai && (n.han || 0) <= 2 && Object.keys(n).some((k) => k !== 'latin');
}

// ---------------------------------------------------------------- Indian scripts
// All nine Indian script blocks share one layout (inherited from ISCII), so one table covers
// them: the same offset is the same sound in every script.
const INDIC_BASE = { devanagari: 0x0900, bengali: 0x0980, gurmukhi: 0x0a00, gujarati: 0x0a80, oriya: 0x0b00, tamil: 0x0b80, telugu: 0x0c00, kannada: 0x0c80, malayalam: 0x0d00 };
// Northern languages drop the silent "a" at the end of words (कल -> kal, not kala).
const DROPS_SCHWA = new Set(['devanagari', 'gurmukhi', 'bengali', 'gujarati', 'oriya']);
const VOWELS = { 0x05: 'a', 0x06: 'aa', 0x07: 'i', 0x08: 'ee', 0x09: 'u', 0x0a: 'oo', 0x0b: 'ri', 0x0c: 'li', 0x0d: 'e', 0x0e: 'e', 0x0f: 'e', 0x10: 'ai', 0x11: 'o', 0x12: 'o', 0x13: 'o', 0x14: 'au', 0x60: 'ri', 0x61: 'li' };
const MATRAS = { 0x3e: 'aa', 0x3f: 'i', 0x40: 'ee', 0x41: 'u', 0x42: 'oo', 0x43: 'ri', 0x44: 'ri', 0x45: 'e', 0x46: 'e', 0x47: 'e', 0x48: 'ai', 0x49: 'o', 0x4a: 'o', 0x4b: 'o', 0x4c: 'au', 0x62: 'li', 0x63: 'li', 0x55: '', 0x56: 'ai', 0x57: 'au' };
const CONS = {
  0x15: 'k', 0x16: 'kh', 0x17: 'g', 0x18: 'gh', 0x19: 'n', 0x1a: 'ch', 0x1b: 'chh', 0x1c: 'j', 0x1d: 'jh', 0x1e: 'n',
  0x1f: 't', 0x20: 'th', 0x21: 'd', 0x22: 'dh', 0x23: 'n', 0x24: 't', 0x25: 'th', 0x26: 'd', 0x27: 'dh', 0x28: 'n', 0x29: 'n',
  0x2a: 'p', 0x2b: 'ph', 0x2c: 'b', 0x2d: 'bh', 0x2e: 'm', 0x2f: 'y', 0x30: 'r', 0x31: 'r', 0x32: 'l', 0x33: 'l', 0x34: 'zh',
  0x35: 'v', 0x36: 'sh', 0x37: 'sh', 0x38: 's', 0x39: 'h',
  0x58: 'q', 0x59: 'kh', 0x5a: 'gh', 0x5b: 'z', 0x5c: 'd', 0x5d: 'dh', 0x5e: 'f', 0x5f: 'y',
};
// A dot (nukta) under a letter makes it a Persian/Urdu sound: क़ q, ख़ kh, ग़ gh, ज़ z, फ़ f, ड़ d.
const NUKTA = { k: 'q', j: 'z', ph: 'f', g: 'g', dh: 'dh', d: 'd' };
const VIRAMA = 0x4d, NUKTA_MARK = 0x3c;
// Malayalam "chillu" letters: consonants that end a syllable on their own.
const CHILLU = { 0x7a: 'n', 0x7b: 'n', 0x7c: 'r', 0x7d: 'l', 0x7e: 'l', 0x7f: 'k' };

// Turns one word into a list of sounds: { c: consonant } and { v: vowel, inherent: bool }.
function indicSounds(word, base, script) {
  const out = [];
  const chars = [...word];
  let doubleNext = false; // Gurmukhi addak: doubles the next consonant (ਗੱਲ -> gall)
  for (let i = 0; i < chars.length; i++) {
    const o = chars[i].codePointAt(0) - base;
    const next = i + 1 < chars.length ? chars[i + 1].codePointAt(0) - base : -1;
    if (CONS[o] != null) {
      let c = CONS[o];
      if (script === 'tamil' && o === 0x1a) c = 's'; // Tamil ச: "solla", "seri"
      if (next === NUKTA_MARK) { c = NUKTA[c] ?? c; i++; }
      const after = i + 1 < chars.length ? chars[i + 1].codePointAt(0) - base : -1;
      if (doubleNext) { out.push({ c: c[0] === 'c' ? 'c' : c[0], o }); doubleNext = false; }
      out.push({ c, o });
      if (after === VIRAMA) { i++; continue; }
      if (MATRAS[after] != null) { out.push({ v: MATRAS[after] }); i++; continue; }
      out.push({ v: 'a', inherent: true });
    } else if (VOWELS[o] != null) {
      out.push({ v: VOWELS[o], own: true }); // a vowel letter of its own (not a sign on a consonant)
    } else if (script === 'gurmukhi' && (o === 0x72 || o === 0x73)) {
      // ੲ / ੳ carry a vowel sign; alone they're "i" / "u"
      if (MATRAS[next] != null) { out.push({ v: MATRAS[next], own: true }); i++; } else out.push({ v: o === 0x72 ? 'i' : 'u', own: true });
    } else if (MATRAS[o] != null) {
      out.push({ v: MATRAS[o] }); // a stray vowel sign
    } else if (o === 0x01 || o === 0x02 || (script === 'gurmukhi' && o === 0x70)) {
      out.push({ nasal: true }); // ँ ं ੰ: a nasal "n"
    } else if (o === 0x03) {
      out.push({ c: 'h' });
    } else if (script === 'gurmukhi' && o === 0x71) {
      doubleNext = true;
    } else if (script === 'malayalam' && CHILLU[o]) {
      out.push({ c: CHILLU[o] });
    } else if (o === 0x50) {
      out.push({ v: 'om' });
    } else if (o >= 0x66 && o <= 0x6f) {
      out.push({ raw: String(o - 0x66) });
    } else if (o === 0x64 || o === 0x65) {
      out.push({ raw: '.' });
    } else if (o === VIRAMA || o === NUKTA_MARK || o === 0x3d) {
      // nothing to say
    } else {
      out.push({ raw: chars[i] });
    }
  }
  return out;
}

// Hindi-style "schwa deletion": the silent "a" at the end of a word, and in the middle of
// V C a C V (धड़कन -> dhadkan, समझना -> samajhna).
function dropSchwas(s) {
  const isV = (x) => x && x.v != null;
  const isC = (x) => x && x.c != null;
  let last = s.length - 1;
  while (last >= 0 && s[last].raw != null) last--;
  if (last > 1 && s[last].inherent && isC(s[last - 1])) s[last].drop = true;
  for (let i = s.length - 2; i >= 2; i--) {
    const x = s[i];
    if (!x.inherent || x.drop) continue;
    const prevC = s[i - 1], prevV = s[i - 2], nextC = s[i + 1], nextV = s[i + 2];
    if (isC(prevC) && isV(prevV) && !prevV.drop && isC(nextC) && isV(nextV) && !nextV.drop) x.drop = true;
  }
}

// Everyday Hindi words people spell their own way, whatever the letters say.
const HINDI_WORDS = {
  'हम': 'hum', 'हमें': 'humein', 'हमको': 'humko', 'हमारा': 'humara', 'हमारी': 'humari', 'हमारे': 'humare', 'हमसे': 'humse', 'हमने': 'humne',
  'में': 'mein', 'मैं': 'main', 'है': 'hai', 'हैं': 'hain', 'हूँ': 'hoon', 'हूं': 'hoon', 'यूँ': 'yun', 'यूं': 'yun', 'क्यूँ': 'kyun', 'क्यों': 'kyun',
  'यह': 'yeh', 'वह': 'woh', 'वो': 'woh', 'रह': 'reh', 'कह': 'keh', 'नहीं': 'nahi', 'कहीं': 'kahin', 'वहीं': 'wahin', 'यहीं': 'yahin',
  'क्या': 'kya', 'अच्छा': 'achha', 'तुम्हें': 'tumhein', 'उन्हें': 'unhein', 'इन्हें': 'inhein', 'जहाँ': 'jahan', 'वहाँ': 'wahan', 'यहाँ': 'yahan', 'कहाँ': 'kahan',
};
const SOUTH = new Set(['tamil', 'telugu', 'kannada', 'malayalam']);

function indicWord(word, script) {
  if (script === 'devanagari' && HINDI_WORDS[word]) return HINDI_WORDS[word];
  const base = INDIC_BASE[script];
  const s = indicSounds(word, base, script);
  if (DROPS_SCHWA.has(script) && s.length > 2) dropSchwas(s);
  const spoken = (y) => y && (y.c != null || (y.v != null && !y.drop));
  const isVowel = (y) => y && y.v != null && !y.drop;

  if (script === 'tamil') {
    // Tamil writes k/g, t/d, p/b, ch/s/j with one letter each: the sound softens between
    // vowels and after n/m (காதல் kadhal, அழகா azhaga, எஞ்சாமி enjaami), but not when doubled.
    const SOFT = { 0x15: 'g', 0x1f: 'd', 0x24: 'dh', 0x2a: 'b' };
    const AFTER_NASAL = { 0x15: 'g', 0x1f: 'd', 0x24: 'd', 0x2a: 'b', 0x1a: 'j' };
    s.forEach((x, i) => {
      if (x.c == null) return;
      if (x.o === 0x24) x.c = 'th'; // த: "vaathi", "thalaivaa"
      const prev = s[i - 1], prev2 = s[i - 2];
      const doubled = (prev && prev.o === x.o) || (s[i + 1] && s[i + 1].o === x.o);
      if (doubled) return;
      if (prev && prev.c != null && /^[nm]/.test(prev.c) && AFTER_NASAL[x.o]) x.c = AFTER_NASAL[x.o];
      else if (isVowel(prev) && prev2 !== undefined && SOFT[x.o]) x.c = SOFT[x.o];
    });
  }

  let out = '';
  s.forEach((x, i) => {
    const next = s.slice(i + 1).find(spoken);
    if (x.raw != null) out += x.raw;
    else if (x.c != null) {
      // च्छ -> "chh" (achha), not "chchh"
      if (x.c === 'ch' && next?.c === 'chh') return;
      // a doubled two-letter sound is written once: வாத்தி vaathi, not vaaththi
      if (x.c.length > 1 && next?.o === x.o && next.c === x.c) return;
      out += script === 'bengali' && x.c === 's' ? 'sh' : x.c;
    } else if (x.nasal) {
      const atEnd = !next;
      if (atEnd && SOUTH.has(script)) out += 'm'; // Malayalam/Tamil "-am": മലയാളം malayalam
      else if (atEnd && out.endsWith('e') && script === 'devanagari') out += 'in'; // -एं: baatein
      else out += next?.c && /^[pbm]/.test(next.c) ? 'm' : 'n';
    } else if (x.v != null && !x.drop) {
      let v = x.v;
      if (script === 'bengali' && v === 'aa') v = 'a'; // Bengali: "ami tomake"
      // i/ee before another vowel letter glides: ਤੇਰੀਆਂ teriyan, ਸੋਹਣੀਏ sohniye, ਪਿਆਰ pyaar
      if ((v === 'i' || v === 'ee') && next?.own) { out += v === 'i' && x !== s[0] && out ? 'y' : 'iy'; return; }
      // a vowel letter right after another vowel: दुआओं duaon
      if (x.own && v === 'aa' && isVowel(s[i - 1])) v = 'a';
      // casual spelling: a long vowel at the end of a word is written short ("tera", "nahi", "kannazhaga")
      if (!next) v = { aa: 'a', ee: 'i', oo: 'u' }[v] || v;
      out += v;
    }
  });
  return out;
}

// ---------------------------------------------------------------- Korean
const H_INIT = ['g', 'kk', 'n', 'd', 'tt', 'r', 'm', 'b', 'pp', 's', 'ss', '', 'j', 'jj', 'ch', 'k', 't', 'p', 'h'];
const H_VOWEL = ['a', 'ae', 'ya', 'yae', 'eo', 'e', 'yeo', 'ye', 'o', 'wa', 'wae', 'oe', 'yo', 'u', 'wo', 'we', 'wi', 'yu', 'eu', 'ui', 'i'];
const H_FINAL = ['', 'k', 'k', 'k', 'n', 'n', 'n', 't', 'l', 'k', 'm', 'l', 'l', 'l', 'p', 'l', 'm', 'p', 'p', 't', 't', 'ng', 't', 't', 'k', 't', 'p', 't'];
// The sound a final consonant makes when the next syllable starts with a vowel (사랑이 -> sarangi).
const H_LINK = ['', 'g', 'kk', 'ks', 'n', 'nj', 'nh', 'd', 'r', 'lg', 'lm', 'lb', 'ls', 'lt', 'lp', 'lh', 'm', 'b', 'bs', 's', 'ss', 'ng', 'j', 'ch', 'k', 't', 'p', 'h'];
function hangul(text) {
  const chars = [...text];
  let out = '';
  chars.forEach((ch, i) => {
    const c = ch.codePointAt(0) - 0xac00;
    if (c < 0 || c > 11171) { out += ch; return; }
    const init = Math.floor(c / 588), vowel = Math.floor((c % 588) / 28), fin = c % 28;
    const n = chars[i + 1] ? chars[i + 1].codePointAt(0) - 0xac00 : -1;
    const nextSilent = n >= 0 && n <= 11171 && Math.floor(n / 588) === 11;
    out += H_INIT[init] + H_VOWEL[vowel] + (nextSilent ? H_LINK[fin] : H_FINAL[fin]);
  });
  return out;
}

// ---------------------------------------------------------------- Japanese kana
const KANA = 'あa いi うu えe おo かka きki くku けke こko さsa しshi すsu せse そso たta ちchi つtsu てte とto なna にni ぬnu ねne のno はha ひhi ふfu へhe ほho まma みmi むmu めme もmo やya ゆyu よyo らra りri るru れre ろro わwa ゐi ゑe をo んn がga ぎgi ぐgu げge ごgo ざza じji ずzu ぜze ぞzo だda ぢji づzu でde どdo ばba びbi ぶbu べbe ぼbo ぱpa ぴpi ぷpu ぺpe ぽpo ぁa ぃi ぅu ぇe ぉo ゔvu';
const KANA_MAP = {};
for (const pair of KANA.split(' ')) {
  const [k, ...r] = [...pair];
  KANA_MAP[k] = r.join('');
  KANA_MAP[String.fromCodePoint(k.codePointAt(0) + 0x60)] = r.join(''); // the katakana twin
}
const SMALL_Y = { 'ゃ': 'ya', 'ゅ': 'yu', 'ょ': 'yo', 'ャ': 'ya', 'ュ': 'yu', 'ョ': 'yo' };
function kana(text) {
  const chars = [...text];
  let out = '', dbl = false;
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch === 'っ' || ch === 'ッ') { dbl = true; continue; }
    if (ch === 'ー') { out += out.slice(-1).match(/[aeiou]/) ? out.slice(-1) : ''; continue; }
    if (ch === '、') { out += ','; continue; }
    if (ch === '。') { out += '.'; continue; }
    if (ch === '・' || ch === '　') { out += ' '; continue; }
    // a small vowel changes the one before it: ディ di, ファ fa, ウィ wi
    if ('ぁぃぅぇぉァィゥェォ'.includes(ch) && /[aeiou]$/.test(out)) {
      const v = KANA_MAP[ch];
      out = out.endsWith('u') && /(f|ts|w|v)u$/.test(out) ? out.slice(0, -1) + v : out.endsWith('e') && /(d|t)e$/.test(out) ? out.slice(0, -1) + v : out.endsWith('u') && /(?:^|[^a-z])u$|[aeio]u$/.test(out) ? out.slice(0, -1) + 'w' + v : out + v;
      continue;
    }
    let r = KANA_MAP[ch];
    if (r == null) { out += ch; continue; }
    if (SMALL_Y[chars[i + 1]]) { // きゃ kya, しゅ shu, ちょ cho
      const y = SMALL_Y[chars[++i]];
      r = /^(sh|ch|j)/.test(r) ? r.slice(0, -1) + y.slice(1) : r.slice(0, -1) + y;
    }
    if (dbl) { out += r.startsWith('ch') ? 't' : r[0]; dbl = false; }
    out += r;
  }
  return out;
}

// ---------------------------------------------------------------- Cyrillic and Greek
const CYR = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya', і: 'i', ї: 'yi', є: 'ye', ґ: 'g' };
const GRK = { α: 'a', ά: 'a', β: 'v', γ: 'g', δ: 'd', ε: 'e', έ: 'e', ζ: 'z', η: 'i', ή: 'i', θ: 'th', ι: 'i', ί: 'i', ϊ: 'i', κ: 'k', λ: 'l', μ: 'm', ν: 'n', ξ: 'x', ο: 'o', ό: 'o', π: 'p', ρ: 'r', σ: 's', ς: 's', τ: 't', υ: 'y', ύ: 'y', φ: 'f', χ: 'ch', ψ: 'ps', ω: 'o', ώ: 'o' };
function byTable(text, table) {
  let out = '';
  for (const ch of text) {
    const low = ch.toLowerCase();
    const r = table[low];
    if (r == null) { out += ch; continue; }
    out += ch !== low && r ? r[0].toUpperCase() + r.slice(1) : r;
  }
  return out;
}

// ---------------------------------------------------------------- putting it together
// One line of lyrics -> English letters. Latin text, numbers and punctuation pass through.
export function romanizeLine(line) {
  let out = '';
  // split into runs of the same script so "Baby ਤੂੰ ਮੇਰੀ" keeps "Baby" untouched
  const runs = [];
  for (const ch of String(line || '')) {
    const s = scriptOf(ch) || (/\s/.test(ch) ? 'space' : 'other');
    const last = runs[runs.length - 1];
    // vowel signs and the virama sit inside their script's block, so a word stays one run;
    // zero-width joiners (used in Malayalam/Bengali) stay with the word too
    if (last && (last.s === s || (ch === '‍' || ch === '‌'))) last.t += ch;
    else runs.push({ s, t: ch });
  }
  for (const { s, t } of runs) {
    if (INDIC_BASE[s] != null) out += indicWord(t.replace(/[‌‍]/g, ''), s);
    else if (s === 'hangul') out += hangul(t);
    else if (s === 'kana') out += kana(t);
    else if (s === 'cyrillic') out += byTable(t, CYR);
    else if (s === 'greek') out += byTable(t, GRK);
    else out += t;
  }
  // Start each line with a capital, like the English-letters lyrics people write by hand.
  return out.replace(/^(\s*)([a-z])/, (m, sp, c) => sp + c.toUpperCase());
}

export const romanizeText = (text) => String(text || '').split('\n').map(romanizeLine).join('\n');
