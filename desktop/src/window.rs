//! The Listen window: settings, a box to try it in, a microphone check and what you said last.
//! It's drawn by the web view the system already has (Edge's on Windows, Safari's on Mac), made only when
//! you open it and thrown away when you close it, so it costs nothing while it's shut.

use tao::dpi::LogicalSize;
use tao::event_loop::{EventLoopProxy, EventLoopWindowTarget};
use tao::window::{Icon as WinIcon, Window, WindowBuilder};
use wry::{WebView, WebViewBuilder};

const PAGE: &str = include_str!("../assets/window.html");

pub struct Win {
    pub window: Window,
    web: WebView,
}

impl Win {
    pub fn open<T: 'static>(target: &EventLoopWindowTarget<T>, proxy: EventLoopProxy<T>, wrap: fn(String) -> T) -> Option<Win> {
        let window = WindowBuilder::new()
            .with_title("Listen")
            .with_inner_size(LogicalSize::new(540.0, 720.0))
            .with_min_inner_size(LogicalSize::new(420.0, 480.0))
            .with_window_icon(icon())
            .build(target).ok()?;
        let builder = WebViewBuilder::new()
            .with_html(PAGE)
            .with_background_color((0xE6, 0xEC, 0xF8, 255))
            .with_ipc_handler(move |req| { let _ = proxy.send_event(wrap(req.body().to_string())); });
        #[cfg(not(target_os = "linux"))]
        let web = builder.build(&window).map_err(|e| crate::log(&format!("window: {e}"))).ok()?;
        #[cfg(target_os = "linux")]
        let web = {
            use tao::platform::unix::WindowExtUnix;
            use wry::WebViewBuilderExtUnix;
            builder.build_gtk(window.default_vbox()?).map_err(|e| crate::log(&format!("window: {e}"))).ok()?
        };
        // never taller than the screen it opens on
        if let Some(m) = window.current_monitor() {
            let sf = m.scale_factor();
            let avail = m.size().height as f64 / sf - 90.0;
            if avail < 720.0 { window.set_inner_size(LogicalSize::new(540.0, avail.max(480.0))); }
        }
        window.set_focus();
        Some(Win { window, web })
    }

    /// Runs `window.listen.<call>` in the page.
    pub fn call(&self, js: &str) { let _ = self.web.evaluate_script(&format!("window.listen && window.listen.{js}")); }
}

pub fn icon() -> Option<WinIcon> {
    WinIcon::from_rgba(include_bytes!("../assets/tray32.rgba").to_vec(), 32, 32).ok()
}
