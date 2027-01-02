# Bun Runtime Plugin (dsh-go)

[中文说明](README.md) · English

> Install: `dsh plugin --profile web add dsh-plugin-bun` (npm package, no build permission needed)
> Or: `dsh plugin --profile web add https://github.com/wdwy045131451/dsh-plugin-bun.git`

Use the [Bun](https://github.com/oven-sh/bun) runtime inside the dsh-go phone app
and the DSH web / desktop client.

**Installing the plugin installs Bun for you.** The interface does exactly one thing: it shows
which version is running and lets you move to the newest one when there is an update.

## Screenshots

The panel on the phone and on the web (Chinese):

![Panel, up to date](assets/screenshots/panel-zh.png)

Once a newer version is found, an "Upgrade to latest" button appears:

![Panel, update available](assets/screenshots/panel-upgrade-zh.png)

The permanent strip above the input box:

![Composer strip](assets/screenshots/pill-zh.png)

The English interface:

![Panel (English)](assets/screenshots/panel-en.png)

## The interface

**Phone (dsh-go native)**

- **Composer strip** — a permanent line above the input box showing the Bun version; while Bun is
  installing or upgrading it shows the progress wording.
- **Panel** (session → Plugins tab / All features / the "Plugins" pill above the input box): status,
  installed version, latest version, path, and the buttons — normally only "Check for updates"; the
  "Upgrade to latest" button appears as soon as a newer version is found; if the automatic install
  did not succeed and Bun is still missing, an "Install Bun" button appears to retry it.

**Web / desktop**

- A small pill above the input box shows the Bun version; when an update exists it turns into
  "A newer Bun is available" and tapping it starts the upgrade.
- While an install or upgrade runs in the background the pill shows the progress wording too,
  matching the phone side.
- A "Bun runtime" section in the session panel: the same status, versions, path and the same button rule.
- The host exposes three authenticated routes: `GET /api/dsh-plugin-bun.state`,
  `POST /api/dsh-plugin-bun.upgrade`, and `POST /api/dsh-plugin-bun.install` (the install retry).

## One implementation, two front ends

| File | Role |
| --- | --- |
| `lib/core.js` | Platform-independent detection / installation / upgrade logic (Android Ubuntu, Linux, macOS, Windows). |
| `lib/strings.js` | **The single source of truth for every word**: status wording, buttons, panel structure, notes. |
| `lib/index.js` | Host half. Installs Bun automatically on load, registers the three authenticated `/api` routes for the web / desktop client and provides the phone-native strip and panel. |
| `lib/client.js` | Browser half. A hand-written classic script — no build step — that renders the composer pill and the session-panel section. |

The phone half imports `lib/strings.js` directly. The browser half cannot import host files, so the host
sends the very same content down with every status response (`hostPayload()`): the raw facts, both
language bundles, and the panel model. Both front ends therefore read the same strings — they cannot
drift apart, and the UI follows the active interface language.

## How Bun gets installed

1. When the plugin loads it detects Bun; if it is missing, the official install script runs in the
   background (`curl -fsSL https://bun.sh/install | bash`, the official PowerShell script on Windows),
   installing into `~/.bun`.
2. While it runs, the strip shows "Installing Bun…"; once it finishes the version appears.
   If the install did not succeed, the panel says Bun is not installed and offers "Install Bun"
   instead of waiting for an install that will never finish.
3. The latest version is looked up on the npm registry (a China mirror first, the official registry as
   fallback) and cached for an hour.

## Install

From npm (recommended — no GitHub fetch):

```sh
dsh plugin --profile web add dsh-plugin-bun
```

From GitHub:

```sh
git clone https://github.com/wdwy045131451/dsh-plugin-bun.git
dsh plugin --profile web add ./dsh-plugin-bun
```

It takes effect right away, no app restart. Do not delete the plugin directory — the profile keeps a link to it.

> Changes to the manifest in `package.json` are picked up automatically; changes to the code in `lib/` need an engine restart from the app's "Engine" page.

## Uninstall

```sh
dsh plugin --profile web remove dsh-plugin-bun
```

The plugin only installs Bun — **uninstalling the plugin does not remove an already installed Bun**;
delete `~/.bun` yourself if you want it gone.

## Notes

- The plugin runs inside the app's bundled Ubuntu (proot) environment, so Bun lands there (`~/.bun`).
- The target triple follows the official install script: linux-aarch64 / linux-x64 / darwin-* / windows-*.
- The web / desktop client (Linux / macOS / Windows) runs the same logic.
- The client half is hand-written and needs no build; `package.json` declares the entry via `dsh.client`, and `exports["./client"]` points at `lib/client.js`.

## Requirements

- DSH `>=0.2.1-rc.2 <0.3.0-0 || >=0.3.0-alpha.1 <0.4.0-0`
- dsh-go app `>= 2.3.3` (must provide native panels and the bridge)

## License

MIT
