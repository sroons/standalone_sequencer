#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'EOF'
Usage:
  ./scripts/setup-pi-midi.sh --synth-match "<synth name substring>" [options]

Options:
  --synth-match <text>   Substring used to find your synth input in `aconnect -i` (required unless --skip-autoconnect).
  --rtp-name <name>      RTP-MIDI session name announced by Pi (default: RaspberryPi).
  --rtp-port <port>      RTP-MIDI base UDP port (default: 5004).
  --skip-autoconnect     Install RTP-MIDI service only; do not configure synth auto-routing.
  --force-source-build   Rebuild rtpmidid from source even if already installed.
  --help                 Show this help.
EOF
}

log() {
  printf '[setup-pi-midi] %s\n' "$*"
}

fail() {
  printf '[setup-pi-midi] ERROR: %s\n' "$*" >&2
  exit 1
}

require_cmd() {
  command -v "$1" >/dev/null 2>&1 || fail "Required command not found: $1"
}

SYNTH_MATCH=""
RTP_NAME="RaspberryPi"
RTP_PORT="5004"
SKIP_AUTOCONNECT=0
FORCE_SOURCE_BUILD=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --synth-match)
      [[ $# -ge 2 ]] || fail "Missing value for --synth-match"
      SYNTH_MATCH="$2"
      shift 2
      ;;
    --rtp-name)
      [[ $# -ge 2 ]] || fail "Missing value for --rtp-name"
      RTP_NAME="$2"
      shift 2
      ;;
    --rtp-port)
      [[ $# -ge 2 ]] || fail "Missing value for --rtp-port"
      RTP_PORT="$2"
      shift 2
      ;;
    --skip-autoconnect)
      SKIP_AUTOCONNECT=1
      shift
      ;;
    --force-source-build)
      FORCE_SOURCE_BUILD=1
      shift
      ;;
    --help|-h)
      usage
      exit 0
      ;;
    *)
      fail "Unknown argument: $1"
      ;;
  esac
done

if [[ "${EUID}" -eq 0 ]]; then
  fail "Run this script as your normal Pi user (with sudo access), not as root."
fi

if [[ "${SKIP_AUTOCONNECT}" -eq 0 && -z "${SYNTH_MATCH}" ]]; then
  fail "--synth-match is required unless you pass --skip-autoconnect."
fi

if ! [[ "${RTP_PORT}" =~ ^[0-9]+$ ]]; then
  fail "--rtp-port must be numeric."
fi

require_cmd sudo
require_cmd apt-get
require_cmd systemctl
require_cmd aconnect
require_cmd git
require_cmd cmake

log "Installing system packages..."
sudo apt-get update
sudo apt-get install -y \
  alsa-utils \
  avahi-daemon \
  build-essential \
  ca-certificates \
  cmake \
  git \
  libasound2-dev \
  libavahi-client-dev \
  libfmt-dev \
  ninja-build \
  pkg-config

log "Ensuring Avahi (mDNS) is enabled..."
sudo systemctl enable --now avahi-daemon

if command -v ufw >/dev/null 2>&1 && sudo ufw status | grep -q "Status: active"; then
  log "UFW is active; allowing RTP-MIDI and mDNS UDP ports..."
  sudo ufw allow 5004:5005/udp || true
  sudo ufw allow 5353/udp || true
fi

install_rtpmidid_from_source() {
  local src_dir="${HOME}/.local/src/rtpmidid"
  local build_dir="${src_dir}/build"

  log "Building rtpmidid from source..."
  mkdir -p "${HOME}/.local/src"
  if [[ -d "${src_dir}/.git" ]]; then
    git -C "${src_dir}" fetch --depth 1 origin
    git -C "${src_dir}" reset --hard origin/master
  else
    rm -rf "${src_dir}"
    git clone --depth 1 https://github.com/davidmoreno/rtpmidid.git "${src_dir}"
  fi

  cmake -S "${src_dir}" -B "${build_dir}" \
    -G Ninja \
    -DENABLE_TESTS=OFF \
    -DENABLE_PCH=OFF \
    -DCMAKE_BUILD_TYPE=Release
  cmake --build "${build_dir}" -j1
  sudo cmake --install "${build_dir}" --prefix /usr/local
}

if [[ "${FORCE_SOURCE_BUILD}" -eq 1 ]]; then
  install_rtpmidid_from_source
elif command -v rtpmidid >/dev/null 2>&1; then
  log "rtpmidid already installed at $(command -v rtpmidid)"
else
  if apt-cache show rtpmidid >/dev/null 2>&1; then
    log "Installing rtpmidid from apt..."
    sudo apt-get install -y rtpmidid
  else
    log "rtpmidid package not found in apt repositories."
    install_rtpmidid_from_source
  fi
fi

RTPMIDID_BIN="$(command -v rtpmidid || true)"
[[ -n "${RTPMIDID_BIN}" ]] || fail "rtpmidid is still unavailable after installation."

SERVICE_USER="${USER}"
SERVICE_GROUP="$(id -gn)"
SERVICE_HOME="${HOME}"

log "Installing systemd service for rtpmidid..."
sudo tee /etc/systemd/system/rtpmidid.service >/dev/null <<EOF
[Unit]
Description=RTP-MIDI daemon
After=network-online.target avahi-daemon.service sound.target
Wants=network-online.target avahi-daemon.service

[Service]
Type=simple
User=${SERVICE_USER}
Group=${SERVICE_GROUP}
Environment=HOME=${SERVICE_HOME}
WorkingDirectory=${SERVICE_HOME}
ExecStart=${RTPMIDID_BIN} --name ${RTP_NAME} --port ${RTP_PORT} --control /tmp/rtpmidid.sock
Restart=always
RestartSec=2

[Install]
WantedBy=multi-user.target
EOF

if [[ "${SKIP_AUTOCONNECT}" -eq 0 ]]; then
  log "Configuring auto-connect target synth match: ${SYNTH_MATCH}"
  log "Installing synth auto-connect helper..."
  sudo tee /usr/local/bin/rtpmidi-autoconnect >/dev/null <<'EOF'
#!/usr/bin/env bash
set -euo pipefail

CONFIG_FILE="/etc/default/rtpmidi-autoconnect"
[[ -f "${CONFIG_FILE}" ]] || exit 1
# shellcheck disable=SC1091
source "${CONFIG_FILE}"

: "${RTP_CLIENT_NAME:=RaspberryPi}"
: "${SYNTH_MATCH:=}"
: "${SCAN_INTERVAL:=2}"

if [[ -z "${SYNTH_MATCH}" ]]; then
  echo "SYNTH_MATCH is empty in ${CONFIG_FILE}" >&2
  exit 1
fi

find_source_port() {
  aconnect -o | awk -v client="${RTP_CLIENT_NAME}" '
    BEGIN {
      c_match = tolower(client)
      in_client = 0
      fallback = ""
    }
    $1 == "client" {
      cid = $2
      sub(":", "", cid)
      in_client = index(tolower($0), c_match) > 0
      next
    }
    in_client && $1 ~ /^[0-9]+$/ {
      port = $1
      line = $0
      sub(/^[[:space:]]+[0-9]+[[:space:]]+'\''/, "", line)
      sub(/'\''.*/, "", line)
      if (tolower(line) != c_match) {
        print cid ":" port
        exit
      }
      if (fallback == "") {
        fallback = cid ":" port
      }
    }
    END {
      if (fallback != "") {
        print fallback
      }
    }'
}

find_dest_port() {
  aconnect -i | awk -v needle="${SYNTH_MATCH}" '
    BEGIN {
      n = tolower(needle)
      in_client = 0
    }
    $1 == "client" {
      cid = $2
      sub(":", "", cid)
      in_client = index(tolower($0), n) > 0
      next
    }
    $1 ~ /^[0-9]+$/ {
      line = tolower($0)
      if (in_client || index(line, n) > 0) {
        print cid ":" $1
        exit
      }
    }'
}

is_connected() {
  local src="$1"
  local dst="$2"
  local dst_client="${dst%:*}"
  local dst_port="${dst#*:}"

  aconnect -l | awk -v src="${src}" -v dc="${dst_client}" -v dp="${dst_port}" '
    BEGIN {
      in_client = 0
      in_port = 0
      found = 0
    }
    $1 == "client" {
      cid = $2
      sub(":", "", cid)
      in_client = (cid == dc)
      in_port = 0
      next
    }
    in_client && $1 ~ /^[0-9]+$/ {
      in_port = ($1 == dp)
      next
    }
    in_client && in_port && /Connected From:/ {
      if (index($0, src) > 0) {
        found = 1
      }
    }
    END {
      exit(found ? 0 : 1)
    }'
}

while true; do
  source_port="$(find_source_port || true)"
  dest_port="$(find_dest_port || true)"

  if [[ -n "${source_port}" && -n "${dest_port}" ]]; then
    if ! is_connected "${source_port}" "${dest_port}"; then
      aconnect "${source_port}" "${dest_port}" >/dev/null 2>&1 || true
    fi
  fi

  sleep "${SCAN_INTERVAL}"
done
EOF
  sudo chmod 0755 /usr/local/bin/rtpmidi-autoconnect

  sudo tee /etc/default/rtpmidi-autoconnect >/dev/null <<EOF
RTP_CLIENT_NAME="${RTP_NAME}"
SYNTH_MATCH="${SYNTH_MATCH}"
SCAN_INTERVAL=2
EOF

  sudo tee /etc/systemd/system/rtpmidi-autoconnect.service >/dev/null <<EOF
[Unit]
Description=Auto-connect RTP-MIDI source to synth input
After=rtpmidid.service
Requires=rtpmidid.service

[Service]
Type=simple
User=${SERVICE_USER}
Group=${SERVICE_GROUP}
Environment=HOME=${SERVICE_HOME}
WorkingDirectory=${SERVICE_HOME}
ExecStart=/usr/local/bin/rtpmidi-autoconnect
Restart=always
RestartSec=2

[Install]
WantedBy=multi-user.target
EOF
fi

log "Reloading systemd and enabling services..."
sudo systemctl daemon-reload
sudo systemctl enable --now rtpmidid.service
if [[ "${SKIP_AUTOCONNECT}" -eq 0 ]]; then
  sudo systemctl enable --now rtpmidi-autoconnect.service
fi

log "Done."
log "Check status with:"
log "  systemctl status rtpmidid.service --no-pager"
if [[ "${SKIP_AUTOCONNECT}" -eq 0 ]]; then
  log "  systemctl status rtpmidi-autoconnect.service --no-pager"
  log "  cat /etc/default/rtpmidi-autoconnect"
fi
