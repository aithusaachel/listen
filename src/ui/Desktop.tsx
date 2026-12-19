// "Listen for your laptop": the download page for the desktop app (desktop/), with the steps each system needs
// the first time. The app opens this page with ?ready=<hotkey> after it starts for the first time.

import { useMemo } from 'react'

type OS = 'windows' | 'mac' | 'linux'
const REL = 'https://github.com/aithusaachel/listen/releases/latest/download/'
const FILES: Record<OS, { file: string; label: string; size: string }> = {
  windows: { file: 'Listen-Windows.exe', label: 'Windows', size: 'Windows 10 and 11' },
  mac: { file: 'Listen-Mac.zip', label: 'Mac', size: 'macOS 11 or newer, Apple silicon and Intel' },
  linux: { file: 'Listen-Linux.tar.gz', label: 'Linux', size: 'Ubuntu, Fedora, Mint and others' },
}
const KEY: Record<OS, string> = { windows: 'Ctrl + Win', mac: 'Fn (globe)', linux: 'Ctrl + Super' }

function detect(): OS {
  const p = ((navigator as any).userAgentData?.platform || navigator.platform || navigator.userAgent).toLowerCase()
  if (p.includes('mac')) return 'mac'
  if (p.includes('linux') || p.includes('x11')) return 'linux'
  return 'windows'
}

export function Desktop() {
  const os = useMemo(detect, [])
  const ready = new URLSearchParams(location.hash.split('?')[1] ?? '').get('ready')
  const others = (Object.keys(FILES) as OS[]).filter(o => o !== os)
  return (
    <main className="desk">
      {ready && (
        <div className="desk-ready" role="status">
          <b>Listen is running.</b> Hold <kbd>{KEY[os]}</kbd>, speak, and let go. The text appears wherever your cursor is.
          Open Listen from the Start menu, or click its icon by the clock, any time.
        </div>
      )}
      <h1 className="say-h">Speak anywhere. <em>I'll type it.</em></h1>
      <p className="lede">Hold one key in any app (WhatsApp, Gmail, Word, your browser), say what you want to write, and let go. Clean text appears where your cursor is, with the ums and false starts taken out.</p>

      <div className="desk-get">
        <a className="desk-dl" href={REL + FILES[os].file} download>
          <span className="round" aria-hidden>↓</span><span className="pill">Download for {FILES[os].label}</span>
        </a>
        <p className="say-note">{FILES[os].size} · under 5 MB · free · starts at once, about 12 MB of memory, no processor use while it waits</p>
        <p className="desk-others">Also for {others.map((o, i) => <span key={o}>{i ? ' and ' : ''}<a className="link" href={REL + FILES[o].file} download>{FILES[o].label}</a></span>)}</p>
      </div>

      <section className="desk-steps">
        <h2>The first time</h2>
        {os === 'windows' && (
          <ol>
            <li>Open <b>Listen-Windows.exe</b>. Windows may say <i>"Windows protected your PC"</i>, because the app is new and not yet signed: click <b>More info</b>, then <b>Run anyway</b>.</li>
            <li>That's all. Listen installs itself (it's in your Start menu and in Settings › Apps like any app), opens its window so you can check your microphone, and starts with your computer.</li>
          </ol>
        )}
        {os === 'mac' && (
          <ol>
            <li>Open <b>Listen-Mac.zip</b> and drag <b>Listen</b> into <b>Applications</b>.</li>
            <li>Open it. If macOS says it can't check it, open <b>System Settings → Privacy & Security</b>, scroll down and click <b>Open Anyway</b>.</li>
            <li>Allow <b>Microphone</b>, then turn Listen on under <b>Accessibility</b> and <b>Input Monitoring</b> (same Privacy & Security page). These let it hear the key and paste for you.</li>
            <li>To use <b>Fn</b>: in <b>System Settings → Keyboard</b>, set <i>"Press 🌐 key to"</i> to <b>Do Nothing</b>. Or pick Right Option from Listen's menu.</li>
          </ol>
        )}
        {os === 'linux' && (
          <ol>
            <li>Unpack <b>Listen-Linux.tar.gz</b> and run <code>./install.sh</code> in the folder.</li>
            <li>Works fully on X11. On Wayland (the default in newer Ubuntu and Fedora) the system may block the hotkey or the paste; choose <i>Ubuntu on Xorg</i> at the login screen if it does.</li>
          </ol>
        )}
      </section>

      <section className="desk-steps">
        <h2>Using it</h2>
        <ul>
          <li><b>Hold {KEY[os]}</b>, speak, let go. A small pill at the bottom of the screen shows it's listening.</li>
          <li><b>Tap it twice</b> to keep listening without holding. Tap once more to finish, or <b>Esc</b> to throw it away.</li>
          <li>Say <i>"new line"</i>, <i>"full stop"</i> or <i>"scratch that"</i> and it's done for you.</li>
          <li>Open <b>Listen</b> from the Start menu (or click its icon by the clock) to change the key, the style (Tidy, As I said it, Shorter, Warmer, More formal) and the language, check your microphone, and add <b>names and words to expect</b> so they're spelled right.</li>
          <li>Your clipboard is put back after each paste. Nothing is kept on our servers.</li>
        </ul>
      </section>
    </main>
  )
}
