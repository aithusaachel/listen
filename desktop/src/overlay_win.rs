//! The pill on Windows: a layered window drawn pixel by pixel with real transparency, so its edges are smooth
//! and it has a soft shadow. It never takes the focus and clicks go straight through it.

use crate::overlay::Look;
use std::ptr::{null, null_mut};
use windows_sys::Win32::Foundation::*;
use windows_sys::Win32::Graphics::Gdi::*;
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
use windows_sys::Win32::UI::WindowsAndMessaging::*;

const INK: (f32, f32, f32) = (0x1B as f32, 0x2F as f32, 0x6E as f32);
const FIELD: (f32, f32, f32) = (0xA3 as f32, 0xBA as f32, 0xEE as f32);
const PAPER: (f32, f32, f32) = (0xF2 as f32, 0xF5 as f32, 0xFC as f32);
const CORAL: (f32, f32, f32) = (0xFF as f32, 0xD7 as f32, 0x5A as f32); // the highlighter yellow, the one warm colour in Listen

pub struct Overlay {
    hwnd: HWND,
    pub look: Look,
    msg: String,
    bars: [f32; 5],
    t: f32,
    shown: f32,     // 0 hidden .. 1 fully shown
    want: bool,
    until: Option<std::time::Instant>,
}

fn wide(s: &str) -> Vec<u16> { s.encode_utf16().chain(Some(0)).collect() }

unsafe extern "system" fn proc_(h: HWND, m: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    if m == WM_MOUSEACTIVATE { return MA_NOACTIVATE as LRESULT; }
    DefWindowProcW(h, m, w, l)
}

impl Overlay {
    pub fn new<T>(_t: &tao::event_loop::EventLoopWindowTarget<T>) -> Overlay {
        unsafe {
            let inst = GetModuleHandleW(null());
            let class = wide("ListenPill");
            let wc = WNDCLASSW { style: 0, lpfnWndProc: Some(proc_), cbClsExtra: 0, cbWndExtra: 0, hInstance: inst, hIcon: null_mut(), hCursor: null_mut(), hbrBackground: null_mut(), lpszMenuName: null(), lpszClassName: class.as_ptr() };
            RegisterClassW(&wc);
            let ex = WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TRANSPARENT;
            let hwnd = CreateWindowExW(ex, class.as_ptr(), wide("").as_ptr(), WS_POPUP, 0, 0, 10, 10, null_mut(), null_mut(), inst, null());
            Overlay { hwnd, look: Look::Hidden, msg: String::new(), bars: [0.0; 5], t: 0.0, shown: 0.0, want: false, until: None }
        }
    }

    /// Shows a state with its words. Done and Error go away by themselves.
    pub fn set(&mut self, look: Look, msg: &str) {
        self.msg = msg.to_string();
        self.until = match look {
            Look::Done => Some(std::time::Instant::now() + std::time::Duration::from_millis(900)),
            Look::Error => Some(std::time::Instant::now() + std::time::Duration::from_millis(3200)),
            _ => None,
        };
        if look == Look::Hidden { self.want = false; return; }
        if self.look != look { self.bars = [0.0; 5]; }
        self.look = look;
        self.want = true;
        if self.shown == 0.0 { unsafe { ShowWindow(self.hwnd, SW_SHOWNOACTIVATE); } }
    }

    /// True while it's on screen or fading.
    pub fn active(&self) -> bool { self.want || self.shown > 0.0 }

    /// One frame (about 30 a second while shown). `level` is the microphone's loudness.
    pub fn tick(&mut self, level: f32) {
        if let Some(u) = self.until { if std::time::Instant::now() > u { self.until = None; self.want = false; } }
        let speed = if self.want { 1.0 / 4.0 } else { 1.0 / 5.0 };
        self.shown = if self.want { (self.shown + speed).min(1.0) } else { (self.shown - speed).max(0.0) };
        if self.shown == 0.0 {
            if !self.want { self.look = Look::Hidden; unsafe { ShowWindow(self.hwnd, SW_HIDE); } }
            return;
        }
        self.t += 1.0 / 30.0;
        unsafe { self.paint(level) };
    }

    unsafe fn paint(&mut self, level: f32) {
        // the screen the person is working on, its usable area and scale
        let mon = MonitorFromWindow(GetForegroundWindow(), MONITOR_DEFAULTTOPRIMARY);
        let mut mi: MONITORINFO = std::mem::zeroed();
        mi.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
        GetMonitorInfoW(mon, &mut mi);
        let (mut dx, mut dy) = (96u32, 96u32);
        GetDpiForMonitor(mon, MDT_EFFECTIVE_DPI, &mut dx, &mut dy);
        let s = dx as f32 / 96.0;

        // the words, measured in the font they'll be drawn in
        let screen = GetDC(null_mut());
        let mdc = CreateCompatibleDC(screen);
        let font = CreateFontW(-(13.0 * s) as i32, 0, 0, 0, 600, 0, 0, 0, 0, 0, 0, 4 /* antialiased */, 0, wide("Segoe UI").as_ptr());
        let old_font = SelectObject(mdc, font as _);
        let text = wide(&self.msg);
        let mut ts: SIZE = std::mem::zeroed();
        GetTextExtentPoint32W(mdc, text.as_ptr(), (text.len() - 1) as i32, &mut ts);

        // small: just the bars while you talk; words only when there is something to say
        let ph = (28.0 * s).round();
        let icon_w = 30.0 * s;
        let pw = if self.msg.is_empty() { (icon_w + 22.0 * s).round() } else { (10.0 * s + 18.0 * s + 7.0 * s + ts.cx as f32 + 14.0 * s).round() };
        let margin = (14.0 * s).round();
        let (w, h) = ((pw + margin * 2.0) as i32, (ph + margin * 2.0) as i32);

        let bi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER { biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32, biWidth: w, biHeight: -h, biPlanes: 1, biBitCount: 32, biCompression: 0, biSizeImage: 0, biXPelsPerMeter: 0, biYPelsPerMeter: 0, biClrUsed: 0, biClrImportant: 0 },
            bmiColors: [std::mem::zeroed()],
        };
        let mut bits: *mut core::ffi::c_void = null_mut();
        let dib = CreateDIBSection(mdc, &bi, DIB_RGB_COLORS, &mut bits, null_mut(), 0);
        let old_bmp = SelectObject(mdc, dib as _);
        let px = std::slice::from_raw_parts_mut(bits as *mut u32, (w * h) as usize);

        // text first, white on black, to use as a coverage mask
        px.fill(0);
        SetBkMode(mdc, TRANSPARENT as _);
        SetTextColor(mdc, 0x00FFFFFF);
        let tx = (margin + 10.0 * s + 18.0 * s + 7.0 * s) as i32;
        let ty = (margin + (ph - ts.cy as f32) / 2.0) as i32;
        TextOutW(mdc, tx, ty, text.as_ptr(), (text.len() - 1) as i32);
        GdiFlush();
        let mask: Vec<f32> = px.iter().map(|p| ((p >> 8) & 255) as f32 / 255.0).collect();

        // then the picture: shadow, pill, icon, words
        let mut img = vec![[0f32; 4]; (w * h) as usize]; // premultiplied r g b a, 0..1
        let (x0, y0) = (margin, margin);
        let rise = (1.0 - ease(self.shown)) * 8.0 * s;
        for y in 0..h {
            for x in 0..w {
                let (fx, fy) = (x as f32 + 0.5, y as f32 + 0.5 - rise);
                let i = (y * w + x) as usize;
                // soft shadow, a little below
                let ds = capsule(fx, fy - 3.0 * s, x0, y0, pw, ph);
                let sh = 0.26 * (1.0 - smooth(0.0, 11.0 * s, ds.max(0.0)));
                blend(&mut img[i], (10.0, 18.0, 45.0), sh);
                let d = capsule(fx, fy, x0, y0, pw, ph);
                let cov = (0.5 - d).clamp(0.0, 1.0);
                if cov > 0.0 {
                    blend(&mut img[i], INK, cov);
                    // a hairline of light at the edge
                    let edge = (1.0 - (d + 1.2 * s).abs() / (0.9 * s)).clamp(0.0, 1.0) * 0.10;
                    blend(&mut img[i], PAPER, edge * cov);
                }
                let m = mask.get((y * w + x - (rise.round() as i32) * 0).max(0) as usize).copied().unwrap_or(0.0);
                if m > 0.0 && cov > 0.0 { blend(&mut img[i], PAPER, m * 0.96); }
            }
        }
        // the icon on the left
        let cx = if self.msg.is_empty() { x0 + pw / 2.0 } else { x0 + 10.0 * s + 9.0 * s };
        let cy = y0 + ph / 2.0 + rise;
        match self.look {
            Look::Listening | Look::HandsFree => {
                let lv = (level * 40.0).clamp(0.0, 1.0).sqrt();
                for (k, b) in self.bars.iter_mut().enumerate() {
                    let shape = [0.55, 0.85, 1.0, 0.85, 0.55][k];
                    let wob = ((self.t * 9.0 + k as f32 * 1.3).sin() * 0.5 + 0.5) * 0.45 + 0.55;
                    let target = lv * shape * wob;
                    *b += (target - *b) * if target > *b { 0.6 } else { 0.25 };
                    let bh = 3.0 * s + *b * 12.0 * s;
                    let bx = cx + (k as f32 - 2.0) * 4.5 * s;
                    let col = if self.look == Look::HandsFree { CORAL } else { FIELD };
                    shape_fill(&mut img, w, h, |fx, fy| { let (dx, dy) = ((fx - bx).abs() - 0.0, (fy - cy).abs() - (bh / 2.0 - 1.25 * s)); seg_d(dx, dy, 1.25 * s) }, col);
                }
            }
            Look::Working => {
                for k in 0..3 {
                    let p = ((self.t * 6.0 - k as f32 * 0.9).sin() * 0.5 + 0.5).powf(1.4);
                    let bx = cx + (k as f32 - 1.0) * 6.5 * s;
                    let by = cy - p * 2.5 * s;
                    let col = mix(INK, FIELD, 0.35 + 0.65 * p);
                    shape_fill(&mut img, w, h, |fx, fy| ((fx - bx).powi(2) + (fy - by).powi(2)).sqrt() - 2.2 * s, col);
                }
            }
            Look::Done => {
                let (a, b, c) = ((cx - 4.5 * s, cy), (cx - 1.2 * s, cy + 3.4 * s), (cx + 5.0 * s, cy - 3.8 * s));
                shape_fill(&mut img, w, h, |fx, fy| line_d(fx, fy, a, b).min(line_d(fx, fy, b, c)) - 1.2 * s, FIELD);
            }
            Look::Error => {
                shape_fill(&mut img, w, h, |fx, fy| ((fx - cx).powi(2) + (fy - cy).powi(2)).sqrt() - 6.5 * s, CORAL);
                shape_fill(&mut img, w, h, |fx, fy| line_d(fx, fy, (cx, cy - 3.2 * s), (cx, cy + 0.6 * s)) - 1.0 * s, INK);
                shape_fill(&mut img, w, h, |fx, fy| ((fx - cx).powi(2) + (fy - cy - 3.0 * s).powi(2)).sqrt() - 1.05 * s, INK);
            }
            Look::Hidden => {}
        }
        for (p, c) in px.iter_mut().zip(img.iter()) {
            let q = |v: f32| (v.clamp(0.0, 1.0) * 255.0 + 0.5) as u32;
            *p = q(c[3]) << 24 | q(c[0]) << 16 | q(c[1]) << 8 | q(c[2]);
        }

        let work = mi.rcWork;
        let pos = POINT { x: (work.left + work.right) / 2 - w / 2, y: work.bottom - h - (10.0 * s) as i32 };
        let size = SIZE { cx: w, cy: h };
        let src = POINT { x: 0, y: 0 };
        let bf = BLENDFUNCTION { BlendOp: AC_SRC_OVER as u8, BlendFlags: 0, SourceConstantAlpha: (ease(self.shown) * 255.0) as u8, AlphaFormat: AC_SRC_ALPHA as u8 };
        UpdateLayeredWindow(self.hwnd, screen, &pos, &size, mdc, &src, 0, &bf, ULW_ALPHA);
        SetWindowPos(self.hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);

        SelectObject(mdc, old_bmp);
        SelectObject(mdc, old_font);
        DeleteObject(dib as _);
        DeleteObject(font as _);
        DeleteDC(mdc);
        ReleaseDC(null_mut(), screen);
    }
}

fn ease(t: f32) -> f32 { 1.0 - (1.0 - t).powi(3) }
fn smooth(a: f32, b: f32, x: f32) -> f32 { let t = ((x - a) / (b - a)).clamp(0.0, 1.0); t * t * (3.0 - 2.0 * t) }
fn mix(a: (f32, f32, f32), b: (f32, f32, f32), t: f32) -> (f32, f32, f32) { (a.0 + (b.0 - a.0) * t, a.1 + (b.1 - a.1) * t, a.2 + (b.2 - a.2) * t) }

/// Distance from a point to the edge of a pill (negative inside).
fn capsule(x: f32, y: f32, x0: f32, y0: f32, w: f32, h: f32) -> f32 {
    let r = h / 2.0;
    let cx = x.clamp(x0 + r, x0 + w - r);
    ((x - cx).powi(2) + (y - (y0 + r)).powi(2)).sqrt() - r
}
fn seg_d(dx: f32, dy: f32, r: f32) -> f32 { let (ax, ay) = (dx.max(0.0), dy.max(0.0)); (ax * ax + ay * ay).sqrt() + dx.max(dy).min(0.0) - r }
fn line_d(x: f32, y: f32, a: (f32, f32), b: (f32, f32)) -> f32 {
    let (vx, vy, wx, wy) = (b.0 - a.0, b.1 - a.1, x - a.0, y - a.1);
    let t = ((wx * vx + wy * vy) / (vx * vx + vy * vy)).clamp(0.0, 1.0);
    ((wx - vx * t).powi(2) + (wy - vy * t).powi(2)).sqrt()
}

fn blend(p: &mut [f32; 4], c: (f32, f32, f32), a: f32) {
    if a <= 0.0 { return; }
    let k = 1.0 - a;
    p[0] = c.0 / 255.0 * a + p[0] * k;
    p[1] = c.1 / 255.0 * a + p[1] * k;
    p[2] = c.2 / 255.0 * a + p[2] * k;
    p[3] = a + p[3] * k;
}

/// Fills a shape given by its distance function, with smooth edges.
fn shape_fill(img: &mut [[f32; 4]], w: i32, h: i32, d: impl Fn(f32, f32) -> f32, c: (f32, f32, f32)) {
    for y in 0..h {
        for x in 0..w {
            let v = d(x as f32 + 0.5, y as f32 + 0.5);
            if v < 0.5 { blend(&mut img[(y * w + x) as usize], c, (0.5 - v).clamp(0.0, 1.0)); }
        }
    }
}
