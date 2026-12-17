// Numbers into words, the way a person says them out loud.

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
const SCALES = ['', 'thousand', 'million', 'billion', 'trillion']

function under1000(n: number): string {
  const h = Math.floor(n / 100), r = n % 100
  const parts: string[] = []
  if (h) parts.push(ONES[h] + ' hundred')
  if (r) {
    if (h) parts.push('and')
    parts.push(r < 20 ? ONES[r] : TENS[Math.floor(r / 10)] + (r % 10 ? '-' + ONES[r % 10] : ''))
  }
  return parts.join(' ')
}

/** 1234 → "one thousand two hundred and thirty-four" */
export function cardinal(n: number): string {
  if (!Number.isFinite(n)) return String(n)
  if (n < 0) return 'minus ' + cardinal(-n)
  if (n < 20) return ONES[n]
  if (n >= 1e15) return digits(String(n))
  const out: string[] = []
  let i = 0
  while (n > 0) {
    const chunk = n % 1000
    if (chunk) out.unshift(under1000(chunk) + (SCALES[i] ? ' ' + SCALES[i] : ''))
    n = Math.floor(n / 1000); i++
  }
  // "one thousand and five": add the "and" a person would say
  if (out.length > 1 && !out[out.length - 1].includes('hundred') && /^\w/.test(out[out.length - 1]) && !/thousand|million|billion/.test(out[out.length - 1]))
    out[out.length - 1] = 'and ' + out[out.length - 1]
  return out.join(' ')
}

/** "0042" → "zero zero four two" */
export function digits(s: string): string {
  return s.split('').filter(c => /\d/.test(c)).map(d => ONES[+d]).join(' ')
}

/** 512 → "five twelve", 1024 → "ten twenty-four", 407 → "four oh seven", 400 → "four hundred".
 *  Used for image sizes, course codes and room numbers. */
export function paired(s: string): string {
  const n = +s
  if (s.length === 1 || s.length === 2 || (s.length > 1 && s.startsWith('0'))) return s.length > 2 ? digits(s) : cardinal(n)
  if (s.length === 3) {
    if (n % 100 === 0) return cardinal(n)
    const a = +s[0], rest = +s.slice(1)
    return ONES[a] + ' ' + (s[1] === '0' ? 'oh ' + ONES[+s[2]] : cardinal(rest))
  }
  if (s.length === 4) {
    if (n % 1000 === 0) return cardinal(n)
    const a = +s.slice(0, 2), b = +s.slice(2)
    if (b === 0) return cardinal(a) + ' hundred'
    if (s[0] === '2' && s[1] === '0' && n < 2010) return cardinal(n)
    return cardinal(a) + ' ' + (b < 10 ? 'oh ' + ONES[b] : cardinal(b))
  }
  return cardinal(n)
}

/** 1999 → "nineteen ninety-nine", 2026 → "twenty twenty-six", 2005 → "two thousand and five" */
export function year(n: number): string {
  if (n >= 2000 && n < 2010) return cardinal(n)
  return paired(String(n))
}

const ORD: Record<string, string> = {
  one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth',
}
export function ordinal(n: number): string {
  const w = cardinal(n)
  const m = w.match(/(\w+)$/)!
  const last = m[1]
  const o = ORD[last] ?? (last.endsWith('y') ? last.slice(0, -1) + 'ieth' : last + 'th')
  return w.slice(0, m.index) + o
}

/** "3.14" → "three point one four", "1,000,000" → "one million" */
export function decimal(s: string): string {
  const clean = s.replace(/,/g, '')
  const neg = clean.startsWith('-') || clean.startsWith('−')
  const body = clean.replace(/^[-−+]/, '')
  const [int, frac] = body.split('.')
  let w = int === '' ? 'zero' : (int.length > 15 ? digits(int) : cardinal(+int))
  if (frac !== undefined && frac !== '') w += ' point ' + digits(frac)
  return (neg ? 'minus ' : '') + w
}

const FRAC: Record<string, string> = { '1/2': 'one half', '1/3': 'one third', '2/3': 'two thirds', '1/4': 'one quarter', '3/4': 'three quarters' }
export function fraction(a: string, b: string): string {
  const k = `${a}/${b}`
  if (FRAC[k]) return FRAC[k]
  const d = +b
  if (d > 1 && d <= 10 && +a < 20) {
    const den = d === 2 ? 'half' : ordinal(d)
    return cardinal(+a) + ' ' + (+a === 1 ? den : den === 'half' ? 'halves' : den + 's')
  }
  return decimal(a) + ' over ' + decimal(b)
}
