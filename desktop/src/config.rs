//! Settings, kept in a small file next to your names-and-words list.

use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Serialize, Deserialize, Clone)]
#[serde(default)]
pub struct Config {
    pub server: String,
    pub hotkey: String,
    pub mode: String,
    pub language: String,
    pub started_before: bool,
}

impl Default for Config {
    fn default() -> Self {
        Config {
            server: "https://listen-mocha.vercel.app".into(),
            hotkey: crate::keys::hotkeys()[0].name.into(),
            mode: "tidy".into(),
            language: String::new(),
            started_before: false,
        }
    }
}

pub fn dir() -> PathBuf {
    let d = dirs::config_dir().unwrap_or_else(std::env::temp_dir).join("Listen");
    let _ = std::fs::create_dir_all(&d);
    d
}

pub fn words_file() -> PathBuf {
    let p = dir().join("names-and-words.txt");
    if !p.exists() {
        let _ = std::fs::write(&p, "# Names and words Listen should expect, separated by commas or one per line.\n# For example: Dr. Asante, KNUST, Kwame Nkrumah, photosynthesis\n\n");
    }
    p
}

/// Saves the list typed in the window, keeping the explanation at the top of the file.
pub fn set_words(list: &str) {
    let body: Vec<&str> = list.split(|c| c == ',' || c == '\n').map(str::trim).filter(|w| !w.is_empty()).collect();
    let _ = std::fs::write(words_file(), format!("# Names and words Listen should expect, separated by commas or one per line.\n# For example: Dr. Asante, KNUST, Kwame Nkrumah, photosynthesis\n\n{}\n", body.join("\n")));
}

/// The word list, as one line for the speech engine.
pub fn words() -> String {
    std::fs::read_to_string(words_file()).unwrap_or_default()
        .lines().filter(|l| !l.trim_start().starts_with('#'))
        .flat_map(|l| l.split(',')).map(str::trim).filter(|w| !w.is_empty())
        .collect::<Vec<_>>().join(", ")
}

impl Config {
    pub fn load() -> Self {
        std::fs::read_to_string(dir().join("settings.json")).ok()
            .and_then(|s| serde_json::from_str::<Config>(&s).ok()).unwrap_or_default()
            .with_env()
    }
    fn with_env(mut self) -> Self {
        if let Ok(s) = std::env::var("LISTEN_SERVER") { self.server = s; }
        self
    }
    pub fn save(&self) {
        let _ = std::fs::write(dir().join("settings.json"), serde_json::to_string_pretty(self).unwrap());
    }
    pub fn hotkey(&self) -> &'static crate::keys::Hotkey {
        let all = crate::keys::hotkeys();
        all.iter().find(|h| h.name == self.hotkey).unwrap_or(&all[0])
    }
}
