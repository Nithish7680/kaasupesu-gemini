// Text understanding for KaasuPesu: amounts, dates, contacts, yes/no answers and the buyer's intent.
// Works on Roman-script text (typed input and the browser's en-IN speech). The keyed path's model output
// is re-checked with these same functions, so code always has the last word.
import { HINDI_DAYS, TAMIL_DAYS, amountWords } from './lines.js';

export const INTENTS = Object.freeze(['promised', 'vague', 'paid', 'dispute', 'call_later', 'wrong_person', 'refused', 'unclear']);
// The answers that are not a date, which the live call records with record_outcome. A promise has its own tool.
export const OUTCOME_INTENTS = Object.freeze(['paid', 'refused', 'dispute', 'call_later', 'wrong_person', 'vague']);

const DAY_MS = 86_400_000;

export function normalise(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/₹/g, ' rs ')
    .replace(/(\d),(?=\d)/g, '$1') // 40,000 -> 40000
    .replace(/[^a-z0-9.\s]/g, ' ') // hyphens, apostrophes and non-Roman letters become spaces
    .replace(/\.(?!\d)/g, ' ') // keep decimal points only
    .replace(/\s+/g, ' ')
    .trim();
}

// --- Amounts --------------------------------------------------------------------------------------

const EN_SMALL = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const EN_TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const HI_NUMBERS = {
  ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, chhe: 6, saat: 7, aath: 8, nau: 9,
  das: 10, gyarah: 11, barah: 12, terah: 13, chaudah: 14, pandrah: 15, solah: 16, satrah: 17, atharah: 18,
  unnees: 19, bees: 20, pachchees: 25, pachees: 25, tees: 30, chaalees: 40, chalees: 40, chalis: 40, chaalis: 40,
  pachaas: 50, pachas: 50, saath: 60, sattar: 70, assi: 80, nabbe: 90,
};
const TA_THOUSANDS = {
  pathaayiram: 10000, padhaayiram: 10000, padhinaalaayiram: 14000, irupathaayiram: 20000, irubathaayiram: 20000,
  muppathaayiram: 30000, naarpadhaayiram: 40000, naarpathaayiram: 40000, narpathayiram: 40000,
  aimbathaayiram: 50000, ambathaayiram: 50000, arubathaayiram: 60000, ezhubathaayiram: 70000,
  embathaayiram: 80000, enbathaayiram: 80000, thonnooraayiram: 90000,
};
const UNIT = '(crores?|cr|kodi|karod|karor|k|thousand|hazaa?r|a?ayiram|lakhs?|lac|laksham)';
const SOUND_ALIKE = { 14: 40, 15: 50, 16: 60, 17: 70, 18: 80, 19: 90, 40: 14, 50: 15, 60: 16, 70: 17, 80: 18, 90: 19 };

const alternation = (words) => Object.keys(words).sort((a, b) => b.length - a.length).join('|');
const CRORE = /^(crores?|cr|kodi|karod|karor)$/;
const unitValue = (unit) => {
  if (CRORE.test(unit)) return 10_000_000;
  return unit.startsWith('l') ? 100_000 : 1000;
};
const isYear = (n) => n >= 1990 && n <= 2099;

function toAmount(value, kind) {
  const rounded = Math.round(value);
  return rounded > 0 && rounded < 1e9 ? { value: rounded, kind } : null;
}

const TA_NUMBERS = { oru: 1, rendu: 2 };
const WORD_NUMBERS = { ...EN_SMALL, ...EN_TENS, ...HI_NUMBERS, ...TA_NUMBERS };
const hasMonth = (t) => new RegExp(`\\b${MONTH}\\b`).test(t);

// Spoken numbers become digits, so "one lakh fifty thousand" and "ek lakh pachaas hazaar" both read as
// "1 lakh 50 thousand", and the <number> <unit> pairs are added up (see unitTotal).
function wordsToDigits(t) {
  return t
    .replace(new RegExp(`\\b(${alternation(TA_THOUSANDS)})\\b`, 'g'), (word) => `${TA_THOUSANDS[word] / 1000} thousand`)
    .replace(new RegExp(`\\b(${alternation(EN_TENS)})\\s(${alternation(EN_SMALL)})\\b`, 'g'), (_, tens, unit) => String(EN_TENS[tens] + EN_SMALL[unit]))
    .replace(new RegExp(`\\b(${alternation(WORD_NUMBERS)})\\b`, 'g'), (word) => String(WORD_NUMBERS[word]));
}

// Units must fall, as in "2 crore 50 lakh". A unit that does not fall starts a new amount, so an amount said twice
// ("one crore ... one CR") or corrected ("forty thousand illa, fourteen thousand") reads as the amount said last.
function unitTotal(t) {
  const pairs = [...t.matchAll(new RegExp(`\\b(\\d+(?:\\.\\d+)?)\\s?${UNIT}\\b`, 'g'))]
    .map((m) => ({ unit: unitValue(m[2]), value: Number(m[1]) * unitValue(m[2]) }));
  if (!pairs.length) return null;
  const start = pairs.findLastIndex((pair, i) => i > 0 && pair.unit >= pairs[i - 1].unit);
  return pairs.slice(Math.max(start, 0)).reduce((sum, pair) => sum + pair.value, 0);
}

export function parseAmount(text) {
  const t = normalise(text);
  const spoken = wordsToDigits(t);
  const total = unitTotal(spoken);
  if (total) return toAmount(total, spoken === t ? 'digits' : 'words');
  const withCurrency = t.match(/\b(?:rs|rupees?|inr)\s?(\d+(?:\.\d+)?)\b/)
    ?? t.match(/\b(\d+(?:\.\d+)?)\s?(?:rs|rupees?|rupaye|roobaai)\b/);
  if (withCurrency) return toAmount(Number(withCurrency[1]), 'digits');
  // A four-digit 1990-2099 number is a year only when a month is named too ("October 12 2026 bill 40000").
  const skipYears = hasMonth(t);
  const bare = [...t.matchAll(/\b(\d{4,9})\b/g)].map((m) => Number(m[1])).find((n) => !(skipYears && isYear(n)));
  return bare ? toAmount(bare, 'digits') : null;
}

// 40,000 and 14,000 sound alike when heard; so do 15/50 up to 19/90 thousand.
export function soundAlike(amount) {
  if (!Number.isInteger(amount) || amount % 1000 !== 0) return null;
  const other = SOUND_ALIKE[amount / 1000];
  return other ? other * 1000 : null;
}

// Which of the offered amounts did the owner pick? "forty", "40", "forty thousand" or "₹40,000".
export function matchChoice(text, options) {
  const tokens = normalise(text).split(' ');
  const said = parseAmount(text)?.value;
  const hits = options.filter((value) => said === value
    || tokens.includes(amountWords(value).split(' ')[0])
    || tokens.includes(String(value / 1000)));
  return hits.length === 1 ? hits[0] : null;
}

// --- Dates ----------------------------------------------------------------------------------------

const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const MONTH_KEYS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const ORDINAL = '(?:st|nd|rd|th)?';
const DAY_WORD = '(?:aam\\s|am\\s)?(?:thethi|thedhi|tethi|theti|tareekh|tarikh|tarik|tareek|tarekh|date)';
const RELATIVE = [
  [/\b(?:day after tomorrow|parson|nalaannaikku|naalaannaikku|nalannaikku|naalannaikku|nalanaikku)\b/, 2],
  [/\b(?:tomorrow|kal tak|naalaikku|naalai)\b/, 1],
  [/\bkal\s(?:ki\s)?(?:tareekh\s)?tak\b/, 1], // "kal tareekh tak", "kal ki tareekh tak": by tomorrow
  // Hindi "kal" is yesterday or tomorrow: with a future verb it is tomorrow ("kal de dunga"), never "kal hi kar diya".
  [/\bkal\b(?=.*\b(?:dunga|dungi|denge|karenge|kar dunga|kar denge|de dunga|de denge|bhej dunga|bhej denge)\b)/, 1],
  [/\b(?:today|aaj|indru|inniku|inniki|innaikku|innikku|innaiku)\b/, 0],
  [/\b(?:yesterday|nethu|neththu)\b/, -1],
];
const monthNumber = (word) => MONTH_KEYS.indexOf(word.slice(0, 3)) + 1;

const YEAR = '(?:\\s(20\\d{2}))?';
const withYear = (expr, year) => (year ? { ...expr, year: Number(year) } : expr);

export function parseDateExpr(text) {
  const t = normalise(text);
  const dayFirst = t.match(new RegExp(`\\b(\\d{1,2})${ORDINAL}\\s(?:of\\s)?${MONTH}${YEAR}\\b`));
  if (dayFirst) return withYear({ day: Number(dayFirst[1]), month: monthNumber(dayFirst[2]) }, dayFirst[3]);
  const monthFirst = t.match(new RegExp(`\\b${MONTH}\\s(\\d{1,2})${ORDINAL}${YEAR}\\b`));
  if (monthFirst) return withYear({ day: Number(monthFirst[2]), month: monthNumber(monthFirst[1]) }, monthFirst[3]);
  const dayOnly = t.match(new RegExp(`\\b(\\d{1,2})${ORDINAL}\\s${DAY_WORD}\\b`))
    ?? t.match(/\b(\d{1,2})\s(?:kulla|kkulla|ku|kku|tak|ko)\b/)
    ?? t.match(/\b(\d{1,2})(?:st|nd|rd|th)\b/);
  if (dayOnly) return { day: Number(dayOnly[1]), month: null };
  const relative = RELATIVE.find(([pattern]) => pattern.test(t));
  return relative ? { offset: relative[1] } : null;
}

const parseIso = (iso) => { const [y, m, d] = iso.split('-').map(Number); return { y, m, d }; };
const toIso = ({ y, m, d }) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const isValid = ({ y, m, d }) => m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m);
const shiftMonth = ({ y, m }, step) => { const i = y * 12 + (m - 1) + step; return { y: Math.floor(i / 12), m: (i % 12) + 1 }; };
const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

function resolveWithMonth(expr, today, direction) {
  const now = parseIso(today);
  if (expr.year) {
    // A said year is kept. A bill date after today, or a promise before it, can't be right, so it is asked again.
    const said = { y: expr.year, m: expr.month, d: expr.day };
    const wrongWay = direction === 'past' ? toIso(said) > today : toIso(said) < today;
    return isValid(said) && !wrongWay ? toIso(said) : null;
  }
  const sameYear = { y: now.y, m: expr.month, d: expr.day };
  const iso = toIso(sameYear);
  const shift = (direction === 'past' && iso > today) ? -1 : (direction === 'future' && iso < today) ? 1 : 0;
  const candidate = { ...sameYear, y: now.y + shift };
  return isValid(candidate) ? toIso(candidate) : null;
}

function resolveDayOnly(expr, today, direction) {
  const now = parseIso(today);
  const step = direction === 'past' ? -1 : 1;
  const outside = direction === 'past' ? expr.day > now.d : expr.day < now.d;
  let month = outside ? shiftMonth(now, step) : { y: now.y, m: now.m };
  for (let tries = 0; tries < 3; tries += 1) {
    if (isValid({ ...month, d: expr.day })) return toIso({ ...month, d: expr.day });
    month = shiftMonth(month, step); // e.g. "31" in a 30-day month moves one more month the same way
  }
  return null;
}

// Bill dates resolve to the most recent past date ('past'); promised dates to the next future one ('future').
export function resolveDate(expr, today, direction) {
  if (!expr) return null;
  if (expr.offset !== undefined) {
    const wrongWay = direction === 'past' ? expr.offset > 0 : expr.offset < 0;
    return wrongWay ? null : addDays(today, expr.offset);
  }
  return expr.month ? resolveWithMonth(expr, today, direction) : resolveDayOnly(expr, today, direction);
}

export const findDate = (text, today, direction) => resolveDate(parseDateExpr(text), today, direction);
export const daysBetween = (fromIso, toIsoDate) => Math.round(
  (Date.parse(`${toIsoDate}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / DAY_MS,
);

// --- Contacts, numbers, languages -----------------------------------------------------------------

// The contact named last wins: "Ramesh illa, John-ku" means John.
export function findContact(text, contacts) {
  const t = ` ${normalise(text)} `;
  const named = contacts
    .flatMap((contact) => contact.aliases.map((alias) => ({ contact, at: t.lastIndexOf(` ${alias} `) })))
    .filter((mention) => mention.at >= 0);
  return named.length ? named.reduce((last, mention) => (mention.at > last.at ? mention : last)).contact : null;
}

const BUSINESS = /\b([a-z]+)\s(traders|trading|garments|stores|textiles|fabrics|mills?|enterprises|exports|agencies|industries|retail)\b/g;
const titleCase = (text) => text.replace(/\b[a-z]/g, (c) => c.toUpperCase());

export function findUnknownBusiness(text, ownerBusiness = '') {
  const own = normalise(ownerBusiness);
  const match = [...normalise(text).matchAll(BUSINESS)].map((m) => `${m[1]} ${m[2]}`).find((name) => name !== own);
  return match ? titleCase(match) : null;
}

const LANGUAGE_WORDS = { hindi: 'hi', tamil: 'ta', english: 'en' };
const NATIVE_LANGUAGE_WORDS = [
  ['ஹிந்தி', 'hi'], ['இந்தி', 'hi'], ['हिंदी', 'hi'], ['हिन्दी', 'hi'], ['தமிழ்', 'ta'], ['तमिल', 'ta'],
  ['இங்கிலீஷ்', 'en'], ['ஆங்கில', 'en'], ['इंग्लिश', 'en'], ['अंग्रेज़ी', 'en'], ['अंग्रेजी', 'en'],
];

// A Tamil case ending may be joined on with no hyphen: "tamila" and "tamilla" (Tamil-la), "tamilil", "hindiyil".
const LANGUAGE_NAME = /\b(hindi|tamil|english)(?:a|e|la|le|lla|lle|il|ile|yil|yile)?\b/g;

// The language named last wins, as with contacts ("English illa, Hindi-la"); Tamil-script and Devanagari names count.
export function findLanguage(text) {
  const roman = [...normalise(text).matchAll(LANGUAGE_NAME)].at(-1);
  if (roman) return LANGUAGE_WORDS[roman[1]];
  const raw = String(text ?? '');
  const [native] = NATIVE_LANGUAGE_WORDS.map(([word, code]) => ({ at: raw.lastIndexOf(word), code }))
    .filter(({ at }) => at >= 0).sort((a, b) => b.at - a.at);
  return native?.code ?? null;
}

export const digitsIn = (text) => String(text ?? '').replace(/\D/g, '');
export const groupDigits = (digits) => digits.match(/.{1,5}/g).join(' ');

// A 10-digit Indian mobile number, with or without +91 and a space in the middle ("98765 43210").
const PHONE = /(?<!\d)(?:\+?91[\s-]*)?(\d{5})[\s-]?(\d{5})(?!\d)/;
export function findPhone(text) {
  const match = String(text ?? '').match(PHONE);
  return match ? `${match[1]}${match[2]}` : null;
}

// A number said with the note is the new contact's phone, and is taken out before the amount and the date are read.
export function extractOwnerNote(text, contacts, today, ownerBusiness = '') {
  const contact = findContact(text, contacts);
  const phone = findPhone(text);
  const rest = phone ? String(text).replace(PHONE, ' ') : text;
  return {
    contactId: contact?.id ?? null,
    unknownName: contact ? null : findUnknownBusiness(text, ownerBusiness),
    unknownBusiness: null,
    phone,
    amount: parseAmount(rest)?.value ?? null,
    billDate: findDate(rest, today, 'past'),
    language: findLanguage(text),
  };
}

// --- Yes / no -------------------------------------------------------------------------------------

// Any negation wins: a missed yes costs one re-ask, a false yes sends a bill or starts a call.
// "don't", "can't" and "won't" normalise to "don t", "can t" and "won t", so a lone "t" is a negation.
const NO_WORDS = new Set([
  'illa', 'illai', 'vendaam', 'vendam', 'venaam', 'no', 'nope', 'not', 'never', 'nahi', 'nahin', 'mat', 'cancel',
  'wrong', 'thappu', 'galat', 'stop', 'wait', 'later', 'baad', 'ruko', 'aprom', 'appuram', 'neither',
  'dont', 'cant', 'cannot', 'wont', 't',
]);
const YES_WORDS = new Set([
  'aamaa', 'aama', 'aamaam', 'aamam', 'seri', 'sari', 'ok', 'okay', 'pannu', 'pannunga', 'yes', 'haan', 'han', 'ha', 'ji',
  'sure', 'correct', 'theek', 'thik', 'bhej', 'bhejo', 'send', 'anuppu', 'anuppunga', 'confirm', 'done',
]);

// Speech-to-text may write Tamil in Tamil script and Hindi in Devanagari, so these words are matched as written. The no
// list mirrors the Roman one (no, later, wait, wrong, cancel, stop). "ना" is left out on purpose: in "भेज दो ना"
// it softens a yes.
const NATIVE_NO_WORDS = new Set([
  'இல்ல', 'இல்லை', 'வேண்டாம்', 'வேணாம்', 'வேணா', 'அப்புறம்', 'அப்பறம்', 'பிறகு', 'தப்பு', 'முடியாது', 'நோ',
  'கேன்சல்', 'ஸ்டாப்', 'வெயிட்',
  'नहीं', 'नही', 'मत', 'बाद', 'रुको', 'रुकिए', 'रुकें', 'गलत', 'ग़लत', 'नो', 'कैंसल', 'स्टॉप', 'वेट',
]);
// Speech-to-text may also write the owner's Tamil "aamaa" and "pannu" in Devanagari ("आमा कल बना" for "aamaa, call pannu",
// and "कल्पना", twice in rehearsals, for "call pannu").
const NATIVE_YES_WORDS = new Set([
  'ஆமா', 'ஆமாம்', 'சரி', 'பண்ணு', 'பண்ணுங்க', 'அனுப்புங்க', 'हाँ', 'हां', 'जी', 'ठीक', 'भेज', 'भेजो', 'भेजिए',
  'आमा', 'आमां', 'आम्मा', 'आमाम', 'पन्नु', 'पण्णु', 'कल्पना',
]);
// Tamil "do it" in any form ("பண்ணுவியா?", "பண்ணட்டுமா?"); the negative forms ("பண்ணாதே", "பண்ணல") start differently.
const NATIVE_YES_PREFIXES = ['பண்ணு', 'பண்ணட்டு'];
const nativeWords = (text) => String(text ?? '').split(/[^\p{L}\p{M}]+/u);
const isNativeYes = (w) => NATIVE_YES_WORDS.has(w) || NATIVE_YES_PREFIXES.some((prefix) => w.startsWith(prefix));

export function classifyConfirm(text) {
  const words = normalise(text).split(' ');
  const native = nativeWords(text);
  if (words.some((w) => NO_WORDS.has(w)) || native.some((w) => NATIVE_NO_WORDS.has(w))) return 'no';
  if (words.some((w) => YES_WORDS.has(w)) || native.some(isNativeYes)) return 'yes';
  return 'unclear';
}

// --- The buyer's intent (keyless path, and the fallback when the model fails) ---------------------

const REPLY = {
  wrongPerson: /\b(accounts? (?:mein|me|la|le|il) (?:nahi|nahin|illa)|naan accounts? (?:\w+ )?illa|accounts paakaradhu illa|wrong (?:person|number)|galat (?:number|aadmi)|not the right person|don t handle|do not handle)\b/,
  paid: /\b(already paid|paid already|already pay|payment (?:kal hi |aaj hi |already |to )?(?:kar diya|kar di|ho gaya|ho gayi|done|bhej diya)|kar diya|pannitt?en|pannittom|anuppitt?en|utr|transfer (?:kar diya|ho gaya|done))\b/,
  dispute: /\b(defect\w*|kharab|damag\w*|galat bill|wrong bill|bill galat|quality|short supply|kam aaya|return|complaint|prachanai)\b/,
  callLater: /\b(meeting|busy|call back|call (?:me )?later|later call|call karo|call karna|call pannunga|baad (?:mein|me) call|abhi nahi|free illa)\b/,
  vague: /\b(agle hafte|next week|jaldi|soon|later|dekhte hain|dekhenge|try karenge|koshish|adutha vaaram|seekiram|paakalam|paakkalam|let me see|will see|pata nahi|maybe)\b/,
  promiseVerb: /\b(denge|de denge|kar denge|kar dunga|karenge|pay|clear|bhej denge|kudukkuren|kudukkaren|pannidren|pannidaren|tharen|transfer)\b/,
  annoyed: /\b(baar baar|pareshan|irritat\w*|disturb\w*|stop calling|mat karo|gussa|tension|bothering)\b/,
};
const NEGATION = /\b(nahi|nahin|not|never|cant|cannot|wont|dont|illa|illai|mudiyaadhu|mudiyadhu|mushkil|mat|maatten|matten|maattom|mattom|vendaam|vendam)\b|\b\w+ t\b/;
const NOT_A_NEGATION = /\b(no problem|not a problem|koi baat nahi|no issues?)\b/g;
const HEDGE = /\b(maybe|perhaps|shayad|koshish|try|dekhte|dekhenge|hopefully|paakalam|paakkalam|let me see|will see|muyarchi|oruvelai|theriyala|theriyadhu)\b/;
const REASON_LIMIT = 120;
const MAX_PROMISE_DAYS = 90;

// A live call transcribes the buyer in Devanagari, in Tamil script or in English letters. The reply rules read English
// letters only, so the native words they need are rewritten first. A phrase comes before a word inside it, so that
// "no problem" (कोई बात नहीं, பரவாயில்லை) is not read as "no" (नहीं, இல்லை), and "by tomorrow" (कल तक) keeps its "kal".
const NATIVE_TO_ROMAN = Object.freeze([
  ['कोई बात नहीं', 'koi baat nahi'], ['पता नहीं', 'pata nahi'], ['अभी नहीं', 'abhi nahi'], ['कल तक', 'kal tak'],
  ['பரவாயில்லை', 'no problem'], ['பரவால்ல', 'no problem'],
  ['तारीख़', 'tareekh'], ['तारीख', 'tareekh'], ['तारिख', 'tareekh'], ['तक', 'tak'], ['परसों', 'parson'], ['आज', 'aaj'],
  ['जनवरी', 'january'], ['फ़रवरी', 'february'], ['फरवरी', 'february'], ['मार्च', 'march'], ['अप्रैल', 'april'],
  ['जुलाई', 'july'], ['जून', 'june'], ['अगस्त', 'august'], ['सितंबर', 'september'], ['सितम्बर', 'september'],
  ['अक्टूबर', 'october'], ['अक्तूबर', 'october'], ['नवंबर', 'november'], ['नवम्बर', 'november'],
  ['दिसंबर', 'december'], ['दिसम्बर', 'december'],
  ['कर देंगे', 'kar denge'], ['दे देंगे', 'de denge'], ['भेज देंगे', 'bhej denge'], ['कर दूंगा', 'kar dunga'],
  ['कर दूँगा', 'kar dunga'], ['दे दूंगा', 'de dunga'], ['दे दूँगा', 'de dunga'], ['दूंगा', 'dunga'], ['दूँगा', 'dunga'],
  ['करेंगे', 'karenge'], ['देंगे', 'denge'], ['पेमेंट', 'payment'], ['ट्रांसफर', 'transfer'],
  ['कर दिया', 'kar diya'], ['हो गया', 'ho gaya'], ['बाद में', 'baad mein'],
  ['नहीं', 'nahi'], ['नहिं', 'nahi'], ['नही', 'nahi'], ['मत', 'mat'], ['मुश्किल', 'mushkil'],
  ['शायद', 'shayad'], ['कोशिश', 'koshish'], ['देखते', 'dekhte'], ['देखेंगे', 'dekhenge'],
  ['ஜனவரி', 'january'], ['பிப்ரவரி', 'february'], ['மார்ச்', 'march'], ['ஏப்ரல்', 'april'], ['ஜூன்', 'june'],
  ['ஜூலை', 'july'], ['ஆகஸ்ட்', 'august'], ['செப்டம்பர்', 'september'], ['அக்டோபர்', 'october'],
  ['நவம்பர்', 'november'], ['டிசம்பர்', 'december'],
  ['நாளான்னைக்கு', 'day after tomorrow'], ['நாளன்னைக்கு', 'day after tomorrow'], ['நாளைமறுநாள்', 'day after tomorrow'],
  ['இன்னைக்கு', 'inniku'], ['இன்னிக்கு', 'inniku'], ['இன்றைக்கு', 'inniku'],
  ['தேதி', 'thethi'], ['ஆம்', 'aam'], ['க்குள்', 'kkulla'], ['குள்', 'kulla'], ['நாளைக்கு', 'naalaikku'],
  ['நாளை', 'naalai'], ['இன்று', 'indru'],
  ['கொடு', 'kudukkuren'], ['குடு', 'kudukkuren'], ['தரேன்', 'tharen'], ['பண்ணிடு', 'pannidren'],
  ['முடியாது', 'mudiyaadhu'], ['இல்லை', 'illai'], ['இல்ல', 'illa'], ['மாட்டே', 'maatten'], ['மாட்டோ', 'maatten'],
  ['வேண்டாம்', 'vendaam'],
  ['பார்க்கலாம்', 'paakalam'], ['முயற்சி', 'muyarchi'], ['ஒருவேளை', 'oruvelai'], ['தெரியல', 'theriyala'],
  ['தெரியாது', 'theriyadhu'],
]);
const DEVANAGARI_DIGIT = /[०-९]/g;

// A day said as a word ("तीस", "முப்பதாம்") becomes its number, but only before a date word, because "दो" is also
// "give" ("भेज दो"). A Tamil ordinal becomes "30-ஆம்", the form the rules already read.
const DATE_WORD_ROMAN = /^(?:tareekh|thethi|january|february|march|april|may|june|july|august|september|october|november|december)$/;
const NATIVE_DATE_WORDS = NATIVE_TO_ROMAN.filter(([, roman]) => DATE_WORD_ROMAN.test(roman)).map(([native]) => native);
const DAY_AS_NUMBER = new Map([
  ...HINDI_DAYS.flatMap((word, day) => (word ? [[word, String(day)]] : [])),
  ...TAMIL_DAYS.flatMap((word, day) => (word ? [[word, `${day}-ஆம்`]] : [])),
]);
// Tamil days as plain numbers, as people say them after a month ("டிசம்பர் எட்டு", the 6 Dec call), with spoken forms.
const TAMIL_CARDINALS = [[1, 'ஒன்று', 'ஒண்ணு'], [2, 'இரண்டு', 'ரெண்டு'], [3, 'மூன்று', 'மூணு'], [4, 'நான்கு', 'நாலு'],
  [5, 'ஐந்து', 'அஞ்சு'], [6, 'ஆறு'], [7, 'ஏழு'], [8, 'எட்டு'], [9, 'ஒன்பது'], [10, 'பத்து'], [11, 'பதினொன்று', 'பதினொண்ணு'],
  [12, 'பன்னிரண்டு', 'பன்னெண்டு'], [13, 'பதிமூன்று', 'பதின்மூன்று', 'பதிமூணு'], [14, 'பதினான்கு', 'பதினாலு'],
  [15, 'பதினைந்து', 'பதினஞ்சு'], [16, 'பதினாறு'], [17, 'பதினேழு'], [18, 'பதினெட்டு'], [19, 'பத்தொன்பது'], [20, 'இருபது'],
  [21, 'இருபத்தொன்று', 'இருபத்தொண்ணு'], [22, 'இருபத்திரண்டு', 'இருபத்திரெண்டு'], [23, 'இருபத்துமூன்று', 'இருபத்திமூணு'],
  [24, 'இருபத்துநான்கு', 'இருபத்திநாலு'], [25, 'இருபத்தைந்து', 'இருபத்தஞ்சு'], [26, 'இருபத்தாறு'], [27, 'இருபத்தேழு'],
  [28, 'இருபத்தெட்டு'], [29, 'இருபத்தொன்பது'], [30, 'முப்பது'], [31, 'முப்பத்தொன்று', 'முப்பத்தொண்ணு']];
const DAY_NUMBER_AFTER_MONTH = new Map([
  ...TAMIL_CARDINALS.flatMap(([day, ...words]) => words.map((word) => [word, String(day)])),
  ...TAMIL_DAYS.flatMap((word, day) => (word ? [[word, String(day)]] : [])),
  ...HINDI_DAYS.flatMap((word, day) => (word ? [[word, String(day)]] : [])),
]);
const NATIVE_MONTHS = NATIVE_DATE_WORDS.filter((word) => /^(?:january|february|march|april|may|june|july|august|september|october|november|december)$/
  .test(NATIVE_TO_ROMAN.find(([native]) => native === word)[1]));
const DAY_WORD_AFTER_MONTH = new RegExp(`(${NATIVE_MONTHS.join('|')})\\s*(${[...DAY_NUMBER_AFTER_MONTH.keys()]
  .sort((a, b) => b.length - a.length).join('|')})(?![\\p{L}\\p{M}])`, 'gu');
const STANDALONE_KAL = /(?<![\p{L}\p{M}])कल(?![\p{L}\p{M}])/gu; // "कल", never the "कल" inside "कल्पना"

const DAY_WORD_BEFORE_DATE = new RegExp(`(?<![\\p{L}\\p{M}])(${[...DAY_AS_NUMBER.keys()].sort((a, b) => b.length - a.length)
  .join('|')})(?=\\s*(?:${NATIVE_DATE_WORDS.join('|')}))`, 'gu');

export function romanise(text) {
  const digits = String(text ?? '').replace(DEVANAGARI_DIGIT, (digit) => String(digit.charCodeAt(0) - 0x0966))
    .replace(DAY_WORD_AFTER_MONTH, (all, month, word) => `${month} ${DAY_NUMBER_AFTER_MONTH.get(word)}`)
    .replace(DAY_WORD_BEFORE_DATE, (word) => DAY_AS_NUMBER.get(word))
    .replace(STANDALONE_KAL, ' kal ');
  return NATIVE_TO_ROMAN.reduce((out, [native, roman]) => out.split(native).join(` ${roman} `), digits);
}

// A promise is a date the buyer can actually mean: today or within the next 90 days.
export function isPlausiblePromise(date, today) {
  if (!date) return false;
  const ahead = daysBetween(today, date);
  return ahead >= 0 && ahead <= MAX_PROMISE_DAYS;
}

// A date only counts as a promise when it is not negated, not hedged and plausible; otherwise the reply is vague.
export function classifyReply(text, today) {
  const source = romanise(text);
  const t = normalise(source);
  const plain = t.replace(NOT_A_NEGATION, ' ');
  const date = findDate(source, today, 'future');
  const annoyed = REPLY.annoyed.test(t);
  const answer = (intent, extra = {}) => ({
    intent, date: null, reason: '', tone: annoyed ? 'annoyed' : (intent === 'vague' ? 'unsure' : 'calm'), ...extra,
  });
  if (!t) return answer('unclear');
  if (REPLY.wrongPerson.test(t)) return answer('wrong_person');
  if (REPLY.paid.test(t)) return answer('paid');
  if (REPLY.dispute.test(t)) return answer('dispute', { reason: String(text).trim().slice(0, REASON_LIMIT) });
  if (REPLY.callLater.test(t) && !(date && REPLY.promiseVerb.test(t))) return answer('call_later');
  const committed = !NEGATION.test(plain) && !HEDGE.test(plain);
  if (committed && isPlausiblePromise(date, today)) return answer('promised', { date });
  if (date || !committed || REPLY.vague.test(t)) return answer('vague');
  return answer('unclear');
}
