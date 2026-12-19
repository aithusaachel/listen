//! Listen for your laptop. Hold the hotkey, speak, let go: clean text is pasted wherever you're typing.
//! Tap it twice to keep listening hands-free; tap once more (or Esc) to finish. Lives in the tray and
//! uses no processor at all while it waits.
#![cfg_attr(windows, windows_subsystem = "windows")]

mod audio;
mod config;
mod keys;
mod net;
mod overlay;

use config::Config;
use keys::KeyEv;
use overlay::{Look, Overlay};
use std::sync::mpsc;
use std::thread::JoinHandle;
use std::time::{Duration, Instant};
use tao::event::{Event, StartCause};
use tao::event_loop::{ControlFlow, EventLoopBuilder};
use tray_icon::menu::{CheckMenuItem, Menu, MenuEvent, MenuId, MenuItem, PredefinedMenuItem, Submenu};
use tray_icon::{Icon, TrayIcon, TrayIconBuilder};

const TAP: Duration = Duration::from_millis(280);
const DOUBLE: Duration = Duration::from_millis(420);
/// while you keep talking, a piece is sent at each pause after this long, so only the last few seconds are left at the end
const PIECE_AFTER: usize = audio::RATE * 4;
const PIECE_MAX: usize = audio::RATE * 15;

enum Ui { Key(KeyEv), Menu(MenuId), Done(Result<String, String>) }

enum Phase {
    Idle,
    /// key is down; `at` is when
    Holding { at: Instant },
    /// a short tap: waiting to see if a second one comes
    TapWait { at: Instant },
    HandsFree,
    Working,
}

struct Session { rec: audio::Rec, cut: usize, pieces: Vec<JoinHandle<Result<String, String>>> }

const MODES: &[(&str, &str)] = &[("tidy", "Tidy"), ("said", "As I said it"), ("shorter", "Shorter"), ("warmer", "Warmer"), ("formal", "More formal")];
const LANGS: &[(&str, &str)] = &[("", "Detect the language"), ("en", "English"), ("fr", "French"), ("es", "Spanish"), ("pt", "Portuguese"), ("de", "German"), ("ar", "Arabic"), ("zh", "Chinese"), ("hi", "Hindi"), ("sw", "Swahili"), ("yo", "Yoruba"), ("ha", "Hausa")];

struct Menus {
    status: MenuItem,
    again: MenuItem,
    hotkeys: Vec<CheckMenuItem>,
    modes: Vec<CheckMenuItem>,
    langs: Vec<CheckMenuItem>,
    words: MenuItem,
    startup: CheckMenuItem,
    site: MenuItem,
    quit: MenuItem,
}

fn main() {
    // listen --try speech.wav result.txt : the real pipeline on a recording, for testing
    let args: Vec<String> = std::env::args().collect();
    if args.len() >= 4 && args[1] == "--try" { return try_file(&args[2], &args[3]); }
    #[cfg(windows)]
    if !test_mode() && install::maybe_move() { return; }
    // only one Listen at a time
    let Ok(_lock) = std::net::TcpListener::bind("127.0.0.1:47391") else { return };

    let mut cfg = Config::load();
    keys::set_hotkey(cfg.hotkey());
    #[allow(unused_mut)]
    let mut event_loop = EventLoopBuilder::<Ui>::with_user_event().build();
    #[cfg(target_os = "macos")]
    { use tao::platform::macos::{ActivationPolicy, EventLoopExtMacOS}; event_loop.set_activation_policy(ActivationPolicy::Accessory); }
    let proxy = event_loop.create_proxy();

    let (ktx, krx) = mpsc::channel::<KeyEv>();
    keys::start(ktx);
    let p = proxy.clone();
    std::thread::spawn(move || { for e in krx { if p.send_event(Ui::Key(e)).is_err() { break; } } });
    let p = proxy.clone();
    MenuEvent::set_event_handler(Some(move |e: MenuEvent| { let _ = p.send_event(Ui::Menu(e.id)); }));

    let mut tray: Option<TrayIcon> = None;
    let mut menus: Option<Menus> = None;
    let mut overlay: Option<Overlay> = None;
    let mut phase = Phase::Idle;
    let mut session: Option<Session> = None;
    let mut last = String::new();
    let mut error_until: Option<Instant> = None;

    event_loop.run(move |event, target, flow| {
        match event {
            Event::NewEvents(StartCause::Init) => {
                let (t, m) = build_tray(&cfg);
                tray = Some(t); menus = Some(m);
                overlay = Some(Overlay::new(target));
                if !cfg.started_before && !test_mode() {
                    cfg.started_before = true; cfg.save();
                    set_startup(true);
                    if let Some(m) = &menus { m.startup.set_checked(true); }
                    open(&format!("{}/#/desktop?ready={}", cfg.server, cfg.hotkey().name.replace(' ', "")));
                }
            }
            Event::UserEvent(Ui::Key(k)) => {
                let now = Instant::now();
                log(&format!("key {k:?} in {}", match phase { Phase::Idle => "idle", Phase::Holding{..} => "holding", Phase::TapWait{..} => "tapwait", Phase::HandsFree => "handsfree", Phase::Working => "working" }));
                match (&phase, k) {
                    (Phase::Idle, KeyEv::Down) => match audio::start() {
                        Ok(rec) => {
                            net::warm(&cfg.server);
                            session = Some(Session { rec, cut: 0, pieces: vec![] });
                            phase = Phase::Holding { at: now };
                            look(&mut overlay, Look::Listening);
                        }
                        Err(e) => { show_error(&mut overlay, &menus, &mut error_until, &e); }
                    },
                    (Phase::Holding { at }, KeyEv::Up) => {
                        if now - *at < TAP { phase = Phase::TapWait { at: now }; }
                        else { finish(&mut session, &cfg, &proxy); phase = Phase::Working; look(&mut overlay, Look::Working); }
                    }
                    (Phase::TapWait { .. }, KeyEv::Down) => {
                        if let Some(s) = &mut session { s.rec.clear(); }
                        phase = Phase::HandsFree;
                        look(&mut overlay, Look::HandsFree);
                    }
                    (Phase::HandsFree, KeyEv::Down) => {
                        finish(&mut session, &cfg, &proxy); phase = Phase::Working; look(&mut overlay, Look::Working);
                    }
                    (Phase::Holding { .. } | Phase::TapWait { .. }, KeyEv::Cancel) | (Phase::Holding { .. } | Phase::TapWait { .. } | Phase::HandsFree, KeyEv::Escape) => {
                        session = None; phase = Phase::Idle; look(&mut overlay, Look::Hidden);
                    }
                    _ => {}
                }
            }
            Event::UserEvent(Ui::Done(r)) => {
                log(&format!("done {r:?}"));
                phase = Phase::Idle;
                match r {
                    Ok(text) if !text.trim().is_empty() => {
                        look(&mut overlay, Look::Hidden);
                        last = text.clone();
                        std::thread::spawn(move || paste(&text));
                        if let Some(m) = &menus { m.again.set_enabled(true); }
                    }
                    Ok(_) => look(&mut overlay, Look::Hidden),
                    Err(e) => show_error(&mut overlay, &menus, &mut error_until, &e),
                }
            }
            Event::UserEvent(Ui::Menu(id)) => {
                let Some(m) = &menus else { return };
                if id == *m.quit.id() { *flow = ControlFlow::Exit; return; }
                if id == *m.again.id() && !last.is_empty() { let t = last.clone(); std::thread::spawn(move || { std::thread::sleep(Duration::from_millis(300)); paste(&t) }); }
                if id == *m.words.id() { open(&config::words_file().to_string_lossy()); }
                if id == *m.site.id() { open(&format!("{}/#/desktop", cfg.server)); }
                if id == *m.startup.id() { set_startup(m.startup.is_checked()); }
                for (i, it) in m.hotkeys.iter().enumerate() {
                    if id == *it.id() { cfg.hotkey = keys::hotkeys()[i].name.into(); keys::set_hotkey(cfg.hotkey()); }
                }
                for (i, it) in m.modes.iter().enumerate() { if id == *it.id() { cfg.mode = MODES[i].0.into(); } }
                for (i, it) in m.langs.iter().enumerate() { if id == *it.id() { cfg.language = LANGS[i].0.into(); } }
                cfg.save();
                for (i, it) in m.hotkeys.iter().enumerate() { it.set_checked(keys::hotkeys()[i].name == cfg.hotkey); }
                for (i, it) in m.modes.iter().enumerate() { it.set_checked(MODES[i].0 == cfg.mode); }
                for (i, it) in m.langs.iter().enumerate() { it.set_checked(LANGS[i].0 == cfg.language); }
                m.status.set_text(status_line(&cfg));
                if let Some(t) = &tray { let _ = t.set_tooltip(Some(status_line(&cfg))); }
            }
            _ => {}
        }

        // a single tap that wasn't followed by a second: nothing to do
        if let Phase::TapWait { at } = phase {
            if at.elapsed() > DOUBLE { session = None; phase = Phase::Idle; look(&mut overlay, Look::Hidden); }
        }
        // a long dictation: send what's done at a pause, while you keep talking
        if matches!(phase, Phase::Holding { .. } | Phase::HandsFree) {
            if let Some(s) = &mut session { cut_piece(s, &cfg, false); }
        }
        if let Some(t) = error_until { if Instant::now() > t { error_until = None; look(&mut overlay, Look::Hidden); } }

        let busy = overlay.as_ref().map_or(false, |o| o.look != Look::Hidden);
        if busy {
            let lv = session.as_ref().map_or(0.0, |s| s.rec.level());
            if let Some(o) = &mut overlay { o.draw(lv); }
            *flow = ControlFlow::WaitUntil(Instant::now() + Duration::from_millis(33));
        } else {
            *flow = ControlFlow::Wait;
        }
    });
}

/// LISTEN_TEST=1: for automated tests only (accepts scripted key presses, sends even a silent recording).
pub fn test_mode() -> bool { std::env::var_os("LISTEN_TEST").is_some() }
pub fn log(m: &str) {
    if !test_mode() { return; }
    use std::io::Write;
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(config::dir().join("test.log")) {
        let _ = writeln!(f, "{:?} {m}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() % 100000);
    }
}

fn look(o: &mut Option<Overlay>, l: Look) { if let Some(o) = o { o.set(l); } }

fn show_error(o: &mut Option<Overlay>, m: &Option<Menus>, until: &mut Option<Instant>, e: &str) {
    look(o, Look::Error);
    *until = Some(Instant::now() + Duration::from_millis(1600));
    if let Some(m) = m { m.status.set_text(format!("Last try: {e}")); }
}

fn status_line(cfg: &Config) -> String { format!("Hold {} and speak · tap it twice for hands-free", cfg.hotkey().name) }

/// Sends the part heard so far as its own piece, at a pause (or when it's getting long).
fn cut_piece(s: &mut Session, cfg: &Config, force: bool) {
    let all = s.rec.samples.lock().unwrap();
    let len = all.len();
    if len < s.cut { s.cut = 0; }
    let n = len - s.cut;
    if !force && (n < PIECE_AFTER || (n < PIECE_MAX && !audio::ends_in_pause(&all[s.cut..], 300))) { return; }
    let chunk = all[s.cut..].to_vec();
    drop(all);
    s.cut = len;
    let (server, lang, words) = (cfg.server.clone(), cfg.language.clone(), config::words());
    s.pieces.push(std::thread::spawn(move || {
        let clean = audio::prepare(&chunk);
        if clean.is_empty() || !audio::has_speech(&chunk) { return Ok(String::new()); }
        net::piece(&server, &audio::encode(&clean), &lang, &words)
    }));
}

/// Stops listening and does the rest off the main thread.
fn finish(session: &mut Option<Session>, cfg: &Config, proxy: &tao::event_loop::EventLoopProxy<Ui>) {
    let Some(s) = session.take() else { return };
    let (server, lang, mode, words) = (cfg.server.clone(), cfg.language.clone(), cfg.mode.clone(), config::words());
    let proxy = proxy.clone();
    std::thread::spawn(move || {
        let Session { rec, cut, pieces } = s;
        let all = rec.finish();
        let rest = if cut <= all.len() { &all[cut..] } else { &all[..] };
        let r = (|| {
            let mut before = vec![];
            for p in pieces { let t = p.join().map_err(|_| "Something went wrong".to_string())??; if !t.is_empty() { before.push(t); } }
            let clean = audio::prepare(rest);
            let clip = if test_mode() && !rest.is_empty() { Some(audio::encode(rest)) }
                else if !clean.is_empty() && audio::has_speech(rest) { Some(audio::encode(&clean)) } else { None };
            if clip.is_none() && before.is_empty() { return Ok(String::new()); }
            net::dictate(&server, clip.as_deref(), &before.join(" "), &words, &lang, &mode)
        })();
        let _ = proxy.send_event(Ui::Done(r));
    });
}

/// Puts the text where the cursor is, then gives you your clipboard back.
fn paste(text: &str) {
    // wait until the hotkey is let go, or the app would see Ctrl+Win+V
    let t = Instant::now();
    while keys::hotkey_held() && t.elapsed() < Duration::from_secs(2) { std::thread::sleep(Duration::from_millis(15)); }
    log(&format!("paste after {} ms wait", t.elapsed().as_millis()));
    let Ok(mut cb) = arboard::Clipboard::new() else { return };
    let old = cb.get_text().ok();
    if cb.set_text(text.to_string()).is_err() { return; }
    std::thread::sleep(Duration::from_millis(40));
    keys::paste();
    std::thread::sleep(Duration::from_millis(350));
    if let Some(old) = old {
        if cb.get_text().ok().as_deref() == Some(text) { let _ = cb.set_text(old); }
    }
}

fn build_tray(cfg: &Config) -> (TrayIcon, Menus) {
    let menu = Menu::new();
    let status = MenuItem::new(status_line(cfg), false, None);
    let again = MenuItem::new("Paste the last text again", false, None);
    let hk = Submenu::new("Hotkey", true);
    let hotkeys: Vec<_> = keys::hotkeys().iter().map(|h| CheckMenuItem::new(h.name, true, h.name == cfg.hotkey, None)).collect();
    for i in &hotkeys { let _ = hk.append(i); }
    let st = Submenu::new("Style", true);
    let modes: Vec<_> = MODES.iter().map(|(k, n)| CheckMenuItem::new(*n, true, *k == cfg.mode, None)).collect();
    for i in &modes { let _ = st.append(i); }
    let lg = Submenu::new("Language", true);
    let langs: Vec<_> = LANGS.iter().map(|(k, n)| CheckMenuItem::new(*n, true, *k == cfg.language, None)).collect();
    for i in &langs { let _ = lg.append(i); }
    let words = MenuItem::new("Names and words to expect…", true, None);
    let startup = CheckMenuItem::new("Start with my computer", true, startup_on(), None);
    let site = MenuItem::new("Help and the Listen website", true, None);
    let quit = MenuItem::new("Quit Listen", true, None);
    let sep = PredefinedMenuItem::separator();
    let sep2 = PredefinedMenuItem::separator();
    let _ = menu.append_items(&[&status, &again, &sep, &hk, &st, &lg, &words, &startup, &sep2, &site, &quit]);
    let tray = TrayIconBuilder::new()
        .with_menu(Box::new(menu))
        .with_tooltip(status_line(cfg))
        .with_icon(icon())
        .build()
        .expect("tray icon");
    (tray, Menus { status, again, hotkeys, modes, langs, words, startup, site, quit })
}

/// The tray icon: the blue field with a dark sound dot and two waves, drawn here so there's no file to ship.
fn icon() -> Icon {
    let n = 32u32;
    let mut px = vec![0u8; (n * n * 4) as usize];
    for y in 0..n {
        for x in 0..n {
            let (fx, fy) = (x as f32 + 0.5 - 16.0, y as f32 + 0.5 - 16.0);
            let d = (fx * fx + fy * fy).sqrt();
            let mut c = (0u8, 0u8, 0u8, 0u8);
            let edge = (15.5 - d).clamp(0.0, 1.0);
            if edge > 0.0 { c = (0xA3, 0xBA, 0xEE, (edge * 255.0) as u8); }
            // dot and arcs, low-left, opening up-right
            let (dx, dy) = (x as f32 + 0.5 - 11.0, y as f32 + 0.5 - 21.0);
            let dd = (dx * dx + dy * dy).sqrt();
            let ang = dy.atan2(dx);
            let in_arc = |r: f32| (dd - r).abs() < 1.6 && ang < -0.2 && ang > -1.4;
            if dd < 3.4 || in_arc(8.0) || in_arc(13.0) { c = (0x1B, 0x2F, 0x6E, 255); }
            let i = ((y * n + x) * 4) as usize;
            px[i..i + 4].copy_from_slice(&[c.0, c.1, c.2, c.3]);
        }
    }
    Icon::from_rgba(px, n, n).expect("icon")
}

fn launcher() -> Option<auto_launch::AutoLaunch> {
    let exe = std::env::current_exe().ok()?;
    #[cfg(target_os = "macos")]
    {
        // the .app bundle, not the binary inside it
        let app = exe.ancestors().find(|p| p.extension().map_or(false, |e| e == "app")).map(|p| p.to_path_buf()).unwrap_or(exe.clone());
        return Some(auto_launch::AutoLaunchBuilder::new().set_app_name("Listen").set_app_path(&app.to_string_lossy()).set_use_launch_agent(true).build().ok()?);
    }
    #[allow(unreachable_code)]
    auto_launch::AutoLaunchBuilder::new().set_app_name("Listen").set_app_path(&exe.to_string_lossy()).build().ok()
}
fn startup_on() -> bool { launcher().map_or(false, |l| l.is_enabled().unwrap_or(false)) }
fn set_startup(on: bool) { if let Some(l) = launcher() { let _ = if on { l.enable() } else { l.disable() }; } }

fn open(target: &str) {
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; let _ = std::process::Command::new("cmd").args(["/c", "start", "", target]).creation_flags(0x08000000).spawn(); }
    #[cfg(target_os = "macos")]
    { let _ = std::process::Command::new("open").arg(target).spawn(); }
    #[cfg(target_os = "linux")]
    { let _ = std::process::Command::new("xdg-open").arg(target).spawn(); }
}

#[cfg(windows)]
mod install {
    //! The download is a single file. The first time it runs it puts itself in your programs folder
    //! (no administrator needed) and starts from there, so it can start with your computer.
    use std::path::PathBuf;
    pub fn home() -> Option<PathBuf> { Some(dirs::data_local_dir()?.join("Programs").join("Listen")) }
    /// true if this copy handed over to the installed one and should stop
    pub fn maybe_move() -> bool {
        let (Ok(me), Some(dir)) = (std::env::current_exe(), home()) else { return false };
        let target = dir.join("Listen.exe");
        if me.parent().map_or(false, |p| p.eq_ignore_ascii_case_path(&dir)) { return false; }
        if std::fs::create_dir_all(&dir).is_err() { return false; }
        // an older copy may be running: it's replaced on the next start
        if std::fs::copy(&me, &target).is_err() { return false; }
        std::process::Command::new(&target).spawn().is_ok()
    }
    trait Same { fn eq_ignore_ascii_case_path(&self, o: &std::path::Path) -> bool; }
    impl Same for std::path::Path {
        fn eq_ignore_ascii_case_path(&self, o: &std::path::Path) -> bool { self.to_string_lossy().eq_ignore_ascii_case(&o.to_string_lossy()) }
    }
}

/// Runs a 16-bit WAV through exactly what a live dictation does, as if spoken in real time: pieces go off at
/// pauses while "talking", and the clock starts when the recording ends (when you'd let go of the key).
fn try_file(wav: &str, out: &str) {
    let cfg = Config::load();
    let b = std::fs::read(wav).expect("read wav");
    let ch = u16::from_le_bytes([b[22], b[23]]) as usize;
    let sr = u32::from_le_bytes([b[24], b[25], b[26], b[27]]) as f64;
    let data = b.windows(4).position(|w| w == b"data").expect("data") + 8;
    let pcm: Vec<f32> = b[data..].chunks_exact(2 * ch).map(|f| i16::from_le_bytes([f[0], f[1]]) as f32 / 32768.0).collect();
    let step = audio::RATE as f64 / sr;
    let s16: Vec<f32> = (0..(pcm.len() as f64 * step) as usize).map(|i| pcm[((i as f64 / step) as usize).min(pcm.len() - 1)]).collect();
    let words = config::words();
    let t0 = Instant::now();
    let mut pieces = vec![];
    let mut cut = 0;
    let mut sent = 0usize;
    // play it in at real speed, 100 ms at a time, cutting pieces the way the live app does
    for end in (audio::RATE / 10..=s16.len()).step_by(audio::RATE / 10) {
        let target = Duration::from_secs_f64(end as f64 / audio::RATE as f64);
        if let Some(w) = target.checked_sub(t0.elapsed()) { std::thread::sleep(w); }
        let n = end - cut;
        if n >= PIECE_AFTER && (n >= PIECE_MAX || audio::ends_in_pause(&s16[cut..end], 300)) {
            let chunk = audio::encode(&audio::prepare(&s16[cut..end]));
            sent += chunk.len();
            let (server, lang, w) = (cfg.server.clone(), cfg.language.clone(), words.clone());
            pieces.push(std::thread::spawn(move || net::piece(&server, &chunk, &lang, &w)));
            cut = end;
        }
    }
    let released = Instant::now();
    let mut before = vec![];
    for p in pieces { if let Ok(Ok(t)) = p.join() { before.push(t); } }
    let rest = audio::prepare(&s16[cut..]);
    let clip = if rest.is_empty() { None } else { Some(audio::encode(&rest)) };
    sent += clip.as_ref().map_or(0, |c| c.len());
    let r = net::dictate(&cfg.server, clip.as_deref(), &before.join(" "), &words, &cfg.language, &cfg.mode);
    let report = format!("audio {:.1} s, {} pieces while talking, {} KB sent in all
after letting go: {} ms
{:?}
",
        s16.len() as f64 / audio::RATE as f64, before.len(), sent / 1024, released.elapsed().as_millis(), r);
    let _ = std::fs::write(out, report);
}
