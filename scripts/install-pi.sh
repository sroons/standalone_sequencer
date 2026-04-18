#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

usage() {
  cat <<'EOF'
Usage:
  ./scripts/install-pi.sh --synth-match "<synth name substring>" [setup-pi options]

Examples:
  ./scripts/install-pi.sh --synth-match "My Synth"
  ./scripts/install-pi.sh --skip-autoconnect
EOF
}

log() {
  printf '[install-pi] %s\n' "$*"
}

fail() {
  printf '[install-pi] ERROR: %s\n' "$*" >&2
  exit 1
}

if [[ "${EUID}" -eq 0 ]]; then
  fail "Run this installer as your normal Pi user (with sudo access), not as root."
fi

if [[ "${1:-}" == "--help" || "${1:-}" == "-h" ]]; then
  usage
  exit 0
fi

command -v npm >/dev/null 2>&1 || fail "npm is required. Install Node.js and npm first."

log "Running Pi MIDI setup first..."
"${SCRIPT_DIR}/setup-pi-midi.sh" "$@"

log "Installing app dependencies..."
cd "${REPO_ROOT}"
npm install

log "Building app..."
npm run build

log "Done. Pi MIDI setup and app install are complete."
