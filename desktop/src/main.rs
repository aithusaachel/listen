//! Listen for your laptop. Hold the hotkey, speak, let go: clean text is pasted wherever you're typing.
//! Tap it twice to keep listening hands-free; tap once more (or Esc) to finish. Lives in the tray and
//! uses no processor at all while it waits.
#![cfg_attr(windows, windows_subsystem = "windows")]

mod audio;
mod config;
mod keys;
mod net;
mod overlay;
#[cfg(windows)]
mod overlay_win;
mod window;

use config::Config;
use keys::KeyEv;
use overlay::Look;
#[cfg(windows)]
use overlay_win::Overlay;
#[cfg(not(windows))]
use overlay::Overlay;
use std::sync::mpsc;
use std::thread::JoinHandle;
use std::time::{Duration, Instant};
use tao::event::{Event, StartCause, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder};
use tray_icon::menu::{CheckMenuItem, Menu, MenuEvent, MenuId, MenuItem, PredefinedMenuItem};
use tray_icon::{Icon, MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};

const TAP: Duration = Duration::from_millis(280);
const DOUBLE: Duration = Duration::from_millis(420);
/// while you keep talking, a piece is sent at each pause after this long, so only the last few seconds are left at the end
/// Whisper is most accurate on whole sentences, so anything under 10 s goes as one recording; longer ones are cut
/// only at a real pause between sentences (0.6 s), so the start is already written by the time you let go
const PIECE_AFTER: usize = audio::RATE * 10;
const PIECE_MAX: usize = audio::RATE * 28;

enum Ui { Key(KeyEv), Menu(MenuId), Done(Result<String, String>), Page(String), Tray }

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
    open: MenuItem,
    again: MenuItem,
    startup: CheckMenuItem,
    quit: MenuItem,
}

fn main() {
    // listen --try speech.wav result.txt : the real pipeline on a recording, for testing
    let args: Vec<String> = std::env::args().collect();
    if args.len() >= 4 && args[1] == "--try" { return try_file(&args[2], &args[3]); }
    #[cfg(windows)]
    if !test_mode() && install::maybe_move() { return; }
    #[cfg(windows)]
    if args.get(1).map(String::as_str) == Some("--uninstall") { return install::uninstall(); }
    // only one Listen at a time: opening it again (from Start, or the download) brings up its window
    // (automated tests use their own lock, so they can run beside the person's own Listen)
    let port = if test_mode() { 47392 } else { 47391 };
    let Ok(lock) = std::net::TcpListener::bind(("127.0.0.1", port)) else {
        let _ = std::net::TcpStream::connect(("127.0.0.1", port));
        return;
    };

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
    let p = proxy.clone();
    std::thread::spawn(move || { for c in lock.incoming() { if c.is_ok() && p.send_event(Ui::Tray).is_err() { break; } } });
    let p = proxy.clone();
    TrayIconEvent::set_event_handler(Some(move |e: TrayIconEvent| {
        if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e { let _ = p.send_event(Ui::Tray); }
    }));

    let mut tray: Option<TrayIcon> = None;
    let mut menus: Option<Menus> = None;
    let mut overlay: Option<Overlay> = None;
    let mut phase = Phase::Idle;
    let mut session: Option<Session> = None;
    let mut last = String::new();
    let mut recent: Vec<String> = vec![];
    let mut win: Option<window::Win> = None;
    let mut mictest: Option<(audio::Rec, Instant)> = None;
    let mut shown_status = String::new();
    let mut working_since: Option<Instant> = None;

    event_loop.run(move |event, target, flow| {
        match event {
            Event::NewEvents(StartCause::Init) => {
                let (t, m) = build_tray(&cfg);
                tray = Some(t); menus = Some(m);
                overlay = Some(Overlay::new(target));
                #[cfg(windows)]
                if !test_mode() { install::register(); }
                // started by hand (not with the computer): show the window
                let by_hand = !args.iter().any(|a| a == "--background");
                if cfg.started_before && by_hand && !test_mode() { win = window::Win::open(target, proxy.clone(), Ui::Page); }
                if test_mode() && std::env::var_os("LISTEN_OPEN").is_some() { win = window::Win::open(target, proxy.clone(), Ui::Page); }
                if !cfg.started_before && !test_mode() {
                    cfg.started_before = true; cfg.save();
                    set_startup(true);
                    if let Some(m) = &menus { m.startup.set_checked(true); }
                    win = window::Win::open(target, proxy.clone(), Ui::Page);
                }
            }
            Event::UserEvent(Ui::Tray) => {
                if let Some(w) = &win { w.window.set_minimized(false); w.window.set_focus(); }
                else { win = window::Win::open(target, proxy.clone(), Ui::Page); shown_status.clear(); }
            }
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => { win = None; mictest = None; }
            Event::UserEvent(Ui::Page(msg)) => {
                let v: serde_json::Value = serde_json::from_str(&msg).unwrap_or_default();
                let (cmd, val) = (v["cmd"].as_str().unwrap_or(""), v["value"].as_str().unwrap_or("").to_string());
                match cmd {
                    "hotkey" => { cfg.hotkey = val; keys::set_hotkey(cfg.hotkey()); }
                    "language" => cfg.language = val,
                    "mode" => cfg.mode = val,
                    "words" => config::set_words(&val),
                    "startup" => { set_startup(val == "1"); if let Some(m) = &menus { m.startup.set_checked(val == "1"); } }
                    "copy" => if let Some(t) = val.parse::<usize>().ok().and_then(|i| recent.get(i)) { if let Ok(mut c) = arboard::Clipboard::new() { let _ = c.set_text(t.clone()); } },
                    "help" => open(&format!("{}/#/desktop", cfg.server)),
                    "quit" => { *flow = ControlFlow::Exit; return; }
                    "mictest" => if matches!(phase, Phase::Idle) && mictest.is_none() {
                        match audio::start() {
                            Ok(r) => { mictest = Some((r, Instant::now())); if let Some(w) = &win { w.call("mic('Listening… say a few words.', '')"); } }
                            Err(e) => if let Some(w) = &win { w.call(&format!("mic({}, 'bad')", js(&format!("Couldn't open the microphone: {e}")))); },
                        }
                    },
                    _ => {}
                }
                cfg.save();
                if let Some(m) = &menus { m.status.set_text(status_line(&cfg)); }
                if let Some(t) = &tray { let _ = t.set_tooltip(Some(status_line(&cfg))); }
                if let Some(w) = &win { w.call(&format!("set({})", page_state(&cfg, &recent))); }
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
                            look(&mut overlay, Look::Listening, "");
                        }
                        Err(e) => { log(&format!("microphone failed: {e}")); show_error(&mut overlay, &menus, &e); }
                    },
                    (Phase::Holding { at }, KeyEv::Up) => {
                        if now - *at < TAP { phase = Phase::TapWait { at: now }; }
                        else { finish(&mut session, &cfg, &proxy); phase = Phase::Working; look(&mut overlay, Look::Working, ""); }
                    }
                    (Phase::TapWait { .. }, KeyEv::Down) => {
                        if let Some(s) = &mut session { s.rec.clear(); }
                        phase = Phase::HandsFree;
                        look(&mut overlay, Look::HandsFree, "");
                    }
                    (Phase::HandsFree, KeyEv::Down) => {
                        finish(&mut session, &cfg, &proxy); phase = Phase::Working; look(&mut overlay, Look::Working, "");
                    }
                    (Phase::Holding { .. } | Phase::TapWait { .. }, KeyEv::Cancel) | (Phase::Holding { .. } | Phase::TapWait { .. } | Phase::HandsFree, KeyEv::Escape) => {
                        session = None; phase = Phase::Idle; look(&mut overlay, Look::Hidden, "");
                    }
                    _ => {}
                }
            }
            Event::UserEvent(Ui::Done(r)) => {
                log(&format!("done {r:?}"));
                phase = Phase::Idle;
                match r {
                    Ok(text) if !text.trim().is_empty() => {
                        look(&mut overlay, Look::Done, "");
                        last = text.clone();
                        recent.insert(0, text.clone()); recent.truncate(5);
                        if let Some(w) = &win { w.call(&format!("set({})", page_state(&cfg, &recent))); }
                        std::thread::spawn(move || paste(&text));
                        if let Some(m) = &menus { m.again.set_enabled(true); m.status.set_text(status_line(&cfg)); }
                    }
                    Ok(_) => show_error(&mut overlay, &menus, "I didn't hear anything"),
                    Err(e) => show_error(&mut overlay, &menus, &e),
                }
            }
            Event::UserEvent(Ui::Menu(id)) => {
                let Some(m) = &menus else { return };
                if id == *m.quit.id() { *flow = ControlFlow::Exit; return; }
                if id == *m.again.id() && !last.is_empty() { let t = last.clone(); std::thread::spawn(move || { std::thread::sleep(Duration::from_millis(300)); paste(&t) }); }
                if id == *m.open.id() {
                    if let Some(w) = &win { w.window.set_minimized(false); w.window.set_focus(); }
                    else { win = window::Win::open(target, proxy.clone(), Ui::Page); shown_status.clear(); }
                }
                if id == *m.startup.id() { set_startup(m.startup.is_checked()); if let Some(w) = &win { w.call(&format!("set({})", page_state(&cfg, &recent))); } }
            }
            _ => {}
        }

        // a single tap that wasn't followed by a second: nothing to do
        if let Phase::TapWait { at } = phase {
            if at.elapsed() > DOUBLE { session = None; phase = Phase::Idle; look(&mut overlay, Look::Hidden, ""); }
        }
        // a long dictation: send what's done at a pause, while you keep talking
        if matches!(phase, Phase::Holding { .. } | Phase::HandsFree) {
            if let Some(s) = &mut session { cut_piece(s, &cfg, false); }
        }
        // the microphone check in the window: three seconds, then a verdict
        if let Some((r, at)) = &mictest {
            if let Some(w) = &win { w.call(&format!("level({})", r.level())); }
            if at.elapsed() > Duration::from_secs(3) {
                let (r, _) = mictest.take().unwrap();
                let s = r.finish();
                log(&format!("mic check: {}", audio::stats(&s)));
                let peak = s.iter().fold(0.0f32, |m, x| m.max(x.abs()));
                let mut fr: Vec<f32> = s.chunks(320).map(|c| (c.iter().map(|x| x * x).sum::<f32>() / c.len() as f32).sqrt()).collect();
                fr.sort_by(|a, b| a.partial_cmp(b).unwrap());
                let loud = fr.get(fr.len() * 9 / 10).copied().unwrap_or(0.0);
                let (msg, kind) = if peak == 0.0 { ("The microphone sent only silence. Check it isn't muted, or pick another one in Windows sound settings.", "bad") }
                    else if !audio::has_speech(&s) { ("I didn't hear you. Speak up a little, or check the right microphone is chosen in Windows sound settings.", "bad") }
                    else if loud < 0.004 { ("Listen can hear you. Your microphone is quiet, so Listen turns it up for you; for the best accuracy, raise it in Windows Settings › Sound › Input.", "good") }
                    else { ("Sounds good: Listen can hear you clearly.", "good") };
                if let Some(w) = &win { w.call(&format!("level(0)")); w.call(&format!("mic({}, '{kind}')", js(msg))); }
            }
        }
        // the window's status pill follows what's happening
        if let Some(w) = &win {
            let (st, busy) = match phase { Phase::Holding { .. } | Phase::HandsFree => ("Listening", true), Phase::Working => ("Writing", true), _ => ("Ready", false) };
            if shown_status != st { shown_status = st.into(); w.call(&format!("status('{st}', {busy})")); }
        }

        // waiting on a slow connection: say so, so it doesn't look stuck
        match (&phase, working_since) {
            (Phase::Working, None) => working_since = Some(Instant::now()),
            (Phase::Working, Some(t)) if t.elapsed() > Duration::from_millis(3500) => {
                working_since = Some(Instant::now() + Duration::from_secs(3600));
                look(&mut overlay, Look::Working, "Slow internet, still writing");
            }
            (Phase::Working, _) => {}
            _ => working_since = None,
        }

        let busy = overlay.as_ref().map_or(false, |o| o.active()) || mictest.is_some();
        if busy {
            let lv = session.as_ref().map_or(0.0, |s| s.rec.level());
            if let Some(o) = &mut overlay { o.tick(lv); }
            *flow = ControlFlow::WaitUntil(Instant::now() + Duration::from_millis(33));
        } else {
            *flow = ControlFlow::Wait;
        }
    });
}

/// LISTEN_TEST=1: for automated tests only (accepts scripted key presses, sends even a silent recording).
pub fn test_mode() -> bool { std::env::var_os("LISTEN_TEST").is_some() }
/// A short diary of what happened, kept on this computer only (listen.log next to the settings), so a problem
/// can be found instead of guessed. Holds no audio and no text, only what happened and how long it took.
pub fn log(m: &str) {
    use std::io::Write;
    let p = config::dir().join("listen.log");
    if std::fs::metadata(&p).map_or(false, |m| m.len() > 300_000) { let _ = std::fs::rename(&p, config::dir().join("listen.old.log")); }
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(p) {
        let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis();
        let _ = writeln!(f, "{}.{:03} {m}", t / 1000 % 86400, t % 1000);
    }
}

fn look(o: &mut Option<Overlay>, l: Look, msg: &str) { if let Some(o) = o { o.set(l, msg); } }

fn show_error(o: &mut Option<Overlay>, m: &Option<Menus>, e: &str) {
    log(&format!("shown to the person: {e}"));
    look(o, Look::Error, e);
    if let Some(m) = m { m.status.set_text(format!("Last try: {e}")); }
}

/// A string as a JavaScript literal.
fn js(s: &str) -> String { serde_json::to_string(s).unwrap() }

/// Everything the window shows, as JSON.
fn page_state(cfg: &Config, recent: &[String]) -> String {
    serde_json::json!({
        "hotkey": cfg.hotkey().name,
        "hotkeys": keys::hotkeys().iter().map(|h| h.name).collect::<Vec<_>>(),
        "language": cfg.language, "langs": LANGS,
        "mode": cfg.mode, "modes": MODES,
        "words": config::words(),
        "startup": startup_on(),
        "recent": recent,
    }).to_string()
}

fn status_line(cfg: &Config) -> String { format!("Hold {} and speak · tap it twice for hands-free", cfg.hotkey().name) }

/// Sends the part heard so far as its own piece, at a pause (or when it's getting long).
fn cut_piece(s: &mut Session, cfg: &Config, force: bool) {
    let all = s.rec.samples.lock().unwrap();
    let len = all.len();
    if len < s.cut { s.cut = 0; }
    let n = len - s.cut;
    if !force && (n < PIECE_AFTER || (n < PIECE_MAX && !audio::ends_in_pause(&all[s.cut..], 600))) { return; }
    let chunk = all[s.cut..].to_vec();
    drop(all);
    s.cut = len;
    let (server, lang, words) = (cfg.server.clone(), cfg.language.clone(), config::words());
    s.pieces.push(std::thread::spawn(move || {
        let clean = audio::prepare(&chunk);
        if clean.is_empty() || !audio::has_speech(&chunk) { log(&format!("piece: no speech ({})", audio::stats(&chunk))); return Ok(String::new()); }
        let enc = audio::encode(&clean);
        let t = Instant::now();
        let r = net::piece(&server, &enc, &lang, &words);
        log(&format!("piece: {} KB, {} ms, {}", enc.len() / 1024, t.elapsed().as_millis(), match &r { Ok(t) => format!("{} words", t.split_whitespace().count()), Err(e) => format!("error {e}") }));
        r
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
        log(&format!("heard {}", audio::stats(&all)));
        let rest = if cut <= all.len() { &all[cut..] } else { &all[..] };
        let t0 = Instant::now();
        let r = (|| {
            let mut before = vec![];
            for p in pieces { let t = p.join().map_err(|_| "Something went wrong".to_string())??; if !t.is_empty() { before.push(t); } }
            let clean = audio::prepare(rest);
            let clip = if test_mode() && !rest.is_empty() { Some(audio::encode(rest)) }
                else if !clean.is_empty() && audio::has_speech(rest) { Some(audio::encode(&clean)) } else { None };
            if clip.is_none() && before.is_empty() {
                if audio::stats(&all).contains("all zero") { return Err("The microphone sent only silence. Check it isn't muted".into()); }
                return Ok(String::new());
            }
            let r = net::dictate(&server, clip.as_deref(), &before.join(" "), &words, &lang, &mode);
            log(&format!("dictate: {} pieces before, last {} KB, {} ms after letting go, {}", before.len(), clip.as_ref().map_or(0, |c| c.len() / 1024), t0.elapsed().as_millis(), match &r { Ok(t) => format!("{} words", t.split_whitespace().count()), Err(e) => format!("error {e}") }));
            r
        })();
        let _ = proxy.send_event(Ui::Done(r));
    });
}

/// Puts the text where the cursor is, then gives you your clipboard back.
fn paste(text: &str) {
    // wait until the hotkey is let go, or the app would see Ctrl+Win+V
    let t = Instant::now();
    while keys::hotkey_held() && t.elapsed() < Duration::from_secs(2) { std::thread::sleep(Duration::from_millis(15)); }
    // the clipboard can be busy for a moment if another app is using it
    let mut cb = None;
    for _ in 0..20 { if let Ok(c) = arboard::Clipboard::new() { cb = Some(c); break; } std::thread::sleep(Duration::from_millis(25)); }
    let Some(mut cb) = cb else { log("paste: couldn't open the clipboard"); return };
    let old = cb.get_text().ok();
    let mut ok = false;
    for _ in 0..20 { if cb.set_text(text.to_string()).is_ok() { ok = true; break; } std::thread::sleep(Duration::from_millis(25)); }
    if !ok { log("paste: couldn't set the clipboard"); return; }
    log(&format!("paste: {} chars into {}", text.chars().count(), keys::front_app()));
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
    let open = MenuItem::new("Open Listen", true, None);
    let again = MenuItem::new("Paste the last text again", false, None);
    let startup = CheckMenuItem::new("Start with my computer", true, startup_on(), None);
    let quit = MenuItem::new("Quit Listen", true, None);
    let sep = PredefinedMenuItem::separator();
    let sep2 = PredefinedMenuItem::separator();
    let _ = menu.append_items(&[&open, &status, &sep, &again, &startup, &sep2, &quit]);
    let tray = TrayIconBuilder::new()
        .with_menu(Box::new(menu))
        .with_menu_on_left_click(false)
        .with_tooltip(status_line(cfg))
        .with_icon(icon())
        .build()
        .expect("tray icon");
    (tray, Menus { status, open, again, startup, quit })
}

/// The tray icon: the Listen logo.
fn icon() -> Icon { Icon::from_rgba(include_bytes!("../assets/tray32.rgba").to_vec(), 32, 32).expect("icon") }

fn launcher() -> Option<auto_launch::AutoLaunch> {
    let exe = std::env::current_exe().ok()?;
    #[cfg(target_os = "macos")]
    {
        // the .app bundle, not the binary inside it
        let app = exe.ancestors().find(|p| p.extension().map_or(false, |e| e == "app")).map(|p| p.to_path_buf()).unwrap_or(exe.clone());
        return Some(auto_launch::AutoLaunchBuilder::new().set_app_name("Listen").set_app_path(&app.to_string_lossy()).set_use_launch_agent(true).build().ok()?);
    }
    #[allow(unreachable_code)]
    auto_launch::AutoLaunchBuilder::new().set_app_name("Listen").set_app_path(&exe.to_string_lossy()).set_args(&["--background"]).build().ok()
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
    fn ps(script: &str) {
        use std::os::windows::process::CommandExt;
        let _ = std::process::Command::new("powershell").args(["-NoProfile", "-NonInteractive", "-Command", script]).creation_flags(0x08000000).status();
    }
    fn start_menu() -> Option<PathBuf> { Some(dirs::data_dir()?.join(r"Microsoft\Windows\Start Menu\Programs\Listen.lnk")) }
    const KEY: &str = r"HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Listen";
    /// A Start menu entry and a line in Settings > Apps, so it's a normal app you can find and remove.
    pub fn register() {
        let (Ok(me), Some(lnk)) = (std::env::current_exe(), start_menu()) else { return };
        let exe = me.to_string_lossy().replace("'", "''");
        let v = env!("CARGO_PKG_VERSION");
        if lnk.exists() && std::fs::read_to_string(me.with_file_name("registered")).ok().as_deref() == Some(v) { return; }
        let l = lnk.to_string_lossy().replace("'", "''");
        ps(&format!("$s=(New-Object -ComObject WScript.Shell).CreateShortcut('{l}');$s.TargetPath='{exe}';$s.IconLocation='{exe},0';$s.Description='Type by voice anywhere';$s.Save();            New-Item -Path '{KEY}' -Force | Out-Null;            Set-ItemProperty -Path '{KEY}' -Name DisplayName -Value 'Listen';            Set-ItemProperty -Path '{KEY}' -Name DisplayVersion -Value '{v}';            Set-ItemProperty -Path '{KEY}' -Name Publisher -Value 'Listen';            Set-ItemProperty -Path '{KEY}' -Name DisplayIcon -Value '{exe},0';            Set-ItemProperty -Path '{KEY}' -Name UninstallString -Value '\"{exe}\" --uninstall';            Set-ItemProperty -Path '{KEY}' -Name NoModify -Value 1 -Type DWord;            Set-ItemProperty -Path '{KEY}' -Name NoRepair -Value 1 -Type DWord;            Set-ItemProperty -Path '{KEY}' -Name EstimatedSize -Value 2500 -Type DWord"));
        let _ = std::fs::write(me.with_file_name("registered"), v);
    }
    /// Settings > Apps > Listen > Uninstall: stops it, removes it from start-up, Start and Apps, and deletes the program.
    pub fn uninstall() {
        let _ = std::net::TcpStream::connect("127.0.0.1:47391");
        ps(&format!("Get-Process listen -ErrorAction SilentlyContinue | Where-Object {{ $_.Id -ne {} }} | Stop-Process -Force", std::process::id()));
        super::set_startup(false);
        if let Some(l) = start_menu() { let _ = std::fs::remove_file(l); }
        ps(&format!("Remove-Item -Path '{KEY}' -Recurse -Force -ErrorAction SilentlyContinue"));
        if let Some(d) = home() {
            use std::os::windows::process::CommandExt;
            let d = d.to_string_lossy().to_string();
            let _ = std::process::Command::new("cmd").args(["/c", &format!("ping -n 3 127.0.0.1 >nul & rmdir /s /q \"{d}\"")]).creation_flags(0x08000000).spawn();
        }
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
        if n >= PIECE_AFTER && (n >= PIECE_MAX || audio::ends_in_pause(&s16[cut..end], 600)) {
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
