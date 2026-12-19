//! The hotkey, watched with each system's own keyboard hook (no polling, no processor use while waiting).
//! A hotkey is a list of groups; it's "down" while one key of every group is held. Pressing any other
//! non-modifier key while it's down means it was a shortcut, not dictation, so it's cancelled.

use std::collections::BTreeSet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Mutex, OnceLock};

#[derive(Debug, Clone, Copy)]
pub enum KeyEv { Down, Up, Cancel, Escape }

pub struct Hotkey { pub name: &'static str, pub groups: &'static [&'static [u32]] }

struct State { pressed: BTreeSet<u32>, active: bool, cancelled: bool }
static STATE: Mutex<State> = Mutex::new(State { pressed: BTreeSet::new(), active: false, cancelled: false });
static COMBO: Mutex<&'static [&'static [u32]]> = Mutex::new(&[]);
static TX: OnceLock<Mutex<mpsc::Sender<KeyEv>>> = OnceLock::new();
/// set while Listen itself is pressing keys (the paste), so those aren't taken as the person's
pub static SYNTHETIC: AtomicBool = AtomicBool::new(false);

pub fn set_hotkey(h: &Hotkey) { *COMBO.lock().unwrap() = h.groups; }

pub fn start(tx: mpsc::Sender<KeyEv>) {
    let _ = TX.set(Mutex::new(tx));
    imp::run();
}

/// true while any key of the hotkey is still held
pub fn hotkey_held() -> bool {
    let combo = *COMBO.lock().unwrap();
    let s = STATE.lock().unwrap();
    combo.iter().any(|g| g.iter().any(|k| s.pressed.contains(k)))
}

fn send(e: KeyEv) {
    if let Some(tx) = TX.get() { let _ = tx.lock().unwrap().send(e); }
}

/// Called by the platform hook for every key the person presses or lets go.
fn on_key(code: u32, down: bool) {
    if SYNTHETIC.load(Ordering::Relaxed) { return; }
    let combo = *COMBO.lock().unwrap();
    let mut s = STATE.lock().unwrap();
    if down { s.pressed.insert(code); } else { s.pressed.remove(&code); }
    if combo.is_empty() { return; }
    let all = combo.iter().all(|g| g.iter().any(|k| s.pressed.contains(k)));
    let in_combo = combo.iter().any(|g| g.contains(&code));
    if down && code == imp::ESC { send(KeyEv::Escape); }
    if down && s.active && !in_combo && !imp::is_modifier(code) && code != imp::ESC {
        if !s.cancelled { s.cancelled = true; send(KeyEv::Cancel); }
        return;
    }
    if down && !s.active && all {
        // another key already held (e.g. Ctrl+Win+Left for desktops): not ours
        if s.pressed.iter().any(|k| !imp::is_modifier(*k) && !combo.iter().any(|g| g.contains(k))) { return; }
        s.active = true; s.cancelled = false;
        drop(s);
        imp::after_combo_down();
        send(KeyEv::Down);
    } else if !down && s.active && !all {
        s.active = false;
        let c = s.cancelled;
        drop(s);
        if !c { send(KeyEv::Up); }
    }
}

pub fn hotkeys() -> &'static [Hotkey] { imp::HOTKEYS }

/// The title of the window in front, for the log (so a paste into the wrong place can be seen).
pub fn front_app() -> String {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowTextW};
        let mut b = [0u16; 120];
        let n = GetWindowTextW(GetForegroundWindow(), b.as_mut_ptr(), 120);
        let t = String::from_utf16_lossy(&b[..n.max(0) as usize]);
        // only the app's name (the part after the last dash), never the document title
        return t.rsplit(" - ").next().unwrap_or("").chars().take(40).collect();
    }
    #[allow(unreachable_code)]
    String::from("the app in front")
}

/// Presses Ctrl+V (Cmd+V on a Mac) in whatever app is in front.
pub fn paste() {
    SYNTHETIC.store(true, Ordering::Relaxed);
    imp::paste();
    SYNTHETIC.store(false, Ordering::Relaxed);
}

// ---------------------------------------------------------------- Windows
#[cfg(windows)]
mod imp {
    use super::Hotkey;
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::*;
    use windows_sys::Win32::UI::WindowsAndMessaging::*;

    pub const ESC: u32 = 0x1B;
    const CTRL: &[u32] = &[0xA2, 0xA3, 0x11];
    const WIN: &[u32] = &[0x5B, 0x5C];
    const ALT: &[u32] = &[0xA4, 0xA5, 0x12];
    const RALT: &[u32] = &[0xA5];
    const RCTRL: &[u32] = &[0xA3];
    const SHIFT: &[u32] = &[0xA0, 0xA1, 0x10];
    const F9: &[u32] = &[0x78];
    pub static HOTKEYS: &[Hotkey] = &[
        Hotkey { name: "Ctrl + Win", groups: &[CTRL, WIN] },
        Hotkey { name: "Ctrl + Alt", groups: &[CTRL, ALT] },
        Hotkey { name: "Right Alt", groups: &[RALT] },
        Hotkey { name: "Right Ctrl", groups: &[RCTRL] },
        Hotkey { name: "Ctrl + Shift", groups: &[CTRL, SHIFT] },
        Hotkey { name: "F9", groups: &[F9] },
    ];

    pub fn is_modifier(k: u32) -> bool { matches!(k, 0x10 | 0x11 | 0x12 | 0x5B | 0x5C | 0xA0..=0xA5 | 0x14) }

    unsafe extern "system" fn hook(code: i32, w: usize, l: isize) -> isize {
        if code == HC_ACTION as i32 {
            let k = &*(l as *const KBDLLHOOKSTRUCT);
            // test mode (LISTEN_TEST=1) lets a script press the hotkey; our own Start-menu guard key is skipped
            if (k.flags & LLKHF_INJECTED == 0 || crate::test_mode()) && k.vkCode != 0xE8 {
                let down = w == WM_KEYDOWN as usize || w == WM_SYSKEYDOWN as usize;
                super::on_key(k.vkCode, down);
            }
        }
        CallNextHookEx(null_mut(), code, w, l)
    }

    pub fn run() {
        std::thread::spawn(|| unsafe {
            SetWindowsHookExW(WH_KEYBOARD_LL, Some(hook), GetModuleHandleW(null()), 0);
            let mut msg: MSG = std::mem::zeroed();
            while GetMessageW(&mut msg, null_mut(), 0, 0) > 0 {
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        });
    }

    fn key(vk: u16, up: bool) -> INPUT {
        let mut i: INPUT = unsafe { std::mem::zeroed() };
        i.r#type = INPUT_KEYBOARD;
        i.Anonymous.ki = KEYBDINPUT { wVk: vk, wScan: 0, dwFlags: if up { KEYEVENTF_KEYUP } else { 0 }, time: 0, dwExtraInfo: 0 };
        i
    }

    /// A harmless unassigned key, so letting go of Win doesn't open the Start menu and Alt doesn't open a menu bar.
    pub fn after_combo_down() {
        let ins = [key(0xE8, false), key(0xE8, true)];
        unsafe { SendInput(2, ins.as_ptr(), std::mem::size_of::<INPUT>() as i32) };
    }

    pub fn paste() {
        let ins = [key(0x11, false), key(0x56, false), key(0x56, true), key(0x11, true)];
        unsafe { SendInput(4, ins.as_ptr(), std::mem::size_of::<INPUT>() as i32) };
    }
}

// ---------------------------------------------------------------- macOS
#[cfg(target_os = "macos")]
mod imp {
    use super::Hotkey;
    use core_foundation::runloop::{kCFRunLoopCommonModes, CFRunLoop};
    use core_graphics::event::{CGEvent, CGEventFlags, CGEventTap, CGEventTapLocation, CGEventTapOptions, CGEventTapPlacement, CGEventType, EventField};
    use core_graphics::event_source::{CGEventSource, CGEventSourceStateID};

    pub const ESC: u32 = 53;
    const FN: &[u32] = &[63, 179];
    const ROPT: &[u32] = &[61];
    const RCMD: &[u32] = &[54];
    const CTRL: &[u32] = &[59, 62];
    const OPT: &[u32] = &[58, 61];
    const F9: &[u32] = &[101];
    pub static HOTKEYS: &[Hotkey] = &[
        Hotkey { name: "Fn (globe)", groups: &[FN] },
        Hotkey { name: "Right Option", groups: &[ROPT] },
        Hotkey { name: "Right Command", groups: &[RCMD] },
        Hotkey { name: "Control + Option", groups: &[CTRL, OPT] },
        Hotkey { name: "F9", groups: &[F9] },
    ];

    pub fn is_modifier(k: u32) -> bool { matches!(k, 54..=63 | 179) }

    fn mask(k: u32) -> u64 {
        match k {
            54 | 55 => 0x100000,      // command
            56 | 60 => 0x20000,       // shift
            57 => 0x10000,            // caps lock
            58 | 61 => 0x80000,       // option
            59 | 62 => 0x40000,       // control
            63 | 179 => 0x800000,     // fn
            _ => 0,
        }
    }

    pub fn run() {
        std::thread::spawn(|| {
            let tap = CGEventTap::new(
                CGEventTapLocation::HID,
                CGEventTapPlacement::HeadInsertEventTap,
                CGEventTapOptions::ListenOnly,
                vec![CGEventType::KeyDown, CGEventType::KeyUp, CGEventType::FlagsChanged],
                |_p, ty, ev: &CGEvent| {
                    let code = ev.get_integer_value_field(EventField::KEYBOARD_EVENT_KEYCODE) as u32;
                    match ty {
                        CGEventType::KeyDown => super::on_key(code, true),
                        CGEventType::KeyUp => super::on_key(code, false),
                        CGEventType::FlagsChanged => {
                            let m = mask(code);
                            if m != 0 { super::on_key(code, ev.get_flags().bits() & m != 0); }
                        }
                        _ => {}
                    }
                    None
                },
            );
            match tap {
                Ok(tap) => unsafe {
                    let src = tap.mach_port.create_runloop_source(0).expect("runloop source");
                    CFRunLoop::get_current().add_source(&src, kCFRunLoopCommonModes);
                    tap.enable();
                    CFRunLoop::run_current();
                },
                Err(_) => eprintln!("Listen needs Accessibility and Input Monitoring permission"),
            }
        });
    }

    pub fn after_combo_down() {}

    pub fn paste() {
        let Ok(src) = CGEventSource::new(CGEventSourceStateID::HIDSystemState) else { return };
        for down in [true, false] {
            if let Ok(e) = CGEvent::new_keyboard_event(src.clone(), 9, down) {
                e.set_flags(CGEventFlags::CGEventFlagCommand);
                e.post(CGEventTapLocation::HID);
            }
        }
    }
}

// ---------------------------------------------------------------- Linux (X11)
#[cfg(target_os = "linux")]
mod imp {
    use super::Hotkey;
    use rdev::{EventType, Key};

    // codes are our own numbering of rdev's keys
    pub const ESC: u32 = 1;
    const CTRL: &[u32] = &[10, 11];
    const SUPER: &[u32] = &[12, 13];
    const ALT: &[u32] = &[14];
    const RALT: &[u32] = &[15];
    const RCTRL: &[u32] = &[11];
    const F9: &[u32] = &[20];
    pub static HOTKEYS: &[Hotkey] = &[
        Hotkey { name: "Ctrl + Super", groups: &[CTRL, SUPER] },
        Hotkey { name: "Ctrl + Alt", groups: &[CTRL, ALT] },
        Hotkey { name: "Right Alt", groups: &[RALT] },
        Hotkey { name: "Right Ctrl", groups: &[RCTRL] },
        Hotkey { name: "F9", groups: &[F9] },
    ];

    pub fn is_modifier(k: u32) -> bool { (10..=17).contains(&k) }

    fn code(k: Key) -> u32 {
        match k {
            Key::Escape => 1,
            Key::ControlLeft => 10, Key::ControlRight => 11,
            Key::MetaLeft => 12, Key::MetaRight => 13,
            Key::Alt => 14, Key::AltGr => 15,
            Key::ShiftLeft => 16, Key::ShiftRight => 17,
            Key::F9 => 20,
            _ => 1000 + (format!("{k:?}").bytes().fold(0u32, |a, b| a.wrapping_mul(31).wrapping_add(b as u32)) % 100000),
        }
    }

    pub fn run() {
        std::thread::spawn(|| {
            let _ = rdev::listen(|e| match e.event_type {
                EventType::KeyPress(k) => super::on_key(code(k), true),
                EventType::KeyRelease(k) => super::on_key(code(k), false),
                _ => {}
            });
        });
    }

    pub fn after_combo_down() {}

    pub fn paste() {
        for ev in [EventType::KeyPress(Key::ControlLeft), EventType::KeyPress(Key::KeyV), EventType::KeyRelease(Key::KeyV), EventType::KeyRelease(Key::ControlLeft)] {
            let _ = rdev::simulate(&ev);
            std::thread::sleep(std::time::Duration::from_millis(8));
        }
    }
}
