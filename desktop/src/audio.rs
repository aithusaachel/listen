//! The microphone: opened only while you hold the key, turned into 16 kHz mono (what Whisper hears),
//! then trimmed of silence and packed as lossless FLAC (about half the size of WAV) before sending.

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{mpsc, Arc, Mutex};

pub const RATE: usize = 16_000;

pub struct Rec {
    pub samples: Arc<Mutex<Vec<f32>>>,
    pub level: Arc<AtomicU32>,
    stop: Option<mpsc::Sender<()>>,
}

impl Rec {
    pub fn level(&self) -> f32 { f32::from_bits(self.level.load(Ordering::Relaxed)) }
    pub fn clear(&self) { self.samples.lock().unwrap().clear(); }
    /// Stops the microphone and hands back everything heard.
    pub fn finish(mut self) -> Vec<f32> {
        if let Some(s) = self.stop.take() { let _ = s.send(()); }
        std::mem::take(&mut *self.samples.lock().unwrap())
    }
}

impl Drop for Rec {
    fn drop(&mut self) { if let Some(s) = self.stop.take() { let _ = s.send(()); } }
}

pub fn start() -> Result<Rec, String> {
    let samples = Arc::new(Mutex::new(Vec::with_capacity(RATE * 30)));
    let level = Arc::new(AtomicU32::new(0));
    let (stop_tx, stop_rx) = mpsc::channel::<()>();
    let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();
    let (s2, l2) = (samples.clone(), level.clone());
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
            let mut rs = Resampler { step: RATE as f64 / sr, phase: 0.0, sum: 0.0, n: 0 };
            let err = |e| eprintln!("microphone: {e}");
            macro_rules! build {
                ($t:ty, $conv:expr) => {{
                    let (s, l) = (s2.clone(), l2.clone());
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
                        s.lock().unwrap().extend_from_slice(&out);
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
    Ok(Rec { samples, level, stop: Some(stop_tx) })
}

struct Resampler { step: f64, phase: f64, sum: f32, n: u32 }
impl Resampler {
    /// Averages the input down to 16 kHz (a simple low-pass, plenty for speech).
    fn push(&mut self, x: f32, out: &mut Vec<f32>) {
        self.sum += x; self.n += 1; self.phase += self.step;
        if self.phase >= 1.0 { self.phase -= 1.0; out.push(self.sum / self.n as f32); self.sum = 0.0; self.n = 0; }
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
    let pad = 15; // 300 ms either side
    let (a, b) = (first.saturating_sub(pad), (last + pad + 1).min(r.len()));
    let mut out = Vec::with_capacity((b - a) * FRAME);
    let mut quiet = 0;
    for f in a..b {
        quiet = if speech[f] { 0 } else { quiet + 1 };
        if quiet > 40 { continue; } // only pauses over 0.8 s are cut short
        let end = ((f + 1) * FRAME).min(s.len());
        out.extend_from_slice(&s[f * FRAME..end]);
    }
    // bring the speech up to a normal level (a quiet microphone can need 40 times), gently capping any clicks
    let mut fr = frame_rms(&out);
    fr.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let loud = fr.get(fr.len() * 9 / 10).copied().unwrap_or(0.0);
    if loud > 0.0 {
        let g = (0.1 / loud).clamp(1.0, 40.0);
        for x in out.iter_mut() { let y = *x * g; *x = if y.abs() > 0.9 { y.signum() * (0.9 + (y.abs() - 0.9).min(1.0) * 0.08) } else { y }; }
    }
    out
}

/// Ogg Opus at 24 kbit/s, the voice-call codec: about a seventh the size of FLAC, and Whisper hears it just as well.
pub fn encode(s: &[f32]) -> Vec<u8> {
    use ogg::writing::{PacketWriteEndInfo as End, PacketWriter};
    const FR: usize = RATE / 50; // 20 ms frames
    let mut enc = opus::Encoder::new(RATE as u32, opus::Channels::Mono, opus::Application::Voip).expect("opus");
    let _ = enc.set_bitrate(opus::Bitrate::Bits(24_000));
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
