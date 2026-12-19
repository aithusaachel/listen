fn main() {
    // the Listen logo and name on the .exe itself (what Explorer, the taskbar and Start show)
    #[cfg(windows)]
    {
        let mut r = winresource::WindowsResource::new();
        r.set_icon("assets/listen.ico")
            .set("ProductName", "Listen")
            .set("FileDescription", "Listen: type by voice anywhere")
            .set("CompanyName", "Listen");
        if let Err(e) = r.compile() { println!("cargo:warning=no icon: {e}"); }
    }
}
