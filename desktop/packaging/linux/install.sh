#!/bin/sh
# Puts Listen in ~/.local/bin and the app menu, then starts it. No administrator needed.
set -e
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$HOME/.local/bin" "$HOME/.local/share/applications"
cp "$here/listen" "$HOME/.local/bin/listen"
chmod +x "$HOME/.local/bin/listen"
sed "s|Exec=listen|Exec=$HOME/.local/bin/listen|" "$here/listen.desktop" > "$HOME/.local/share/applications/listen.desktop"
nohup "$HOME/.local/bin/listen" >/dev/null 2>&1 &
echo "Listen is running. Hold Ctrl + Super and speak."
