//! The microphone: opened when you first press the key and kept ready for a minute after, turned into 16 kHz
//! mono (what Whisper hears), trimmed of silence at the ends and packed as Ogg Opus before sending.

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{mpsc, Arc, Mutex};

pub const RATE: usize = 16_000;

pub struct Rec {
    pub samples: Arc<Mutex<Vec<f32>>>,
    pub level: Arc<AtomicU32>,
    active: Arc<AtomicBool>,
}

/// Half a second kept from just before the key went down, so a first word said instantly isn't lost.
const PRE: usize = RATE / 2;
/// How long the microphone stays ready after a dictation (Windows shows its microphone icon meanwhile).
const WARM_FOR: std::time::Duration = std::time::Duration::from_secs(60);

struct Warm { samples: Arc<Mutex<Vec<f32>>>, level: Arc<AtomicU32>, active: Arc<AtomicBool>, stop: mpsc::Sender<()>, last: std::time::Instant }
static WARM: Mutex<Option<Warm>> = Mutex::new(None);

impl Rec {
    pub fn level(&self) -> f32 { f32::from_bits(self.level.load(Ordering::Relaxed)) }
    pub fn clear(&self) { self.samples.lock().unwrap().clear(); }
    /// Stops listening and hands back everything heard. The microphone stays ready for a minute.
    pub fn finish(self) -> Vec<f32> {
        let out = std::mem::take(&mut *self.samples.lock().unwrap());
        self.release();
        out
    }
    fn release(&self) {
        if !self.active.swap(false, Ordering::SeqCst) { return; }
        if let Some(w) = WARM.lock().unwrap().as_mut() { w.last = std::time::Instant::now(); }
        std::thread::spawn(|| {
            std::thread::sleep(WARM_FOR + std::time::Duration::from_millis(200));
            let mut g = WARM.lock().unwrap();
            let idle = g.as_ref().map_or(false, |w| !w.active.load(Ordering::SeqCst) && w.last.elapsed() >= WARM_FOR);
            if idle { if let Some(w) = g.take() { let _ = w.stop.send(()); } }
        });
    }
}

impl Drop for Rec {
    fn drop(&mut self) { self.samples.lock().unwrap().clear(); self.release(); }
}

pub fn start() -> Result<Rec, String> {
    let mut g = WARM.lock().unwrap();
    if let Some(w) = g.as_ref() {
        // already open: keep the last half second as the start of this recording
        { let mut s = w.samples.lock().unwrap(); let n = s.len(); if n > PRE { s.drain(..n - PRE); } }
        w.active.store(true, Ordering::SeqCst);
        crate::log("microphone: already open, with the last half second kept");
        return Ok(Rec { samples: w.samples.clone(), level: w.level.clone(), active: w.active.clone() });
    }
    let samples = Arc::new(Mutex::new(Vec::with_capacity(RATE * 30)));
    let level = Arc::new(AtomicU32::new(0));
    let active = Arc::new(AtomicBool::new(true));
    let (stop_tx, stop_rx) = mpsc::channel::<()>();
    let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();
    let (s2, l2, a2) = (samples.clone(), level.clone(), active.clone());
    std::thread::spawn(move || {
        let run = || -> Result<cpal::Stream, String> {
            let host = cpal::default_host();
            let dev = host.default_input_device().ok_or("No microphone found")?;
            let cfg = dev.default_input_config().map_err(|e| e.to_string())?;
            crate::log(&format!("microphone: {} · {} Hz · {} channel(s) · {:?}", dev.name().unwrap_or_default(), cfg.sample_rate().0, cfg.channels(), cfg.sample_format()));
            let ch = cfg.channels() as usize;
            let sr = cfg.sample_rate().0 as f64;
            let fmt = cfg.sample_format();
            let config: cpal::StreamConfig = cfg.into();
            let mut rs = Resampler::new(sr);
            let err = |e| crate::log(&format!("microphone error: {e}"));
            macro_rules! build {
                ($t:ty, $conv:expr) => {{
                    let (s, l, a) = (s2.clone(), l2.clone(), a2.clone());
                    dev.build_input_stream(&config, move |data: &[$t], _: &_| {
                        let conv = $conv;
                        let mut out = Vec::with_capacity(data.len() / ch / 2 + 2);
                        let mut sq = 0.0f32;
                        for frame in data.chunks(ch) {
                            let m = frame.iter().map(|x| conv(*x)).sum::<f32>() / ch as f32;
                            sq += m * m;
                            rs.push(m, &mut out);
                        }
                        let rms = (sq / (data.len() / ch).max(1) as f32).sqrt();
                        l.store(rms.to_bits(), Ordering::Relaxed);
                        let mut v = s.lock().unwrap();
                        v.extend_from_slice(&out);
                        // between dictations only the last moment is kept, never a recording
                        if !a.load(Ordering::Relaxed) && v.len() > PRE * 2 { let n = v.len(); v.drain(..n - PRE); }
                    }, err, None)
                }};
            }
            let stream = match fmt {
                cpal::SampleFormat::F32 => build!(f32, |x: f32| x),
                cpal::SampleFormat::I16 => build!(i16, |x: i16| x as f32 / 32768.0),
                cpal::SampleFormat::U16 => build!(u16, |x: u16| (x as f32 - 32768.0) / 32768.0),
                cpal::SampleFormat::I32 => build!(i32, |x: i32| x as f32 / 2147483648.0),
                f => return Err(format!("Unsupported microphone format {f:?}")),
            }
            .map_err(|e| e.to_string())?;
            stream.play().map_err(|e| e.to_string())?;
            Ok(stream)
        };
        match run() {
            Ok(stream) => {
                let _ = ready_tx.send(Ok(()));
                let _ = stop_rx.recv();
                drop(stream);
            }
            Err(e) => { let _ = ready_tx.send(Err(e)); }
        }
    });
    ready_rx.recv().map_err(|_| "Microphone stopped".to_string())??;
    *g = Some(Warm { samples: samples.clone(), level: level.clone(), active: active.clone(), stop: stop_tx, last: std::time::Instant::now() });
    Ok(Rec { samples, level, active })
}

struct Resampler { step: f64, phase: f64, taps: Vec<f32>, hist: Vec<f32>, pos: usize, prev: f32, cur: f32 }
impl Resampler {
    fn new(sr: f64) -> Resampler {
        let n = 63usize;
        let fc = (7400.0 / sr).min(0.49);
        let mut taps: Vec<f32> = (0..n).map(|i| {
            let m = i as f64 - (n - 1) as f64 / 2.0;
            let sinc = if m == 0.0 { 2.0 * fc } else { (2.0 * std::f64::consts::PI * fc * m).sin() / (std::f64::consts::PI * m) };
            let w = 0.42 - 0.5 * (2.0 * std::f64::consts::PI * i as f64 / (n - 1) as f64).cos() + 0.08 * (4.0 * std::f64::consts::PI * i as f64 / (n - 1) as f64).cos();
            (sinc * w) as f32
        }).collect();
        let sum: f32 = taps.iter().sum();
        for t in taps.iter_mut() { *t /= sum; }
        Resampler { step: RATE as f64 / sr, phase: 0.0, hist: vec![0.0; n], taps, pos: 0, prev: 0.0, cur: 0.0 }
    }
    fn push(&mut self, x: f32, out: &mut Vec<f32>) {
        let n = self.taps.len();
        self.hist[self.pos] = x;
        self.pos = (self.pos + 1) % n;
        let mut y = 0.0;
        for k in 0..n { y += self.taps[k] * self.hist[(self.pos + k) % n]; }
        self.prev = self.cur; self.cur = y;
        // output points fall between the last two filtered input samples
        self.phase += self.step;
        if self.phase >= 1.0 {
            self.phase -= 1.0;
            let f = (self.phase / self.step) as f32; // how far back from `cur` the output point is
            out.push(self.cur + (self.prev - self.cur) * f.min(1.0));
        }
    }
}

const FRAME: usize = RATE / 50; // 20 ms

fn frame_rms(s: &[f32]) -> Vec<f32> {
    s.chunks(FRAME).map(|c| (c.iter().map(|x| x * x).sum::<f32>() / c.len() as f32).sqrt()).collect()
}

/// The speech threshold for this recording: a little above its quietest stretch, but never so high that quiet
/// speech counts as silence (if you talk the whole time there's no quiet stretch to measure).
fn threshold(r: &[f32]) -> f32 {
    let mut v: Vec<f32> = r.to_vec();
    v.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let floor = v.get(v.len() / 20).copied().unwrap_or(0.0);
    // some laptop microphones are very quiet (speech at 0.002 or less), so this follows the microphone's own hiss
    (floor * 3.0).clamp(0.0008, 0.012)
}

/// Loudness figures for the log: quietest stretch, typical, loudest.
pub fn stats(s: &[f32]) -> String {
    let mut r = frame_rms(s);
    if r.is_empty() { return "empty".into(); }
    r.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let peak = s.iter().fold(0.0f32, |m, x| m.max(x.abs()));
    format!("{:.1} s, quiet {:.4}, median {:.4}, loud {:.4}, peak {:.3}, threshold {:.4}{}", s.len() as f32 / RATE as f32,
        r[r.len() / 20], r[r.len() / 2], r[r.len() * 19 / 20], peak, threshold(&r), if peak == 0.0 { " (all zero: the microphone sent silence)" } else { "" })
}

/// True if there's any speech in it at all.
pub fn has_speech(s: &[f32]) -> bool {
    let r = frame_rms(s);
    if r.is_empty() { return false; }
    let t = threshold(&r);
    r.iter().filter(|x| **x > t * 1.5).count() >= 6 // at least 120 ms clearly above the microphone's own hiss
}

/// True if the last `ms` milliseconds were quiet: a good place to cut a piece off while you're still talking.
pub fn ends_in_pause(s: &[f32], ms: usize) -> bool {
    let n = RATE * ms / 1000;
    if s.len() < n * 4 { return false; }
    let r = frame_rms(&s[s.len().saturating_sub(RATE * 20)..]);
    let t = threshold(&r);
    frame_rms(&s[s.len() - n..]).iter().all(|x| *x < t)
}

/// Cuts silence off both ends, shortens long pauses to 0.4 s, and evens out a quiet microphone.
pub fn prepare(s: &[f32]) -> Vec<f32> {
    let r = frame_rms(s);
    if r.is_empty() { return vec![]; }
    let t = threshold(&r);
    let speech: Vec<bool> = r.iter().map(|x| *x > t).collect();
    let (Some(first), Some(last)) = (speech.iter().position(|b| *b), speech.iter().rposition(|b| *b)) else { return vec![] };
    let pad = 20; // 400 ms either side: never clip the first or last word
    let (a, b) = (first.saturating_sub(pad), (last + pad + 1).min(r.len()));
    let mut out = Vec::with_capacity((b - a) * FRAME);
    let mut quiet = 0;
    for f in a..b {
        quiet = if speech[f] { 0 } else { quiet + 1 };
        if quiet > 75 { continue; } // only pauses over 1.5 s are shortened; normal pauses carry meaning (commas, full stops)
        let end = ((f + 1) * FRAME).min(s.len());
        out.extend_from_slice(&s[f * FRAME..end]);
    }
    // bring the speech up to a normal level (a quiet microphone can need 40 times), gently capping any clicks
    let mut fr = frame_rms(&out);
    fr.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let loud = fr.get(fr.len() * 9 / 10).copied().unwrap_or(0.0);
    if loud > 0.0 {
        let g = (0.12 / loud).clamp(1.0, 30.0);
        // soft limiter: loud bits are rounded off smoothly instead of clipped
        for x in out.iter_mut() { let y = *x * g; *x = if y.abs() > 0.6 { y.signum() * (0.6 + 0.38 * ((y.abs() - 0.6) / 0.38).tanh()) } else { y }; }
    }
    out
}

/// Ogg Opus at 24 kbit/s, the voice-call codec: about a seventh the size of FLAC, and Whisper hears it just as well.
pub fn encode(s: &[f32]) -> Vec<u8> {
    use ogg::writing::{PacketWriteEndInfo as End, PacketWriter};
    const FR: usize = RATE / 50; // 20 ms frames
    let mut enc = opus::Encoder::new(RATE as u32, opus::Channels::Mono, opus::Application::Voip).expect("opus");
    let _ = enc.set_bitrate(opus::Bitrate::Bits(24_000)); // small enough for a slow connection, still clear to Whisper
    let pre = enc.get_lookahead().unwrap_or(312) as u16 * 3; // in 48 kHz samples
    let serial = 0x4C49_5354;
    let mut w = PacketWriter::new(Vec::with_capacity(s.len() / 8));
    let mut head = b"OpusHead".to_vec();
    head.extend([1, 1]);
    head.extend(pre.to_le_bytes());
    head.extend((RATE as u32).to_le_bytes());
    head.extend([0, 0, 0]);
    let _ = w.write_packet(head, serial, End::EndPage, 0);
    let mut tags = b"OpusTags".to_vec();
    tags.extend(6u32.to_le_bytes());
    tags.extend(b"listen");
    tags.extend(0u32.to_le_bytes());
    let _ = w.write_packet(tags, serial, End::EndPage, 0);
    let frames = s.len().div_ceil(FR).max(1);
    for i in 0..frames {
        let mut f = s[i * FR..((i + 1) * FR).min(s.len())].to_vec();
        f.resize(FR, 0.0);
        let pkt = enc.encode_vec_float(&f, 1500).unwrap_or_default();
        let gp = pre as u64 + ((i + 1) * FR * 3) as u64;
        let end = if i + 1 == frames { End::EndStream } else if i % 50 == 49 { End::EndPage } else { End::NormalPacket };
        let _ = w.write_packet(pkt, serial, end, gp);
    }
    w.into_inner()
}

#[cfg(test)]
mod tests {
    use super::*;
    fn tone(sr: f64, hz: f64) -> f32 {
        let mut r = Resampler::new(sr);
        let mut out = vec![];
        for i in 0..(sr as usize) { r.push((2.0 * std::f64::consts::PI * hz * i as f64 / sr).sin() as f32, &mut out); }
        let tail = &out[out.len() / 2..];
        (tail.iter().map(|x| x * x).sum::<f32>() / tail.len() as f32).sqrt() * 2f32.sqrt()
    }
    #[test]
    fn keeps_speech_and_drops_what_would_alias() {
        for sr in [44100.0, 48000.0] {
            let n = RATE as f64 * 1.0;
            assert!((tone(sr, 1000.0) - 1.0).abs() < 0.03, "1 kHz at {sr}: {}", tone(sr, 1000.0));
            assert!((tone(sr, 4000.0) - 1.0).abs() < 0.08, "4 kHz at {sr}: {}", tone(sr, 4000.0));
            assert!(tone(sr, 11000.0) < 0.05, "11 kHz at {sr} should be gone: {}", tone(sr, 11000.0));
            let _ = n;
        }
    }
}
