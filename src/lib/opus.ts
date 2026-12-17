// Speech pieces as Ogg Opus: about a quarter of the size of FLAC, so uploads on a phone connection are four times
// quicker. At 32 kbps, Opus is transparent for speech, so Whisper hears the same words. Uses the browser's own
// encoder (WebCodecs); where that's missing, the caller falls back to FLAC.

const RATE = 16000
const BITRATE = 32000
const PRE_SKIP = 312 // the encoder's look-ahead, in 48 kHz samples

let supported: Promise<boolean> | null = null

/** Whether this browser can make Opus. */
export function canOpus(): Promise<boolean> {
  if (!supported) {
    const AE = (globalThis as any).AudioEncoder
    supported = !AE ? Promise.resolve(false)
      : AE.isConfigSupported({ codec: 'opus', sampleRate: RATE, numberOfChannels: 1, bitrate: BITRATE })
        .then((r: any) => !!r?.supported).catch(() => false)
  }
  return supported!
}

/** 16 kHz mono samples → an Ogg Opus file. */
export async function opus(x: Float32Array): Promise<Uint8Array> {
  const AE = (globalThis as any).AudioEncoder, AD = (globalThis as any).AudioData
  const packets: { data: Uint8Array; samples48: number }[] = []
  let failed: unknown = null
  const enc = new AE({
    output: (chunk: any) => {
      const data = new Uint8Array(chunk.byteLength)
      chunk.copyTo(data)
      packets.push({ data, samples48: Math.round(((chunk.duration ?? 20000) * 48000) / 1e6) })
    },
    error: (e: unknown) => { failed = e },
  })
  enc.configure({ codec: 'opus', sampleRate: RATE, numberOfChannels: 1, bitrate: BITRATE })
  // hand it over in one-second blocks
  for (let i = 0; i < x.length; i += RATE) {
    const part = x.slice(i, Math.min(x.length, i + RATE))
    const frame = new AD({ format: 'f32', sampleRate: RATE, numberOfFrames: part.length, numberOfChannels: 1, timestamp: Math.round((i / RATE) * 1e6), data: part })
    enc.encode(frame)
    frame.close()
  }
  await enc.flush()
  enc.close()
  if (failed || !packets.length) throw failed ?? new Error('no opus packets')
  return ogg(packets, Math.round((x.length / RATE) * 48000))
}

// ---------- the Ogg container ----------

function ogg(packets: { data: Uint8Array; samples48: number }[], total48: number): Uint8Array {
  const serial = (Math.random() * 0xffffffff) >>> 0
  const pages: Uint8Array[] = []
  let seq = 0
  const head = new Uint8Array(19)
  head.set([0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64, 1, 1]) // "OpusHead", version 1, mono
  new DataView(head.buffer).setUint16(10, PRE_SKIP, true)
  new DataView(head.buffer).setUint32(12, RATE, true)
  pages.push(page([head], 0, serial, seq++, 2))
  const vendor = new TextEncoder().encode('Listen')
  const tags = new Uint8Array(8 + 4 + vendor.length + 4)
  tags.set(new TextEncoder().encode('OpusTags'))
  new DataView(tags.buffer).setUint32(8, vendor.length, true)
  tags.set(vendor, 12)
  pages.push(page([tags], 0, serial, seq++, 0))
  // about a second of packets to a page
  let granule = PRE_SKIP
  for (let i = 0; i < packets.length;) {
    const group: Uint8Array[] = []
    let segs = 0
    while (i < packets.length && group.length < 50) {
      const need = Math.floor(packets[i].data.length / 255) + 1
      if (segs + need > 255) break
      group.push(packets[i].data); segs += need; granule += packets[i].samples48; i++
    }
    const last = i >= packets.length
    pages.push(page(group, last ? PRE_SKIP + total48 : granule, serial, seq++, last ? 4 : 0))
  }
  const out = new Uint8Array(pages.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of pages) { out.set(p, o); o += p.length }
  return out
}

function page(packets: Uint8Array[], granule: number, serial: number, seq: number, flags: number): Uint8Array {
  const lacing: number[] = []
  for (const p of packets) {
    let n = p.length
    while (n >= 255) { lacing.push(255); n -= 255 }
    lacing.push(n)
  }
  const body = packets.reduce((n, p) => n + p.length, 0)
  const out = new Uint8Array(27 + lacing.length + body)
  const v = new DataView(out.buffer)
  out.set([0x4f, 0x67, 0x67, 0x53, 0, flags]) // "OggS", version 0
  v.setUint32(6, granule >>> 0, true)
  v.setUint32(10, Math.floor(granule / 2 ** 32), true)
  v.setUint32(14, serial, true)
  v.setUint32(18, seq, true)
  out[26] = lacing.length
  out.set(lacing, 27)
  let o = 27 + lacing.length
  for (const p of packets) { out.set(p, o); o += p.length }
  v.setUint32(22, crc(out), true)
  return out
}

const TABLE = (() => {
  const t = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let r = i << 24
    for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1
    t[i] = r >>> 0
  }
  return t
})()

function crc(b: Uint8Array): number {
  let c = 0
  for (let i = 0; i < b.length; i++) c = ((c << 8) ^ TABLE[((c >>> 24) ^ b[i]) & 0xff]) >>> 0
  return c >>> 0
}
