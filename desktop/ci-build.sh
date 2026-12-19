#!/usr/bin/env bash
# cargo build --release, with each compiler error also shown as a GitHub annotation
set -o pipefail
cargo build --release "$@" 2>&1 | tee build.log
code=${PIPESTATUS[0]}
if [ "$code" != 0 ]; then
  grep -E "^(error|warning: unused)" -A3 build.log | grep -E "^error|-->" | paste -d" " - - | head -40 | sed "s/^/::error::/"
fi
exit $code
