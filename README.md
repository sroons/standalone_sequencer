# Standalone Sequencer

Cross-platform Electron sequencer with 6 tracks:

- Tracks 1-4: CV, Gate, Control 1, Control 2
- Tracks 5-6: Gate, Control 1, Control 2

## Requirements

- Node.js 20+
- npm

## Commands

- `npm install` - install dependencies
- `npm run dev` - run Electron app in development
- `npm run typecheck` - run TypeScript checks
- `npm run lint` - run ESLint
- `npm run test` - run unit tests
- `npm run test:single -- src/core/__tests__/randomization.test.ts` - run one test file
- `npm run build` - production build (renderer + Electron main/preload)
- `npm run dist` - package distributables with electron-builder
- `npm run install:pi -- --synth-match "<synth-name>"` - Pi installer (runs `setup-pi-midi.sh` first, then app install/build)

## Implemented features

- 6-track sequencer model with per-track length up to 64 steps
- Per-output MIDI CC mapping (including gate)
- Control signal polarity (unipolar / bipolar) per control lane
- Melodic scales:
  - major, minor, pentatonic major, pentatonic minor
  - ionian, dorian, phrygian, lydian, mixolydian, aeolian, locrian
  - chromatic, quartertone
- Quartertone adjacency constraint: max 4 quartertones between adjacent steps
- Rhythm track randomization:
  - random step placement
  - random gate width
  - random control values
  - per-track time signatures
- Global clock + per-track subdivisions
- Glide rule enforcement (no adjacent glide steps)
- Ratcheting with per-track percentage target
- Per-step probability and skip
- Per-track swing
- Random seed control
- Panic button (all notes off / controller reset)
- Snapshot A/B capture and morphing
- Track link groups for synchronized edits across matching tracks
- Local storage save/load plus file-based save/load in Electron

## Raspberry Pi one-shot MIDI setup

Use `scripts/install-pi.sh` on your Pi as the installer. It runs
`scripts/setup-pi-midi.sh` first, then installs app dependencies and builds the app.

`setup-pi-midi.sh` installs/builds `rtpmidid`, configures persistent systemd
services, and auto-routes incoming RTP-MIDI to the synth name you provide.

Example:

```bash
./scripts/install-pi.sh --synth-match "My Synth"
# or
npm run install:pi -- --synth-match "My Synth"
```

Useful options:

- If you only want MIDI setup (without app install/build), run:
  `./scripts/setup-pi-midi.sh --synth-match "My Synth"`
- You can skip synth routing setup and install RTP-MIDI service only:
  `./scripts/install-pi.sh --skip-autoconnect`

## Raspberry Pi boot-time RTP-MIDI recovery (headless)

If RTP-MIDI disappears after Pi reboot, add a boot-time bootstrap service that
re-initializes Bonjour (`avahi-daemon`) and `rtpmidid`, then verifies the RTP
port is listening.

Create helper script:

```bash
sudo tee /usr/local/sbin/ensure-rtpmidi.sh >/dev/null <<'EOF'
#!/usr/bin/env bash
set -euo pipefail

systemctl restart avahi-daemon
sleep 4
systemctl restart rtpmidid

# Verify RTP-MIDI server socket (example port 5006).
ss -H -lun 'sport = :5006' | grep -q .
EOF
sudo chmod 755 /usr/local/sbin/ensure-rtpmidi.sh
```

Create one-shot bootstrap unit:

```bash
sudo tee /etc/systemd/system/rtpmidi-bootstrap.service >/dev/null <<'EOF'
[Unit]
Description=Ensure RTP-MIDI connectivity after boot
Wants=network-online.target avahi-daemon.service rtpmidid.service
After=network-online.target avahi-daemon.service rtpmidid.service

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/ensure-rtpmidi.sh

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now rtpmidi-bootstrap.service
```

Verification:

```bash
systemctl is-active avahi-daemon rtpmidid
sudo journalctl -u rtpmidi-bootstrap.service -n 80 --no-pager
```

From macOS, confirm discovery:

```bash
dns-sd -B _apple-midi._udp local
```
