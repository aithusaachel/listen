// A small FLAC encoder for 16 kHz mono speech: lossless, and about half the size of WAV, so pieces of
// a recording upload twice as fast on mobile data. Fixed predictors (orders 0–4) with partitioned Rice
// coding; silent stretches become constant subframes of a few bytes.

const BLOCK = 4096

class Bits {
  buf = new Uint8Array(1 << 16)
  len = 0 // bytes fully written
  acc = 0 // pending bits, at most 31
  n = 0
  private room(extra: number) {
    if (this.len + extra + 8 <= this.buf.length) return
    const b = new Uint8Array(Math.max(this.buf.length * 2, this.len + extra + 1024))
    b.set(this.buf.subarray(0, this.len)); this.buf = b
  }
  /** Write the low `k` bits of `v` (k ≤ 24). */
  put(v: number, k: number) {
    if (!k) return
    this.room(4)
    this.acc = (this.acc << k) | (v & ((1 << k) - 1))
    this.n += k
    while (this.n >= 8) { this.n -= 8; this.buf[this.len++] = (this.acc >>> this.n) & 0xff }
    this.acc &= (1 << this.n) - 1
  }
  /** `q` zeros, then a one. */
  unary(q: number) {
    while (q >= 16) { this.put(0, 16); q -= 16 }
    this.put(1, q + 1)
  }
  align() { if (this.n) this.put(0, 8 - this.n) }
  bytes() { return this.buf.subarray(0, this.len) }
}

const CRC8 = new Uint8Array(256), CRC16 = new Uint16Array(256)
for (let i = 0; i < 256; i++) {
  let c = i
  for (let j = 0; j < 8; j++) c = c & 0x80 ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff
  CRC8[i] = c
  let d = i << 8
  for (let j = 0; j < 8; j++) d = d & 0x8000 ? ((d << 1) ^ 0x8005) & 0xffff : (d << 1) & 0xffff
  CRC16[i] = d
}
const crc8 = (b: Uint8Array, a: number, z: number) => { let c = 0; for (let i = a; i < z; i++) c = CRC8[c ^ b[i]]; return c }
const crc16 = (b: Uint8Array, a: number, z: number) => { let c = 0; for (let i = a; i < z; i++) c = ((c << 8) & 0xffff) ^ CRC16[(c >> 8) ^ b[i]]; return c }

/** Residual of the fixed predictor of `order` for samples x[0..n). */
function residual(x: Int32Array, order: number, out: Int32Array) {
  const n = x.length
  for (let i = order; i < n; i++) {
    switch (order) {
      case 0: out[i] = x[i]; break
      case 1: out[i] = x[i] - x[i - 1]; break
      case 2: out[i] = x[i] - 2 * x[i - 1] + x[i - 2]; break
      case 3: out[i] = x[i] - 3 * x[i - 1] + 3 * x[i - 2] - x[i - 3]; break
      default: out[i] = x[i] - 4 * x[i - 1] + 6 * x[i - 2] - 4 * x[i - 3] + x[i - 4]
    }
  }
}

const zig = (r: number) => (r >= 0 ? r * 2 : -r * 2 - 1)

/** Best Rice parameter and its cost in bits for residuals [a, z). */
function rice(res: Int32Array, a: number, z: number): [number, number] {
  let sum = 0
  for (let i = a; i < z; i++) sum += zig(res[i])
  const cnt = Math.max(1, z - a)
  let k = Math.max(0, Math.min(14, Math.floor(Math.log2(Math.max(1, sum / cnt)))))
  let best = Infinity, bestK = k
  for (const c of [k - 1, k, k + 1]) {
    if (c < 0 || c > 14) continue
    let bits = 0
    for (let i = a; i < z; i++) bits += (zig(res[i]) >>> c) + 1 + c
    if (bits < best) { best = bits; bestK = c }
  }
  return [bestK, best]
}

/** Partition order (0–6) and Rice parameters with the fewest bits. */
function plan(res: Int32Array, n: number, order: number): { p: number; ks: number[]; bits: number } {
  let best = { p: 0, ks: [0], bits: Infinity }
  for (let p = 0; p <= 6; p++) {
    const parts = 1 << p
    if (n % parts || (n >> p) <= order) break
    const size = n >> p
    const ks: number[] = []
    let bits = 6
    for (let q = 0; q < parts; q++) {
      const a = q ? q * size : order, z = (q + 1) * size
      const [k, b] = rice(res, a, z)
      ks.push(k); bits += 4 + b
    }
    if (bits < best.bits) best = { p, ks, bits }
  }
  return best
}

function frame(w: Bits, x: Int32Array, num: number) {
  const n = x.length
  const start = w.len
  // header: sync, fixed blocking; block size; 16 kHz; mono; 16 bit
  w.put(0xfff8, 16)
  const sizeCode = n === BLOCK ? 0b1100 : 0b0111
  w.put(sizeCode, 4); w.put(0b0101, 4); w.put(0, 4); w.put(0b100, 3); w.put(0, 1)
  // frame number, UTF-8 style
  if (num < 0x80) w.put(num, 8)
  else if (num < 0x800) { w.put(0xc0 | (num >> 6), 8); w.put(0x80 | (num & 0x3f), 8) }
  else if (num < 0x10000) { w.put(0xe0 | (num >> 12), 8); w.put(0x80 | ((num >> 6) & 0x3f), 8); w.put(0x80 | (num & 0x3f), 8) }
  else { w.put(0xf0 | (num >> 18), 8); w.put(0x80 | ((num >> 12) & 0x3f), 8); w.put(0x80 | ((num >> 6) & 0x3f), 8); w.put(0x80 | (num & 0x3f), 8) }
  if (sizeCode === 0b0111) w.put(n - 1, 16)
  w.put(crc8(w.buf, start, w.len), 8)

  // subframe
  let constant = true
  for (let i = 1; i < n && constant; i++) if (x[i] !== x[0]) constant = false
  if (constant) {
    w.put(0, 1); w.put(0, 6); w.put(0, 1); w.put(x[0], 16)
  } else {
    const res = new Int32Array(n)
    let bestOrder = 0, bestPlan = { p: 0, ks: [0], bits: Infinity }, bestRes = res
    for (let order = 0; order <= 4 && order < n; order++) {
      const r = order ? new Int32Array(n) : res
      residual(x, order, r)
      const pl = plan(r, n, order)
      const bits = pl.bits + order * 16
      if (bits < bestPlan.bits + bestOrder * 16) { bestOrder = order; bestPlan = pl; bestRes = r }
    }
    if (bestPlan.bits + bestOrder * 16 >= n * 16) {
      // verbatim is smaller (noise)
      w.put(0, 1); w.put(1, 6); w.put(0, 1)
      for (let i = 0; i < n; i++) w.put(x[i], 16)
    } else {
      w.put(0, 1); w.put(8 | bestOrder, 6); w.put(0, 1)
      for (let i = 0; i < bestOrder; i++) w.put(x[i], 16)
      w.put(0, 2); w.put(bestPlan.p, 4)
      const size = n >> bestPlan.p
      bestPlan.ks.forEach((k, q) => {
        w.put(k, 4)
        const a = q ? q * size : bestOrder, z = (q + 1) * size
        for (let i = a; i < z; i++) {
          const u = zig(bestRes[i])
          w.unary(u >>> k)
          if (k) w.put(u & ((1 << k) - 1), k)
        }
      })
    }
  }
  w.align()
  w.put(crc16(w.buf, start, w.len), 16)
}

/** 16 kHz mono samples (−1…1) → a FLAC file. */
export function flac(samples: Float32Array, rate = 16000): Uint8Array {
  const w = new Bits()
  w.put(0x664c6143 >>> 16, 16); w.put(0x664c6143 & 0xffff, 16) // "fLaC"
  // STREAMINFO, the last metadata block
  w.put(0x80, 8); w.put(34, 24)
  w.put(BLOCK, 16); w.put(BLOCK, 16); w.put(0, 24); w.put(0, 24)
  w.put(rate >> 4, 16); w.put(rate & 0xf, 4); w.put(0, 3); w.put(15, 5)
  const total = samples.length
  w.put(Math.floor(total / 2 ** 32) & 0xf, 4); w.put((total >>> 16) & 0xffff, 16); w.put(total & 0xffff, 16)
  for (let i = 0; i < 16; i++) w.put(0, 8) // MD5 unknown
  const block = new Int32Array(BLOCK)
  for (let at = 0, num = 0; at < total; at += BLOCK, num++) {
    const n = Math.min(BLOCK, total - at)
    const x = n === BLOCK ? block : new Int32Array(n)
    for (let i = 0; i < n; i++) {
      const v = Math.round(samples[at + i] * 32767)
      x[i] = v > 32767 ? 32767 : v < -32768 ? -32768 : v
    }
    frame(w, x, num)
  }
  return w.bytes().slice()
}
