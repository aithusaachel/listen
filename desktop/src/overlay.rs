//! The small pill near the bottom of the screen while you speak. Drawn by hand into a tiny window that
//! never takes the focus, so the text still lands in the app you were typing in.

#![allow(dead_code)]
use std::num::NonZeroU32;
use std::rc::Rc;
use tao::dpi::{LogicalSize, PhysicalPosition};
use tao::event_loop::EventLoopWindowTarget;
use tao::window::{Window, WindowBuilder};

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Look { Hidden, Listening, HandsFree, Working, Done, Error }

const W: f64 = 132.0;
const H: f64 = 40.0;
const INK: u32 = 0x1B2F6E;
const FIELD: u32 = 0xA3BAEE;
const PAPER: u32 = 0xE6ECF8;
const RED: u32 = 0xE0563B;

pub struct Overlay {
    window: Rc<Window>,
    surface: softbuffer::Surface<Rc<Window>, Rc<Window>>,
    _ctx: softbuffer::Context<Rc<Window>>,
    pub look: Look,
    bars: [f32; 7],
    t: f32,
    until: Option<std::time::Instant>,
}

impl Overlay {
    pub fn new<T>(target: &EventLoopWindowTarget<T>) -> Overlay {
        let mut b = WindowBuilder::new()
            .with_title("Listen")
            .with_decorations(false)
            .with_resizable(false)
            .with_always_on_top(true)
            .with_visible(false)
            .with_focused(false)
            .with_inner_size(LogicalSize::new(W, H));
        #[cfg(windows)]
        { use tao::platform::windows::WindowBuilderExtWindows; b = b.with_skip_taskbar(true); }
        #[cfg(target_os = "linux")]
        { use tao::platform::unix::WindowBuilderExtUnix; b = b.with_skip_taskbar(true); }
        let window = Rc::new(b.build(target).expect("overlay window"));
        #[cfg(windows)]
        unsafe {
            use tao::platform::windows::WindowExtWindows;
            use windows_sys::Win32::UI::WindowsAndMessaging::*;
            let hwnd = window.hwnd() as _;
            let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex | (WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TRANSPARENT | WS_EX_TOPMOST) as isize);
        }
        let ctx = softbuffer::Context::new(window.clone()).expect("draw context");
        let surface = softbuffer::Surface::new(&ctx, window.clone()).expect("draw surface");
        Overlay { window, surface, _ctx: ctx, look: Look::Hidden, bars: [0.0; 7], t: 0.0, until: None }
    }

    pub fn active(&self) -> bool { self.look != Look::Hidden }
    pub fn tick(&mut self, level: f32) {
        if let Some(u) = self.until { if std::time::Instant::now() > u { self.until = None; self.set(Look::Hidden, ""); return; } }
        self.draw(level);
    }
    pub fn set(&mut self, look: Look, _msg: &str) {
        self.until = match look {
            Look::Done => Some(std::time::Instant::now() + std::time::Duration::from_millis(700)),
            Look::Error => Some(std::time::Instant::now() + std::time::Duration::from_millis(2500)),
            _ => None,
        };
        if look == self.look { return; }
        let was = self.look;
        self.look = look;
        if look == Look::Hidden { self.hide(); return; }
        if was == Look::Hidden { self.place(); self.show(); }
        self.bars = [0.0; 7];
        self.draw(0.0);
    }

    fn place(&self) {
        let Some(m) = self.window.primary_monitor().or_else(|| self.window.current_monitor()) else { return };
        let s = m.scale_factor();
        let (pos, size) = (m.position(), m.size());
        let (w, h) = ((W * s) as i32, (H * s) as i32);
        let x = pos.x + (size.width as i32 - w) / 2;
        let y = pos.y + size.height as i32 - h - (96.0 * s) as i32;
        self.window.set_outer_position(PhysicalPosition::new(x, y));
        #[cfg(windows)]
        unsafe {
            use tao::platform::windows::WindowExtWindows;
            use windows_sys::Win32::Graphics::Gdi::{CreateRoundRectRgn, SetWindowRgn};
            let rgn = CreateRoundRectRgn(0, 0, w + 1, h + 1, h, h);
            SetWindowRgn(self.window.hwnd() as _, rgn, 1);
        }
    }

    fn show(&self) {
        #[cfg(windows)]
        unsafe {
            use tao::platform::windows::WindowExtWindows;
            use windows_sys::Win32::UI::WindowsAndMessaging::*;
            let hwnd = self.window.hwnd() as _;
            ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
        }
        #[cfg(not(windows))]
        self.window.set_visible(true);
    }

    fn hide(&self) {
        #[cfg(windows)]
        unsafe {
            use tao::platform::windows::WindowExtWindows;
            windows_sys::Win32::UI::WindowsAndMessaging::ShowWindow(self.window.hwnd() as _, windows_sys::Win32::UI::WindowsAndMessaging::SW_HIDE);
        }
        #[cfg(not(windows))]
        self.window.set_visible(false);
    }

    /// One frame. `level` is the microphone's loudness (0 to about 0.3).
    pub fn draw(&mut self, level: f32) {
        if self.look == Look::Hidden { return; }
        self.t += 1.0 / 30.0;
        let size = self.window.inner_size();
        let (w, h) = (size.width.max(1), size.height.max(1));
        let _ = self.surface.resize(NonZeroU32::new(w).unwrap(), NonZeroU32::new(h).unwrap());
        let Ok(mut buf) = self.surface.buffer_mut() else { return };
        let (wf, hf) = (w as f32, h as f32);
        let bg = if self.look == Look::Error { RED } else { INK };
        let r = hf / 2.0;
        for y in 0..h {
            for x in 0..w {
                // a pill, softened at its edge
                let (px, py) = (x as f32 + 0.5, y as f32 + 0.5);
                let cx = px.clamp(r, wf - r);
                let d = ((px - cx).powi(2) + (py - r).powi(2)).sqrt();
                let a = (r - d + 0.5).clamp(0.0, 1.0);
                buf[(y * w + x) as usize] = mix(0x000000, bg, a);
            }
        }
        let s = hf / 40.0;
        match self.look {
            Look::Listening | Look::HandsFree => {
                // a dot on the left: pale when held, filled when hands-free
                let dot = if self.look == Look::HandsFree { FIELD } else { RED };
                disc(&mut buf, w, h, 20.0 * s, hf / 2.0, 5.0 * s, dot);
                let lv = (level * 9.0).clamp(0.0, 1.0);
                for i in 0..7 {
                    let wave = ((self.t * 7.0 + i as f32 * 0.9).sin() * 0.5 + 0.5) * 0.35 + 0.65;
                    let target = lv * wave * (1.0 - (i as f32 - 3.0).abs() * 0.12);
                    self.bars[i] += (target - self.bars[i]) * 0.45;
                    let bh = (4.0 * s + self.bars[i] * 22.0 * s).min(hf - 12.0 * s);
                    let bx = 40.0 * s + i as f32 * 10.0 * s;
                    rect(&mut buf, w, h, bx, hf / 2.0 - bh / 2.0, 4.0 * s, bh, PAPER);
                }
            }
            Look::Working => {
                for i in 0..3 {
                    let p = ((self.t * 5.0 - i as f32 * 0.8).sin() * 0.5 + 0.5).powf(1.5);
                    let c = mix(INK, PAPER, 0.35 + 0.65 * p);
                    disc(&mut buf, w, h, wf / 2.0 + (i as f32 - 1.0) * 16.0 * s, hf / 2.0 - p * 3.0 * s, 4.0 * s, c);
                }
            }
            Look::Error => {
                rect(&mut buf, w, h, wf / 2.0 - 2.0 * s, hf / 2.0 - 9.0 * s, 4.0 * s, 12.0 * s, PAPER);
                disc(&mut buf, w, h, wf / 2.0, hf / 2.0 + 8.0 * s, 2.2 * s, PAPER);
            }
            Look::Done | Look::Hidden => {}
        }
        let _ = buf.present();
    }
}

fn mix(a: u32, b: u32, t: f32) -> u32 {
    let ch = |s: u32| -> u32 {
        let (x, y) = (((a >> s) & 255) as f32, ((b >> s) & 255) as f32);
        ((x + (y - x) * t).round() as u32) << s
    };
    ch(16) | ch(8) | ch(0)
}

fn disc(buf: &mut [u32], w: u32, h: u32, cx: f32, cy: f32, r: f32, c: u32) {
    let (x0, x1) = ((cx - r - 1.0).max(0.0) as u32, ((cx + r + 1.0) as u32).min(w));
    let (y0, y1) = ((cy - r - 1.0).max(0.0) as u32, ((cy + r + 1.0) as u32).min(h));
    for y in y0..y1 {
        for x in x0..x1 {
            let d = ((x as f32 + 0.5 - cx).powi(2) + (y as f32 + 0.5 - cy).powi(2)).sqrt();
            let a = (r - d + 0.5).clamp(0.0, 1.0);
            if a > 0.0 { let i = (y * w + x) as usize; buf[i] = mix(buf[i], c, a); }
        }
    }
}

fn rect(buf: &mut [u32], w: u32, h: u32, x: f32, y: f32, rw: f32, rh: f32, c: u32) {
    // rounded ends, like the bars in the app
    let r = rw / 2.0;
    disc(buf, w, h, x + r, y + r, r, c);
    disc(buf, w, h, x + r, y + rh - r, r, c);
    let (x0, x1) = (x.max(0.0) as u32, ((x + rw) as u32).min(w));
    let (y0, y1) = ((y + r).max(0.0) as u32, ((y + rh - r) as u32).min(h));
    for yy in y0..y1 { for xx in x0..x1 { buf[(yy * w + xx) as usize] = c; } }
}
