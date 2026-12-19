#!/usr/bin/env bash
# cargo build --release, with each compiler error also shown as a GitHub annotation
set -o pipefail
cargo build --release "$@" 2>&1 | tee build.log
code=${PIPESTATUS[0]}
if [ "$code" != 0 ]; then
  awk '/^error/{e=$0; getline; getline; print "::error::" e " " $0}' build.log | head -40
fi
exit $code
