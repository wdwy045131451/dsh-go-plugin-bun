# Bun Runtime Plugin (dsh-go)

[中文说明](README.md) · English

> Install: `dsh plugin --profile web add dsh-go-plugin-bun` (npm package, no build permission needed)
> Or: `dsh plugin --profile web add https://github.com/wdwy045131451/dsh-go-plugin-bun.git`

Detect, install and use the [Bun](https://github.com/oven-sh/bun) runtime inside the dsh-go phone app
and the DSH web / desktop client.

## One implementation, two front ends

The plugin is a single codebase that renders two ways:

| File | Role |
| --- | --- |
| `lib/core.js` | Platform-independent detection and installation (Android Ubuntu, Linux, macOS, Windows). |
| `lib/strings.js` | **The single source of truth for every word and command**: status wording, panel structure, the common commands, the Termux setup line and the assistant prompt. |
| `lib/index.js` | Host half. Registers the two authenticated `/api` routes for the web / desktop client and provides the phone-native strip and panel. |
| `lib/client.js` | Browser half. A hand-written classic script — no build step — that renders the composer pill and the session-panel section. |

The phone half imports `lib/strings.js` directly. The browser half cannot import host files, so the host
sends the very same content down with every status response (`hostPayload()`): the raw facts, both
language bundles, and the panel model. Both front ends therefore read the same strings — they cannot
drift apart, and the UI follows the active interface language.

## The interface

**Phone (dsh-go native)**

- **Composer strip** — a permanent line above the input box showing the Bun version; when Bun is missing it says "not installed".
- **Panel** (session → Plugins tab / All features / the "Plugins" pill above the input box):
  - status, version, target platform, executable path
  - one tap installs Bun in the background (the panel refreshes when it finishes)
  - one tap copies the Termux install command
  - one tap hands the install job to the assistant
  - common commands (`bun run` / `bun install` / `bun test` / `bunx` / `bun build --compile` / `bun upgrade`), tap to copy

**Web / desktop**

- A small pill above the input box shows the Bun version; when Bun is missing, tapping it starts the install in the background.
- A "Bun runtime" section in the session panel: status, version, platform, path, Install / Refresh buttons and the common commands.
- The host exposes two authenticated routes: `GET /api/dsh-go-plugin-bun.state` and `POST /api/dsh-go-plugin-bun.install`.

## Install

From npm (recommended — no GitHub fetch):

```sh
dsh plugin --profile web add dsh-go-plugin-bun
```

From GitHub:

```sh
git clone https://github.com/wdwy045131451/dsh-go-plugin-bun.git
dsh plugin --profile web add ./dsh-go-plugin-bun
```

It takes effect right away, no app restart. Do not delete the plugin directory — the profile keeps a link to it.

> Changes to the manifest in `package.json` are picked up automatically; changes to the code in `lib/` need an engine restart from the app's "Engine" page.

## Notes

- The plugin runs inside the app's bundled Ubuntu (proot) environment, so "Install Bun" puts Bun there (`~/.bun`).
- Termux's `bun` package and this plugin come from the same upstream. To use Bun inside Termux itself, use the panel's "Copy Termux command".
- The target triple follows the official install script: linux-aarch64 / linux-x64 / darwin-* / windows-*.
- The web / desktop client (Linux / macOS / Windows) runs the same logic: Windows uses the official `irm bun.sh/install.ps1|iex` script, every other platform uses `curl -fsSL https://bun.sh/install | bash`.
- The client half is hand-written and needs no build; `package.json` declares the entry via `dsh.client`, and `exports["./client"]` points at `lib/client.js`.

## Requirements

- DSH `>=0.2.1-rc.2 <0.3.0-0 || >=0.3.0-alpha.1 <0.4.0-0`
- The dsh-go app must provide native panels and the bridge

## License

MIT
