//! Talking to Listen's servers. One kept-alive connection: it's opened (and the server woken) the moment
//! you press the key, so by the time you let go only the audio itself has to travel.

use std::sync::{Arc, OnceLock};
use std::time::Duration;

fn agent() -> &'static ureq::Agent {
    static A: OnceLock<ureq::Agent> = OnceLock::new();
    A.get_or_init(|| {
        let mut b = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(8))
            .timeout(Duration::from_secs(45))
            .user_agent(concat!("ListenDesktop/", env!("CARGO_PKG_VERSION")));
        if let Ok(tls) = native_tls::TlsConnector::new() { b = b.tls_connector(Arc::new(tls)); }
        b.build()
    })
}

/// Opens the connection early. Costs a few hundred bytes.
pub fn warm(server: &str) {
    let url = format!("{server}/api/dictate");
    std::thread::spawn(move || { let _ = agent().get(&url).call(); });
}

struct Form { boundary: String, body: Vec<u8> }
impl Form {
    fn new() -> Self { Form { boundary: format!("----listen{:x}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()), body: vec![] } }
    fn text(&mut self, name: &str, v: &str) {
        self.body.extend(format!("--{}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{v}\r\n", self.boundary).bytes());
    }
    fn file(&mut self, name: &str, data: &[u8]) {
        self.body.extend(format!("--{}\r\nContent-Disposition: form-data; name=\"{name}\"; filename=\"clip.ogg\"\r\nContent-Type: audio/ogg\r\n\r\n", self.boundary).bytes());
        self.body.extend_from_slice(data);
        self.body.extend(b"\r\n");
    }
    fn send(mut self, url: &str) -> Result<serde_json::Value, String> {
        self.body.extend(format!("--{}--\r\n", self.boundary).bytes());
        let ct = format!("multipart/form-data; boundary={}", self.boundary);
        match agent().post(url).set("Content-Type", &ct).send_bytes(&self.body) {
            Ok(r) => r.into_json().map_err(|e| e.to_string()),
            Err(ureq::Error::Status(code, r)) => {
                let v: serde_json::Value = r.into_json().unwrap_or_default();
                Err(v.get("error").and_then(|e| e.as_str()).map(String::from).unwrap_or(format!("The server said {code}")))
            }
            Err(_) => Err("No internet connection".into()),
        }
    }
}

/// A piece cut off while you were still talking: just the words.
pub fn piece(server: &str, audio: &[u8], language: &str, words: &str) -> Result<String, String> {
    for _ in 0..3 {
        let mut f = Form::new();
        f.file("clip", audio);
        f.text("language", language);
        f.text("prompts", &serde_json::json!([words]).to_string());
        let v = f.send(&format!("{server}/api/stt"))?;
        let r = &v["results"][0];
        if let Some(segs) = r["segments"].as_array() {
            return Ok(segs.iter().filter_map(|s| s[2].as_str()).collect::<Vec<_>>().join(" ").split_whitespace().collect::<Vec<_>>().join(" "));
        }
        let wait = r["retry"].as_f64().unwrap_or(2.0).clamp(1.0, 8.0);
        std::thread::sleep(Duration::from_secs_f64(wait));
    }
    Err("The speech service is busy".into())
}

/// The last piece plus what came before, transcribed and tidied in one trip.
pub fn dictate(server: &str, audio: Option<&[u8]>, before: &str, words: &str, language: &str, mode: &str) -> Result<String, String> {
    let (server, audio, before, words, language, mode) = (server.to_string(), audio.map(|a| a.to_vec()), before.to_string(), words.to_string(), language.to_string(), mode.to_string());
    let send = move || {
        let mut f = Form::new();
        if let Some(b) = &audio { f.file("clip", b); }
        f.text("before", &before);
        f.text("words", &words);
        f.text("language", &language);
        f.text("mode", &mode);
        f.send(&format!("{server}/api/dictate"))
    };
    let send = std::sync::Arc::new(send);
    for _ in 0..3 {
        let v = hedged(send.clone())?;
        if let Some(t) = v["text"].as_str() { return Ok(t.to_string()); }
        if let Some(w) = v["retry"].as_f64() { std::thread::sleep(Duration::from_secs_f64(w.clamp(1.0, 8.0))); continue; }
        return Err(v["error"].as_str().unwrap_or("Something went wrong").to_string());
    }
    Err("The speech service is busy".into())
}

/// On a patchy connection a request can stall for many seconds while a fresh one would go straight through. So if
/// there's no answer after 3.5 s, a second copy is sent, and whichever answers first wins.
fn hedged<F>(send: std::sync::Arc<F>) -> Result<serde_json::Value, String>
where F: Fn() -> Result<serde_json::Value, String> + Send + Sync + 'static {
    let (tx, rx) = std::sync::mpsc::channel();
    let go = |tx: std::sync::mpsc::Sender<Result<serde_json::Value, String>>, send: std::sync::Arc<F>| { std::thread::spawn(move || { let _ = tx.send(send()); }); };
    go(tx.clone(), send.clone());
    let mut left = 1;
    if let Ok(r) = rx.recv_timeout(Duration::from_millis(3500)) {
        if r.is_ok() { return r; }
        return r; // a real error (not slowness) is reported straight away
    }
    crate::log("slow answer: sending a second copy");
    go(tx.clone(), send);
    left += 1;
    drop(tx);
    let mut last = Err("No internet connection".to_string());
    for _ in 0..left { match rx.recv() { Ok(Ok(v)) => return Ok(v), Ok(e) => last = e, Err(_) => break } }
    last
}
