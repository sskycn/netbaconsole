#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
node_modules/.bin/netbaui check
node tests/lint.mjs
node --test tests/*.test.mjs
node_modules/.bin/netbaui build
cargo fmt --check
cargo test --locked
cargo clippy --locked --all-targets -- -D warnings
cargo build --locked --release
export CONSOLE_BIN="${CARGO_TARGET_DIR:-target}/release/netba-console"
unset QA_URL QA_PASSWORD
node --test tests/integration.mjs tests/deploy.mjs
node_modules/.bin/playwright test "$@"
