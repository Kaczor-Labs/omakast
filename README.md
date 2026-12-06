<div align="center">

<img src="site/public/icon.svg" alt="" width="90">

# Omakast

**A native launcher, settings app, and desktop utility suite for [Omarchy](https://omarchy.org).**
Built as a Quickshell plugin inside `omarchy-shell` for keyboard-first Linux users who want ranked search, window control, clipboard history, dictation, downloads, Spotify, and Tailnet file transfer that follow the active Omarchy theme live.

<img src="docs/screenshots/hero.png" alt="Omakast launcher" width="760">

</div>

## Status

In use on Omarchy 4 (Hyprland + `omarchy-shell`).

## Install and run

Requires Omarchy 4 with `omarchy-shell`, Hyprland, `bash`, `jq`, and `socat`.

```sh
git clone https://github.com/Kaczor-Labs/omakast.git
cd omakast
bin/omacast install          # links the plugin into omarchy-shell and ~/.local/bin/omacast
omacast setup hyprland       # writes ~/.config/hypr/omacast.lua and wires hyprland.lua
omacast doctor               # verifies shell IPC, QML logs, search helper, and hotkeys
```

Optional tools unlock extra modules:

- **Faster fuzzy search**: `cargo` (`omacast build-search` compiles `search/` into `bin/omacast-search`)
- **Local dictation**: PipeWire (`pw-record`, `pw-play`), `wtype`, and a Python STT venv with Parakeet
- **Downloads and Distill**: `node`, `yt-dlp`, `ffmpeg`, `aria2c`
- **Tailnet file transfer**: `tailscale`, `curl`, `bsdtar`, `notify-send`; run `sudo tailscale set --operator=$USER` once on Linux for Auto-Receive
- **Spotify**: `spotify-engine` and Spotify Soloist (feature defaults to off)
- **Markdown Notes**: `omacast-editor`

To remove:

```sh
omacast uninstall
```

Your user data remains in `~/.config/omacast`, `~/.local/share/omacast`, `~/.cache/omacast`, and `~/.local/state/omacast` until you delete it.

## Use

### Launcher and search

- **Root search**: searches applications (focuses an open window before launching; `Shift+↵` opens a new window), all Omarchy menu actions with breadcrumbs, built-in tools, quicklinks, snippets, and script commands, ranked by frecency, aliases, and favorites.
- **Calculator**: evaluates math, percentages, unit conversions, time zones, dates, number bases, Unix timestamps, and ECB exchange rates (`currencyRates: false` disables network fetches), with searchable **Calculator History**.
- **Clipboard History**: records text, links, colors, files, and images in owner-only storage (`0700`/`0600`) while skipping password managers.
- **Emoji & Symbols**: searchable grid with pinning, recents, and skin tone picker.
- **Switch Theme**: lists Omarchy themes with previews and applies them via `omarchy-theme-set`.
- **Script Commands**: executable scripts in `~/.config/omacast/script-commands/` using Raycast script headers.

### Settings and custom modules

Open **Omakast Settings** from the launcher to toggle features, record Hyprland hotkeys, manage aliases and favorites, and edit Quicklinks, Snippets, Downloads, Spotify, and Tailnet.

- **Window Switcher and Window Management**: switch across Hyprland windows or snap windows to halves, thirds, two-thirds, cozy, mini, center, maximize, float, fullscreen, or next monitor.
- **Quicklinks and Snippets**: reusable URLs and text templates with interactive `{argument}` and `{clipboard}` placeholders.
- **Quit Protection and Paste Plain Text**: double-press or hold guard for `Super+Q`, plus stripped plain-text paste.
- **Local Dictation**: microphone capture with a live waveform pill, warm Parakeet daemon, and automatic paste or copy delivery.
- **Audio, Capture, Password Generator, and Notes**: microphone mute toggle, audio output cycling, Omarchy capture shortcuts, local password generator, and quick Markdown note actions.
- **Downloads and Distill**: video, audio, transcript, webpage, torrent, and Distill queue workflows driven by `custom/download-worker.mjs`.
- **Spotify**: embedded search, playlists, liked songs, device switching, and MPRIS transport; off by default with zero idle processes.
- **Tailnet**: bidirectional Taildrop file and folder transfer via `tailscale` and `curl` LocalAPI long-poll. Both `tailnetSend` and `tailnetReceive` default to off and run nothing until switched on. Turning Auto-Receive on saves incoming Taildrop files automatically and trusts your tailnet administrator's ACL policy. File managers can send selected paths with `bin/omacast-tailnet-send <paths...>`.

### CLI

```sh
omacast toggle | show | hide
omacast run <commandId>
omacast call <method> [json]
omacast doctor
omacast reload
omacast dev
```

## Map of the repo

- `Launcher.qml` — plugin entry point, global shortcuts, IPC handler, and overlay window lifecycle.
- `Backend.qml` — in-process RPC registry, stores, candidate indexing, and notifications.
- `core/` — pure JS modules shared by QML, tests, and the browser demo (`Ranker.js`, `Frecency.js`, `RootSearch.js`, `Calculator.js`, `ClipboardHistory.js`, `Emoji.js`, `Themes.js`, `ScriptCommands.js`, `Schema.js`, `Rpc.js`, `Paths.js`).
- `custom/` — Omakast settings window, hotkeys generator, Window Management, Quicklinks, Snippets, Downloads worker, Dictation, Spotify, and Tailnet modules.
- `services/` — Quickshell I/O services (`JsonStore.qml`, `ClipboardWatcher.qml`, `ClipboardWriter.qml`, `OmarchyMenuSource.qml`, `ScriptRunner.qml`, `ThemeSource.qml`).
- `ui/` — launcher window, result list, detail pane, action panel, and argument pills.
- `bin/` — `omacast` CLI and helper executables (`omacast-dictate-capture`, `omacast-transcribe`, `omacast-dictate-inject`, `omacast-paste-plain`, `omacast-copy-secret`, `omacast-spotify-setup`, `omacast-tailnet-send`).
- `search/` — optional Rust `flea-search` helper source.
- `site/` — static web demo bundling `core/` for browser use.
- `tests/` — Node unit tests, shared fixtures, and `smoke.sh` live checks.

## Develop and test

```sh
node --test tests/*.test.js   # unit and worker tests (Node built-in runner)
omarchy plugin validate .     # marketplace plugin validation
tests/smoke.sh                # live shell doctor, IPC, and toggle check
bin/omacast reload            # reload QML/JS edits into running omarchy-shell
```

CI runs in `.github/workflows/ci.yml`.

## Links

- [Architecture specification](SPEC.md)
- [Agent and contributor guide](CLAUDE.md)
- [Web demo notes](site/README.md)
- [Issues](https://github.com/Kaczor-Labs/omakast/issues)

## License

MIT License. See [LICENSE](LICENSE).
