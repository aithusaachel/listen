// Turns what's written into what a person would say.
// Order matters: dictionary → links → code → maths → sizes and codes → units → numbers → acronyms → tidy.

import { cardinal, decimal, digits, fraction, ordinal, paired, year } from './numbers.ts'
import { CODE_WORDS, SAY_AS_LETTERS, SAY_AS_WORD, compile, type Compiled, type Entry, DEFAULT_DICT } from './dict.ts'

let DICT: Compiled = compile(DEFAULT_DICT)
export function setDictionary(user: Entry[]) { DICT = compile([...user, ...DEFAULT_DICT]) }

/* ---------- characters ---------- */
const SUP: Record<string, string> = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁺': '+', '⁻': '-', 'ⁿ': 'n', 'ⁱ': 'i', 'ᵏ': 'k' }
const SUB: Record<string, string> = { '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4', '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9', 'ₙ': 'n', 'ᵢ': 'i', 'ⱼ': 'j', 'ₖ': 'k', 'ₓ': 'x' }
const LIG: Record<string, string> = { 'ﬁ': 'fi', 'ﬂ': 'fl', 'ﬀ': 'ff', 'ﬃ': 'ffi', 'ﬄ': 'ffl', 'ﬅ': 'st', 'ﬆ': 'st' }

export function tidyChars(s: string): string {
  return s
    .replace(/[ﬁﬂﬀﬃﬄﬅﬆ]/g, c => LIG[c])
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻ⁿⁱᵏ]+/g, m => '^' + (m.length > 1 ? '(' + [...m].map(c => SUP[c]).join('') + ')' : SUP[m]))
    .replace(/[₀₁₂₃₄₅₆₇₈₉ₙᵢⱼₖₓ]+/g, m => '_' + [...m].map(c => SUB[c]).join(''))
    .replace(/[     ]/g, ' ')
    .replace(/[​-‍﻿­]/g, '')
    .replace(/−/g, '-')
    .replace(/[‘’‛]/g, "'")
    .replace(/[“”„]/g, '"')
}

/* ---------- vocabulary ---------- */
const GREEK: Record<string, string> = {
  α: 'alpha', β: 'beta', γ: 'gamma', δ: 'delta', ε: 'epsilon', ϵ: 'epsilon', ζ: 'zeta', η: 'eta', θ: 'theta', ι: 'iota', κ: 'kappa',
  λ: 'lambda', μ: 'mu', ν: 'nu', ξ: 'xi', π: 'pi', ρ: 'rho', σ: 'sigma', ς: 'sigma', τ: 'tau', υ: 'upsilon', φ: 'phi', ϕ: 'phi',
  χ: 'chi', ψ: 'psi', ω: 'omega', Γ: 'capital gamma', Δ: 'delta', Θ: 'theta', Λ: 'lambda', Ξ: 'xi', Π: 'pi', Σ: 'sigma',
  Φ: 'phi', Ψ: 'psi', Ω: 'omega',
}

// Units after a number: [singular, plural]
const UNITS: Record<string, [string, string]> = {
  px: ['pixel', 'pixels'], pt: ['point', 'points'], dpi: ['D P I', 'D P I'], ppi: ['P P I', 'P P I'], fps: ['frame per second', 'frames per second'],
  bpp: ['bit per pixel', 'bits per pixel'],
  ns: ['nanosecond', 'nanoseconds'], 'μs': ['microsecond', 'microseconds'], 'µs': ['microsecond', 'microseconds'], us: ['microsecond', 'microseconds'],
  ms: ['millisecond', 'milliseconds'], s: ['second', 'seconds'], sec: ['second', 'seconds'], secs: ['seconds', 'seconds'],
  min: ['minute', 'minutes'], mins: ['minutes', 'minutes'], h: ['hour', 'hours'], hr: ['hour', 'hours'], hrs: ['hours', 'hours'],
  Hz: ['hertz', 'hertz'], kHz: ['kilohertz', 'kilohertz'], MHz: ['megahertz', 'megahertz'], GHz: ['gigahertz', 'gigahertz'],
  dB: ['decibel', 'decibels'],
  b: ['bit', 'bits'], bit: ['bit', 'bits'], bits: ['bits', 'bits'], B: ['byte', 'bytes'], byte: ['byte', 'bytes'], bytes: ['bytes', 'bytes'],
  KB: ['kilobyte', 'kilobytes'], kB: ['kilobyte', 'kilobytes'], MB: ['megabyte', 'megabytes'], GB: ['gigabyte', 'gigabytes'], TB: ['terabyte', 'terabytes'],
  KiB: ['kibibyte', 'kibibytes'], MiB: ['mebibyte', 'mebibytes'], GiB: ['gibibyte', 'gibibytes'], TiB: ['tebibyte', 'tebibytes'],
  Kb: ['kilobit', 'kilobits'], Mb: ['megabit', 'megabits'], Gb: ['gigabit', 'gigabits'], kbps: ['kilobit per second', 'kilobits per second'],
  Mbps: ['megabit per second', 'megabits per second'], Gbps: ['gigabit per second', 'gigabits per second'],
  nm: ['nanometre', 'nanometres'], 'μm': ['micrometre', 'micrometres'], 'µm': ['micrometre', 'micrometres'], mm: ['millimetre', 'millimetres'],
  cm: ['centimetre', 'centimetres'], m: ['metre', 'metres'], km: ['kilometre', 'kilometres'], 'km/h': ['kilometre per hour', 'kilometres per hour'],
  'm/s': ['metre per second', 'metres per second'], 'm/s^2': ['metre per second squared', 'metres per second squared'],
  mg: ['milligram', 'milligrams'], g: ['gram', 'grams'], kg: ['kilogram', 'kilograms'],
  ml: ['millilitre', 'millilitres'], mL: ['millilitre', 'millilitres'], l: ['litre', 'litres'],
  V: ['volt', 'volts'], mV: ['millivolt', 'millivolts'], kV: ['kilovolt', 'kilovolts'], A: ['amp', 'amps'], mA: ['milliamp', 'milliamps'],
  W: ['watt', 'watts'], kW: ['kilowatt', 'kilowatts'], MW: ['megawatt', 'megawatts'], kWh: ['kilowatt hour', 'kilowatt hours'],
  'Ω': ['ohm', 'ohms'], 'kΩ': ['kilohm', 'kilohms'], N: ['newton', 'newtons'], J: ['joule', 'joules'], Pa: ['pascal', 'pascals'],
  '°C': ['degree Celsius', 'degrees Celsius'], '°F': ['degree Fahrenheit', 'degrees Fahrenheit'], K: ['kelvin', 'kelvin'],
  '°': ['degree', 'degrees'], '%': ['percent', 'percent'], '‰': ['per mille', 'per mille'],
}
const UNIT_KEYS = Object.keys(UNITS).sort((a, b) => b.length - a.length)
const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
// Single letters are only units when they follow a number closely (so "5 m" yes, "a m" no).
const UNIT_RE = new RegExp(`(?<![\\w.])([-+]?(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?)(\\s?|-)(${UNIT_KEYS.map(escRe).join('|')})(?![\\w])`, 'g')

const ABBR: [RegExp, string | ((m: string) => string)][] = [
  [/\be\.g\.,?/gi, 'for example,'], [/\bi\.e\.,?/gi, 'that is,'], [/\betc\.(?=\s*[,;:)])/gi, 'et cetera'], [/\betc\./gi, 'et cetera.'], [/\bet al\./gi, 'and others'],
  [/\bvs\.?(?=\s|$|[,;:)])/gi, 'versus'], [/\bcf\./gi, 'compare'], [/\bapprox\./gi, 'approximately'], [/\bw\.r\.t\.?/gi, 'with respect to'],
  [/\bs\.t\.(?=\s)/g, 'such that'], [/\biff\b/g, 'if and only if'],
  [/\bFigs?\.\s?(?=\d)/g, 'figure '], [/\bEqs?\.\s?(?=[\d(])/g, 'equation '], [/\bEqn\.\s?(?=[\d(])/g, 'equation '],
  [/\bSec\.\s?(?=\d)/g, 'section '], [/\bCh\.\s?(?=\d)/g, 'chapter '], [/\bNo\.\s?(?=\d)/g, 'number '], [/\bpp\.\s?(?=\d)/g, 'pages '],
  [/\bp\.\s?(?=\d)/g, 'page '], [/\bss\.\s?(?=\d)/g, 'sections '], [/\bs\.\s?(?=\d)/g, 'section '],
  [/\bParas?\b\.?\s?(?=\d)/g, m => (/s/.test(m.slice(4, 5)) ? 'Paragraphs ' : 'Paragraph ')], [/\bparas?\b\.?\s?(?=\d)/g, m => (/s/.test(m.slice(4, 5)) ? 'paragraphs ' : 'paragraph ')],
  [/\bArts\.\s?(?=\d)/g, 'Articles '], [/\bArt\.\s?(?=\d)/g, 'Article '], [/\bChap\.\s?(?=\d)/g, 'chapter '], [/\bReg\.\s?(?=\d)/g, 'regulation '],
  [/\bCl\.\s?(?=\d)/g, 'clause '], [/\bSch\.\s?(?=\d)/g, 'schedule '],
  // case names: Smith v Jones, R v. Brown
  [/(?<=\b[A-Z][\w'’.&-]*,?\s)v\.?\s(?=[A-Z(])/g, 'versus '], [/\bDr\.(?=\s[A-Z])/g, 'Doctor'], [/\bProf\.(?=\s[A-Z])/g, 'Professor'], [/\bMr\.(?=\s)/g, 'Mister'],
  [/\bMrs\.(?=\s)/g, 'Missus'], [/\bMs\.(?=\s)/g, 'Miz'], [/\bSt\.(?=\s[A-Z])/g, 'Saint'], [/\bmax\.(?=\s)/g, 'maximum'],
  [/\bmin\.(?=\s)/g, 'minimum'], [/\bOK\b/g, 'okay'], [/\bTBA\b/g, 'to be announced'], [/\bASAP\b/g, 'as soon as possible'], [/\bFYI\b/g, 'for your information'], [/\bRSVP\b/g, 'R S V P'], [/\bavg\.?(?=\s)/gi, 'average'], [/\bdept\.(?=\s)/gi, 'department'],
]

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
/** In the US, 03/04/2025 is the fourth of March; almost everywhere else it's the third of April. */
const MONTH_FIRST = typeof navigator !== 'undefined' && /^en-US$/i.test(navigator.language ?? '')
/** "nineteen ninety" → "nineteen nineties", "eighty" → "eighties", "two thousand" → "two thousands" */
const decade = (w: string) => (/y$/.test(w) ? w.replace(/y$/, 'ies') : w + 's')
// Currency: [one, many, hundredths]
const CURRENCY: Record<string, [string, string, string]> = {
  $: ['dollar', 'dollars', 'cents'], 'US$': ['US dollar', 'US dollars', 'cents'], USD: ['US dollar', 'US dollars', 'cents'], '£': ['pound', 'pounds', 'pence'],
  GBP: ['pound', 'pounds', 'pence'], '€': ['euro', 'euros', 'cents'], EUR: ['euro', 'euros', 'cents'], 'GH₵': ['cedi', 'cedis', 'pesewas'],
  GHS: ['cedi', 'cedis', 'pesewas'], GHC: ['cedi', 'cedis', 'pesewas'], 'GH¢': ['cedi', 'cedis', 'pesewas'], '₵': ['cedi', 'cedis', 'pesewas'],
  '₦': ['naira', 'naira', 'kobo'], NGN: ['naira', 'naira', 'kobo'], KES: ['Kenyan shilling', 'Kenyan shillings', 'cents'], ZAR: ['rand', 'rand', 'cents'],
  '¥': ['yen', 'yen', ''], '₹': ['rupee', 'rupees', 'paise'],
}
const CURRENCY_CODES = 'GHS|GHC|USD|EUR|GBP|NGN|KES|ZAR'
const MONTHS: Record<string, string> = { Jan: 'January', Feb: 'February', Mar: 'March', Apr: 'April', May: 'May', Jun: 'June', Jul: 'July', Aug: 'August', Sep: 'September', Sept: 'September', Oct: 'October', Nov: 'November', Dec: 'December' }
const DAYS: [RegExp, string][] = [[/\bMon\b\.?/g, 'Monday'], [/\bTue(?:s)?\b\.?/g, 'Tuesday'], [/\bWed\b\.?/g, 'Wednesday'], [/\bThu(?:r|rs)?\b\.?/g, 'Thursday'], [/\bFri\b\.?/g, 'Friday'], [/\bSat\b\.?(?=\s+\d|,)/g, 'Saturday'], [/\bSun\b\.?(?=\s+\d|,)/g, 'Sunday']]
const ROMAN: Record<string, number> = { II: 2, III: 3, IV: 4, VI: 6, VII: 7, VIII: 8, IX: 9, XI: 11, XII: 12, XIII: 13, XIV: 14, XV: 15, XX: 20 }
const VOWEL = /[aeiouy]/i

// Real two-letter words: never spelled out as if they were maths variables ("Hi is…", "An is…").
const TWO_LETTER_WORDS = new Set('am an as at be by do go he hi if in is it me my no of oh ok on or so to up us we ah eh ha ho lo yo ye'.split(' '))
const SHORT_WORDS = new Set('a i if in is it of on or to as at be by do go no so up we and for not the def set get put add sum max min len map key row end new try del all any abs pow out red sin cos tan log exp int val var let use run top box bit day age dog cat sun air car one two six ten old big low raw see say may can has had was are you his her its our who how why yes ok id x y z'.split(' '))
/** Spell a letter group with spaces: "DCIT" → "D C I T" */
const spell = (s: string) => s.split('').join(' ')

/** "cv" → "c v", "img" → "image", "float" → "float" */
function codeWord(w: string): string {
  if (CODE_WORDS[w] !== undefined) return CODE_WORDS[w]
  if (/^[A-Z]{2,}$/.test(w)) return w.length >= 4 && VOWEL.test(w) && !/[^AEIOUY]{3}/.test(w) ? w.toLowerCase() : spell(w)
  if (w.length <= 4 && !VOWEL.test(w)) return spell(w)
  if (w.length <= 3 && /^[a-z]+$/.test(w) && !SHORT_WORDS.has(w)) return spell(w)
  // camelCase and PascalCase → separate words
  return w.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
}

/** "cv2" → "c v two", "float32" → "float thirty-two", "D8" → "D eight", "3D" → "three D" */
function alnum(tok: string): string {
  let m = tok.match(/^([A-Za-z]+)(\d+)$/)
  if (m) {
    const [, a, n] = m
    const letters = a.length === 1 || /^[A-Z]+$/.test(a) || !VOWEL.test(a) ? spell(a) : codeWord(a)
    return letters + ' ' + (n.length > 2 && n.startsWith('0') ? digits(n) : n.length >= 3 ? paired(n) : cardinal(+n))
  }
  m = tok.match(/^(\d+)([A-Za-z]{1,2})$/)
  if (m) return cardinal(+m[1]) + ' ' + spell(m[2])
  return tok
}

/* ---------- code ---------- */
const CODE_OPS: [string, string][] = [
  ['**=', ' to the power equals '], ['//=', ' floor divide equals '], ['===', ' is identical to '], ['!==', ' is not identical to '],
  ['==', ' is equal to '], ['!=', ' is not equal to '], ['<=', ' is less than or equal to '], ['>=', ' is greater than or equal to '],
  ['+=', ' plus equals '], ['-=', ' minus equals '], ['*=', ' times equals '], ['/=', ' divide equals '], ['->', ' returns '],
  ['=>', ' arrow '], ['&&', ' and '], ['||', ' or '], ['**', ' to the power '], ['//', ' floor divided by '], ['<<', ' shift left '],
  ['>>', ' shift right '], ['=', ' equals '], ['<', ' is less than '], ['>', ' is greater than '], ['+', ' plus '], ['-', ' minus '],
  ['*', ' times '], ['/', ' divided by '], ['%', ' mod '], ['!', ' not '], ['&', ' and '], ['|', ' or '], ['^', ' x or '], ['~', ' not '],
  ['@', ' at '],
]

/** Reads a line of code the way a programmer reads it aloud. */
export function speakCode(line: string): string {
  let s = tidyChars(line).trim()
  if (!s) return ''
  // comments
  let comment = ''
  const cm = s.match(/(^|\s)(#|\/\/)\s?(.*)$/)
  if (cm && !/["']/.test(s.slice(0, cm.index))) { comment = cm[3]; s = s.slice(0, cm.index).trim() }
  const out: string[] = []
  const re = /\s+|"""|'''|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|f"(?:[^"\\]|\\.)*"|f'(?:[^'\\]|\\.)*'|\d+(?:\.\d+)?(?:e-?\d+)?|[A-Za-z_][A-Za-z0-9_]*|\*\*=|\/\/=|===|!==|==|!=|<=|>=|\+=|-=|\*=|\/=|->|=>|&&|\|\||\*\*|\/\/|<<|>>|./g
  let prev = ''
  for (const t of s.match(re) || []) {
    if (/^\s+$/.test(t)) continue
    if (t === '"""' || t === "'''") continue
    if (/^f?["']/.test(t)) { const inner = t.replace(/^f?["']|["']$/g, ''); out.push(inner ? speakProse(inner.replace(/[{}]/g, ' ')).replace(/[.]$/, '') : 'empty string'); prev = 'str'; continue }
    if (/^\d/.test(t)) { out.push(/e/i.test(t) ? decimal(t.split(/e/i)[0]) + ' times ten to the ' + cardinal(+t.split(/e/i)[1]) : /^\d{3,4}$/.test(t) ? paired(t) : decimal(t)); prev = 'num'; continue }
    if (/^[A-Za-z_]/.test(t)) {
      const dict = applyDict(t)
      if (dict !== t) { out.push(dict); prev = 'id'; continue }
      const dunder = t.match(/^__(\w+)__$/)
      if (dunder) { out.push('dunder ' + codeWord(dunder[1])); prev = 'id'; continue }
      const parts = t.replace(/^_+|_+$/g, m => ' underscore '.repeat(m.length)).split('_').filter(Boolean)
      out.push(parts.flatMap(p => p.match(/[A-Za-z]+|\d+/g) || []).map(p => /^\d+$/.test(p) ? (p.length >= 3 ? paired(p) : cardinal(+p)) : codeWord(p.trim())).join(' '))
      prev = 'id'; continue
    }
    if (t === '.') { out.push(prev === 'num' ? ' point ' : ' dot '); continue }
    if (t === '(') { if (prev === 'id' || prev === ')') out.push(' of '); prev = '('; continue }
    if (t === ')') { out.push(','); prev = ')'; continue }
    if (t === '[') { out.push(prev === 'id' || prev === ')' ? ' index ' : ' list '); prev = '['; continue }
    if (t === ']') { out.push(','); prev = ')'; continue }
    if (t === '{' || t === '}' || t === ';' || t === '\\' || t === '`') { prev = t; continue }
    if (t === ',') { out.push(','); prev = ','; continue }
    if (t === ':') { out.push(' colon '); prev = ':'; continue }
    if (t === '$') { out.push(' dollar '); continue }
    const op = CODE_OPS.find(([o]) => o === t)
    if (op) { out.push(op[1]); prev = 'op'; continue }
  }
  let spoken = out.join(' ').replace(/[,\s]*colon\s*$/, '')
  if (comment) spoken += (spoken ? '. Comment: ' : 'Comment: ') + speakProse(comment)
  return finish(spoken)
}

function applyDict(s: string): string {
  for (const { re, to } of DICT) { re.lastIndex = 0; s = s.replace(re, to) }
  return s
}

/* ---------- maths ---------- */
const CMP: [RegExp, string][] = [
  [/\s*(?:≤|<=|⩽)\s*/, 'is less than or equal to'], [/\s*(?:≥|>=|⩾)\s*/, 'is greater than or equal to'],
  [/\s*(?:≠|!=)\s*/, 'is not equal to'], [/\s*(?:≈|≃)\s*/, 'is approximately'], [/\s*≡\s*/, 'is equivalent to'],
  [/\s*∝\s*/, 'is proportional to'], [/\s*≪\s*/, 'is much less than'], [/\s*≫\s*/, 'is much greater than'],
]
const MATH_SYM: [RegExp, string][] = [
  [/±/g, ' plus or minus '], [/∓/g, ' minus or plus '], [/÷/g, ' divided by '], [/·|⋅/g, ' times '],
  [/⇒|⟹/g, ', which implies '], [/⇔|⟺/g, ' if and only if '], [/→|⟶/g, ' to '], [/←/g, ' from '], [/↦/g, ' maps to '],
  [/∈/g, ' in '], [/∉/g, ' not in '], [/⊆/g, ' is a subset of '], [/⊂/g, ' is a proper subset of '], [/∪/g, ' union '], [/∩/g, ' intersect '],
  [/∅/g, ' the empty set '], [/∀/g, ' for all '], [/∃/g, ' there exists '], [/¬/g, ' not '], [/∧/g, ' and '], [/∨/g, ' or '],
  [/∑/g, ' the sum of '], [/∏/g, ' the product of '], [/∫/g, ' the integral of '], [/∂/g, ' partial '], [/∇/g, ' del '],
  [/∞/g, ' infinity '], [/∴/g, ' therefore '], [/∵/g, ' because '], [/√\s*\(([^)]+)\)/g, ' the square root of $1 '],
  [/√\s*(\w+)/g, ' the square root of $1 '], [/∛/g, ' the cube root of '], [/′/g, ' prime '], [/″/g, ' double prime '],
  [/⌊([^⌋]+)⌋/g, ' the floor of $1 '], [/⌈([^⌉]+)⌉/g, ' the ceiling of $1 '], [/ℝ/g, ' the real numbers '], [/ℕ/g, ' the natural numbers '],
  [/ℤ/g, ' the integers '],
]

/** Single letters, letter+digit and short mixed tokens next to maths operators: "De" → "D e". */
function operand(tok: string): string {
  if (/^[A-Z][a-z]$/.test(tok)) return spell(tok)
  if (/^[A-Za-z]+\d+$/.test(tok) || /^\d+[A-Za-z]{1,2}$/.test(tok)) return alnum(tok)
  return tok
}

function powers(s: string): string {
  return s.replace(/([\w)\]]+)\s*\^\s*(\([^()]+\)|[-+]?[\w.]+)/g, (_, base: string, exp: string) => {
    const e = exp.replace(/^\((.*)\)$/, '$1').trim()
    const b = base.replace(/^\((.*)\)$/, '$1')
    if (e === '2') return `${b} squared`
    if (e === '3') return `${b} cubed`
    if (e === '-1') return `${b} to the power minus one`
    return `${b} to the power ${e.replace(/-/g, ' minus ').replace(/\+/g, ' plus ')}`
  })
}

// Anything maths() could change. Most sentences have none of it, and skipping them makes long books open fast.
const MATH_HINT = /[Ͱ-Ͽ^_=<>±∓÷·⋅⇒⟹⇔⟺→⟶←↦∈∉⊆⊂∪∩∅∀∃¬∧∨∑∏∫∂∇∞∴∵√∛′″⌊⌈ℝℕℤ≤≥≠≈≃≡∝≪≫⩽⩾×*+]|[\w)\]]\s[-/]\s|(?<![\w])[a-zA-Z]\s*\/\s*[a-zA-Z0-9](?![\w])/
const GREEK_RE = new RegExp(`[${Object.keys(GREEK).join('')}]`, 'g')
const CMP_ALL = new RegExp(CMP.map(([r]) => r.source).join('|') + '|\\s+<\\s+|\\s+>\\s+|(?<=[\\w)])\\s*(?<![=!<>])=(?![=>])\\s*(?=[\\w(-])', 'g')
const CMP_EXACT = CMP.map(([r, w]) => [new RegExp('^' + r.source + '$'), w] as const)

function maths(s: string): string {
  if (!MATH_HINT.test(s)) return s
  s = s.replace(GREEK_RE, ch => ` ${GREEK[ch]} `)
  s = powers(s)
  // subscripts: x_i → "x sub i", but leave snake_case words to the code rules
  s = s.replace(/(?<![\w])([A-Za-z])_\{?([A-Za-z0-9]{1,3})\}?(?![\w])/g, '$1 sub $2')
  for (const [re, to] of MATH_SYM) s = s.replace(re, to)
  // comparison chains: the second comparison in a clause becomes ", which is …"
  const clauses = s.split(/(?<=[;.!?])\s|,\s(?![\d])/)
  const joiners = s.match(/(?<=[;.!?])\s|,\s(?![\d])/g) || []
  s = clauses.map(cl => {
    let n = 0
    CMP_ALL.lastIndex = 0
    return cl.replace(CMP_ALL, m => {
      const hit = CMP_EXACT.find(([r]) => r.test(m))
      const word = hit ? hit[1] : m.trim() === '<' ? 'is less than' : m.trim() === '>' ? 'is greater than' : 'equals'
      n++
      return n > 1 && word !== 'equals' ? `, which ${word} ` : ` ${word} `
    }).replace(/(^|\s)([A-Za-z]{1,2}\d*|\d+[A-Za-z]{1,2})(?![\w])(?=\s*(?:is |equals|, which))/g, (m, sp, t) => (TWO_LETTER_WORDS.has(t.toLowerCase()) ? m : sp + operand(t)))
      .replace(/((?:is [a-z ]+?(?:to|than)|equals|which is [a-z ]+?(?:to|than))\s+)([A-Za-z]{1,2}\d*|\d+[A-Za-z]{1,2})(?![\w])/g, (m, p, t) => p + operand(t))
  }).reduce((acc, cl, i) => acc + cl + (joiners[i] ?? ''), '')
  // arithmetic between numbers or single letters
  s = s.replace(/(?<=[\w)]\s)([-+*/])(?=\s[\w(])/g, (m) => ({ '-': 'minus', '+': 'plus', '*': 'times', '/': 'over' } as Record<string, string>)[m])
  s = s.replace(/(?<![\w.])(\d+)\s*\*\s*(\d+)(?![\w.])/g, '$1 times $2')
  s = s.replace(/(?<![\w])([a-zA-Z])\s*\/\s*([a-zA-Z0-9])(?![\w])/g, '$1 over $2')
  return s
}

/* ---------- numbers in context ---------- */
function numbers(s: string): string {
  // image and matrix sizes: 512 × 512, 1920x1080, 3 x 3 x 3
  s = s.replace(/(?<![\w.])(\d+)\s*[×xX]\s*(\d+)(?:\s*[×xX]\s*(\d+))?(?:\s?(px|pt|mm|cm|in|ft)\b)?(?![\w.])/g, (_, a, b, c, u) =>
    [a, b, c].filter(Boolean).map((n: string) => paired(n)).join(' by ') + (u ? ' ' + (UNITS[u]?.[1] ?? u) : ''))
  s = s.replace(/(?<=[\w)])\s*×\s*(?=[\w(])/g, ' times ')
  // course codes and rooms: DCIT 407, CS101
  s = s.replace(new RegExp(`\\b(?!${CURRENCY_CODES})([A-Z]{2,5})\\s?(\\d{3,4})\\b`, 'g'), (_, l, n) => `${spell(l)} ${paired(n)}`)
  // phone numbers: 0244 123 456, +233 24 123 4567 → digit by digit, in their groups
  s = s.replace(/(?<![\w.+])(\+\d{1,4}|0\d{1,4})((?:[\s-]\d{2,4}){2,4})(?![\w.])/g, (_, a: string, rest: string) =>
    [a, ...rest.trim().split(/[\s-]+/)].map(g => (g.startsWith('+') ? 'plus ' : '') + digits(g.replace('+', ''))).join(', '))
  // dates in numbers: 12/03/2024 (day first, as in Ghana and Britain, unless it can only be month first), 2024-03-12
  s = s.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (m, y, mo, d) => (+mo >= 1 && +mo <= 12 && +d >= 1 && +d <= 31 ? `the ${ordinal(+d)} of ${MONTH_NAMES[+mo - 1]} ${year(+y)}` : m))
  s = s.replace(/\b(\d{1,2})([/.])(\d{1,2})\2(\d{4}|\d{2})\b/g, (m, a, _sep, b, y) => {
    const yy = y.length === 2 ? year(+y + (+y > 50 ? 1900 : 2000)) : year(+y)
    let d = +a, mo = +b
    if ((mo > 12 && d <= 12) || (MONTH_FIRST && d <= 12 && mo <= 31 && !(mo > 12 && d > 12))) [d, mo] = [mo, d]
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return m
    return MONTH_FIRST && +a <= 12 ? `${MONTH_NAMES[mo - 1]} ${ordinal(d)}, ${yy}` : `the ${ordinal(d)} of ${MONTH_NAMES[mo - 1]} ${yy}`
  })
  // academic and financial years: 2023/24, 2023-24
  s = s.replace(/(?<![\w./-])(1[5-9]\d\d|20\d\d)[/–-](\d{2})(?![\w./-])/g, (m, a, b) => (+b === (+a + 1) % 100 ? `${year(+a)} to ${+b < 10 ? 'oh ' + cardinal(+b) : cardinal(+b)}` : m))
  // decades: the 1990s, the '80s, the 80s
  s = s.replace(/(?<![\w.,$£€])(1[5-9]\d0|20\d0)'?s\b/g, (_, y) => decade(year(+y)))
  s = s.replace(/(?:(?<=\b(?:the|their|his|her|my|our|mid|late|early)[\s-])|['’])([2-9]0)'?s\b/gi, (_, n) => decade(cardinal(+n)))
  // money
  s = s.replace(/(GH₵|GHS|GHC|GH¢|₵|USD|US\$|EUR|GBP|NGN|KES|ZAR|₦|\$|£|€|¥|₹)\s?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)(\s?(?:k|m|bn|tn|million|billion|trillion)\b)?/g, (_, cur, amt, scale) => {
    const name = CURRENCY[cur]
    const sc = scale ? ({ k: ' thousand', m: ' million', bn: ' billion', tn: ' trillion' } as Record<string, string>)[scale.trim()] ?? ' ' + scale.trim() : ''
    // $1.5m is "one point five million dollars", not one dollar and fifty cents
    if (sc) return decimal(amt.replace(/,/g, '')) + sc + ' ' + name[1]
    const [whole, cents] = amt.replace(/,/g, '').split('.')
    if (cents && cents.length > 2) return decimal(amt.replace(/,/g, '')) + ' ' + name[1]
    let w = cardinal(+whole) + ' ' + (+whole === 1 ? name[0] : name[1])
    if (cents && +cents && name[2]) w += ' and ' + cardinal(+cents.padEnd(2, '0')) + ' ' + name[2]
    return w
  })
  // units: 5 ms, 8-bit, 2.5GHz, 45°, 30%
  s = s.replace(UNIT_RE, (m, num: string, sep: string, unit: string, at: number, all: string) => {
    const [one, many] = UNITS[unit]
    const n = +num.replace(/,/g, '')
    if (sep === '-' && /^(bit|b|px|byte)$/.test(unit)) return decimal(num) + '-' + one
    // "a 10 km run", "a 2 GB file": a measurement used as an adjective takes the singular
    const adjective = /\b(?:a|an)\s+$/i.test(all.slice(Math.max(0, at - 4), at)) && unit !== '%' && !/^°/.test(unit)
    return decimal(num) + ' ' + (n === 1 || adjective ? one : many)
  })
  // dates: 14 Nov, 3 June 2025, March 5
  s = s.replace(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?(?![\w])/g, (_, d, mo) => `the ${ordinal(+d)} of ${MONTHS[mo]}`)
  s = s.replace(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?![\d:])\b/g, (_, mo, d) => `${MONTHS[mo]} ${ordinal(+d)}`)
  s = s.replace(/(?<![:\d])\b(\d{1,2})\s?(am|pm)\b/gi, (_, h, ap) => `${cardinal(+h)} ${spell(ap.toUpperCase())}`)
  // ordinals: 1st, 22nd
  s = s.replace(/\b(\d+)(st|nd|rd|th)\b/g, (_, n) => ordinal(+n))
  // times: 9:30, 12:00 pm
  s = s.replace(/\b([01]?\d|2[0-3]):([0-5]\d)(?:\s?(am|pm|a\.m\.|p\.m\.))?(?![\w])/gi, (_, h, mm, ap) =>
    cardinal(+h) + (mm === '00' ? (ap ? '' : " o'clock") : ' ' + (mm.startsWith('0') ? 'oh ' + cardinal(+mm[1]) : cardinal(+mm))) + (ap ? ' ' + spell(ap.replace(/\./g, '').toUpperCase()) : ''))
  // ranges: 10–20, pages 4-9
  s = s.replace(/(?<![\w.])(\d+(?:\.\d+)?)\s?[–—]\s?(\d+(?:\.\d+)?)(?![\w.])/g, (_, a, b) => `${decimal(a)} to ${decimal(b)}`)
  s = s.replace(/(?<![\w.-])(\d+)-(\d+)(?![\w.-])/g, (_, a, b) => +a < +b ? `${decimal(a)} to ${decimal(b)}` : `${digits(a)} ${digits(b)}`)
  // fractions
  s = s.replace(/(?<![\w./])(\d{1,3})\/(\d{1,3})(?![\w./])/g, (m, a, b) =>
    a === b || (a === '24' && b === '7') ? `${cardinal(+a)} ${cardinal(+b)}` : b.length <= 2 ? fraction(a, b) : `${cardinal(+a)} over ${cardinal(+b)}`)
  // versions and IP-like numbers: 3.10.2
  s = s.replace(/\bv?(\d+(?:\.\d+){2,})\b/g, (_, v) => v.split('.').map((p: string) => cardinal(+p)).join(' point '))
  // letters with digits: cv2, D8, float32, 3D, MP3
  s = s.replace(/(?<![\w.])([A-Za-z]+\d+|\d+[A-Za-z]{1,2})(?![\w])/g, m => alnum(m))
  // years
  s = s.replace(/(?<![\w.,$£€])(1[5-9]\d\d|20\d\d)(s)?(?![\w%]|[.,]\d)/g, (_, y, pl) => {
    const w = year(+y)
    return pl ? w.replace(/y$/, 'ie') + 's' : w
  })
  // plain numbers, negative numbers and decimals
  s = s.replace(/(?<![\w.])-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?![\w])/g, m => {
    const bare = m.replace(/[,-]/g, '')
    if (bare.length > 9 && !m.includes(',')) return digits(bare)
    if (/^-?0\d+$/.test(m)) return digits(m)
    return decimal(m)
  })
  return s
}

/* ---------- words ---------- */
function words(s: string): string {
  // shouting headings: INTRODUCTION TO IMAGE PROCESSING → normal case
  const caps = s.match(/\b[A-Z]{2,}\b/g) || []
  const all = s.match(/\b[A-Za-z]{2,}\b/g) || []
  if (caps.length >= 3 && caps.length / Math.max(all.length, 1) > 0.6)
    s = s.replace(/\b[A-Z]{2,}\b/g, w => VOWEL.test(w) && !/^[AEIOU]{2}$/.test(w) && (w.length >= 5 || !/[^AEIOUY]{3}/.test(w)) ? w.toLowerCase() : w)
  // roman numerals after a label: Chapter IV, Part II
  s = s.replace(/\b(Chapter|Part|Section|Unit|Lab|Phase|Volume|Book|Act|Level|Year|Stage|Week|Lecture|Module|Topic|War)\s+([IVX]{1,4})\b/g,
    (m, w, r) => ROMAN[r] ? `${w} ${cardinal(ROMAN[r])}` : m)
  // plural acronyms: CPUs → "C P Us"
  s = s.replace(/\b([A-Z]{2,6})s\b/g, (m, a) => SAY_AS_WORD.has(a) ? m : spell(a) + "'s")
  // acronyms
  s = s.replace(/\b[A-Z]{2,6}\b/g, w => {
    if (SAY_AS_WORD.has(w)) return w.charAt(0) + w.slice(1).toLowerCase()
    if (SAY_AS_LETTERS.has(w)) return spell(w)
    if (w.length >= 5 && /[AEIOU]/.test(w) && !/[^AEIOUY]{3}/.test(w)) return w.charAt(0) + w.slice(1).toLowerCase()
    return spell(w)
  })
  // mixed-case short forms like IoT, PhD that the dictionary missed
  s = s.replace(/\b(?=[A-Za-z]*[A-Z][A-Za-z]*[A-Z])(?=[a-z]*[A-Z])[A-Za-z]{2,4}\b/g, w => /^[A-Z][a-z]+$/.test(w) ? w : spell(w))
  return s
}

/* ---------- links ---------- */
function links(s: string): string {
  s = s.replace(/\b([\w.+-]+)@([\w-]+(?:\.[\w-]+)+)\b/g, (_, u, d) => `${u.replace(/\./g, ' dot ')} at ${d.replace(/\./g, ' dot ')}`)
  return s.replace(/\b(?:https?:\/\/)?(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|org|net|edu|gov|io|ai|dev|app|co|uk|gh|info|me))((?:\/[^\s)]*?)?)(?=[.,;:!?]?(?:\s|$|\)))/gi,
    (_, host: string, path: string) => {
      let w = host.split('.').map((part, k, a) => (k === a.length - 1 && part.length <= 2) || (k === a.length - 2 && a.length > 2 && part.length <= 2 && a[a.length - 1].length <= 2) ? spell(part.toLowerCase()) : part).join(' dot ')
      const p = path.replace(/\/$/, '')
      if (p) w += ' slash ' + p.slice(1).split(/[/]/).map(x => x.replace(/[-_]/g, ' ').replace(/\./g, ' dot ')).join(' slash ')
      return w
    })
}

/* ---------- inline code inside prose ---------- */
const CALL_RE = /(?<![\w])[A-Za-z_][\w.]*\((?:[^()]|\([^()]*\))*\)/g
const DOTTED_RE = /(?<![\w.])([a-z_][\w]*)(?:\.([a-z_][\w]*))+(?![\w])/g
function inlineCode(s: string): string {
  s = s.replace(/`([^`]+)`/g, (_, c) => ' ' + speakCode(c).replace(/[.]$/, '') + ' ')
  s = s.replace(CALL_RE, m => ' ' + speakCode(m).replace(/[.]$/, '') + ' ')
  s = s.replace(DOTTED_RE, m => /\.(com|org|net|png|jpg|pdf)$/.test(m) || m.split('.').every(p => p.length === 1) ? m : m.split('.').map(p => p.includes('_') || /\d/.test(p) ? speakCode(p).replace(/[.]$/, '') : codeWord(p)).join(' dot '))
  // file names: photo.png → "photo dot P N G"
  s = s.replace(/\b([\w-]+)\.(png|jpe?g|gif|bmp|tiff?|pdf|docx?|txt|csv|py|js|ts|ipynb|html|css|json|mp3|wav|mp4|zip)\b/gi,
    (_, n, e) => `${n.replace(/[-_]/g, ' ')} dot ${/^(jpe?g)$/i.test(e) ? 'jay peg' : spell(e.toUpperCase())}`)
  // snake_case words in prose
  s = s.replace(/\b([a-z]+(?:_[a-z0-9]+)+)\b/g, m => m.split('_').join(' '))
  return s
}

/* ---------- symbols and punctuation ---------- */
function symbols(s: string): string {
  return s
    .replace(/\[\d{1,3}(?:\s*[,–-]\s*\d{1,3})*\]/g, '') // citation markers [3], [4–6]
    .replace(/\*\*|__/g, '')
    .replace(/(?<=\s|^)[*•◦▪‣·–-](?=\s)/g, ',')
    .replace(/\s+[—–]\s+|—/g, ', ')
    .replace(/(\w)–(\w)/g, '$1 to $2')
    .replace(/\band\/or\b/gi, 'and or')
    .replace(/(?<=[A-Za-z])\/(?=[A-Za-z])/g, ' ')
    .replace(/&/g, ' and ')
    .replace(/(?<=\s|^)@(?=\w)/g, 'at ')
    .replace(/#(?=\d)/g, 'number ')
    .replace(/~\s?(?=\d)/g, 'about ')
    .replace(/(?<=\s|^)~(?=\s)/g, ' approximately ')
    .replace(/\.{3}|…/g, '…')
    .replace(/[()[\]{}]/g, ',')
    .replace(/["“”]/g, '')
    .replace(/(?<![A-Za-z])'|'(?![A-Za-z])/g, '')
    .replace(/[|]/g, ',')
    .replace(/[<>]/g, ' ')
    .replace(/[_*`^\\]/g, ' ')
    .replace(/=/g, ' equals ')
    .replace(/\+/g, ' plus ')
}

function finish(s: string): string {
  s = s
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:!?…])/g, '$1')
    .replace(/([,;:])(?:\s*[,;:])+/g, '$1')
    .replace(/^[\s,;:.]+/, '')
    .replace(/,\s*([.!?])/g, '$1')
    .replace(/([,;:])(?=[^\s\d])/g, '$1 ')
    .replace(/,+$/, '')
    .trim()
  if (s && !/[.!?…:;]$/.test(s)) s += '.'
  s = s.charAt(0).toUpperCase() + s.slice(1)
  return s
}

/** Prose → speech, the main entry point. */
export function speakProse(text: string): string {
  let s = tidyChars(text)
    .replace(/\[\d{1,3}(?:\s*[,–-]\s*\d{1,3})*\]/g, '')
    .replace(/\[((?:1[5-9]|20)\d\d)\]/g, '$1')
    .replace(new RegExp(`\\b(?!${CURRENCY_CODES})([A-Z]{2,5})\\s?(\\d{3,4})\\b`, 'g'), (_, l, n) => `${spell(l)} ${paired(n)}`)
    .replace(/#(?=\d)/g, 'number ')
    .replace(/([A-Za-z])′\(([^()]*)\)/g, '$1 prime of $2')
    .replace(/\b(Fig\.|Figure|Eq\.|Eqn\.|Equation|Table|Section)\s*\((\d+(?:\.\d+)?)\)/gi, '$1 $2')
  s = applyDict(s)
  s = links(s)
  for (const [re, to] of ABBR) s = s.replace(re, to as string)
  for (const [re, to] of DAYS) s = s.replace(re, to)
  s = s.replace(/~\s?(?=\d)/g, 'about ').replace(/\s[·•|]\s/g, ', ')
  s = inlineCode(s)
  s = numbers(maths(s))
  s = words(s)
  s = symbols(s)
  return finish(s)
}

/** How long each displayed word will take to say, roughly, in spoken letters plus pauses. */
const WEIGHT_CACHE = new Map<string, string>()
export function wordWeights(words: string[], code = false): number[] {
  return words.map(w => {
    // plain words are said as written; only words with digits, symbols or capitals need the full rules
    const k = (code ? 'c' : 'p') + w
    let spoken = WEIGHT_CACHE.get(k)
    if (spoken === undefined) {
      spoken = !code && /^[A-Za-z][a-z'’]*[,.;:!?"”]?$/.test(w) ? w.replace(/[^A-Za-z'’]/g, '') : (code ? speakCode(w) : speakProse(w)).replace(/[.]$/, '')
      if (WEIGHT_CACHE.size > 50000) WEIGHT_CACHE.clear()
      WEIGHT_CACHE.set(k, spoken)
    }
    let weight = Math.max(1.5, spoken.replace(/[^a-z0-9]/gi, '').length + (spoken.split(' ').length - 1) * 0.6)
    if (/[,;:]$/.test(w)) weight += 3.5
    else if (/[.!?]$/.test(w)) weight += 4.5
    else if (/[—–]$/.test(w)) weight += 3
    return weight
  })
}
