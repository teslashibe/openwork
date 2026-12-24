# S’more Camp

Run AI coding sessions on your Mac or Windows PC and pick them up on your phone

**[Download for Mac or Windows](https://makesmores.com/camp/)** · [Release notes](https://github.com/teslashibe/openwork/releases) · [Android and iOS](https://github.com/teslashibe/openwork-mobile) · [Build from source](OPENWORK.md)

Camp is a free, open source desktop app built on [OpenCode](https://github.com/anomalyco/opencode). Choose **Get started for free** to use your own model provider. If you want to pay for models through S’more, you can sign in and use cloud credits.

![Camp showing a regression test for a flaky connection beside sessions grouped into folders](docs/openwork/sidebar.webp)

*Mac preview 0.0.4 · Screenshots use sample projects and sessions*

## From a bug report to a fix

Open a project and ask an assistant to reproduce a bug. While it works, start another session to review the tests. Pair the [mobile app](https://github.com/teslashibe/openwork-mobile#connect-a-computer) to answer a question from your phone. Your sessions keep running on your computer, so leave it awake and connected.

Drag related sessions into a folder. To switch between the sidebar and tabs, press **Shift+Command+B** on Mac or **Ctrl+Shift+B** on Windows.

<p align="center">
  <img src="docs/openwork/welcome.webp" width="49%" alt="Camp’s winter campsite in dark mode with the Get started for free button">
  <img src="docs/openwork/providers.webp" width="49%" alt="Choosing a model provider during setup in light mode">
</p>

## Choose what your assistant remembers

Give one project its own release checklist, or tell all your projects how you like code reviews. During setup, select Claude Code, Codex or OpenCode. If the source has memory files, choose **Review memories**. You can also write or import a note later in **Settings → Memories**.

Edit each note, choose a folder or make it personal, then decide whether to include it in model requests. Recall and MCP sharing start off for every new note.

<p align="center">
  <img src="docs/openwork/memory-files.webp" width="49%" alt="Two sample files from Claude Code, each with its own Review button">
  <img src="docs/openwork/memory-controls.webp" width="49%" alt="A saved personal preference with Disable, Edit and Pause all controls">
</p>

You can [pause, edit or remove memories](OPENWORK.md#memories) at any time. Saving an archive during setup leaves your memories alone.

## Install on Mac

The [0.0.5-rc.1 preview DMG](https://makesmores.com/downloads/openwork/Smore-Camp-0.0.5-rc.1-macos-arm64.dmg) and [0.0.3](https://github.com/teslashibe/openwork/releases/tag/v0.0.3) run on Apple silicon Macs with macOS 13 or later. Both use Apple Development signatures and lack notarization. Gatekeeper may block them. Check the [preview checksum](https://github.com/teslashibe/openwork/releases/tag/v0.0.5-rc.1) before installing. To update, quit the app and drag S’more Camp into Applications. Earlier previews were named S’more OpenWork, so delete that app once the new one is in place. Memory and setup tools require Python 3.

## Install on Windows

The [0.0.4-rc.10 preview installer](https://makesmores.com/downloads/openwork/Smore-OpenWork-0.0.4-rc.10-windows-x64-setup.exe) is for Windows 11 on Intel or AMD x64 PCs. The Windows build of 0.0.5 is not out yet, so this installer still carries the S’more OpenWork name. **This preview is unsigned.** Windows may show an unknown publisher warning. Compare the file’s SHA-256 with the [release checksum](https://github.com/teslashibe/openwork/releases/tag/v0.0.4-rc.10) before running it.

Setup installs Camp for your Windows account and includes Python 3. Keep your projects outside the installation folder. To update, quit Camp and run the new installer from the [download page](https://makesmores.com/camp/). OpenCode and Camp can share provider settings and memories if they use the same OpenCode configuration directory.

## Built on OpenCode, with love ♥

The team at Anomaly and the OpenCode community built the native desktop app, the server and the pairing protocol. S’more maintains this independent fork and adds guided setup, the Field Guide theme and Squad. If you enjoy Camp, [give OpenCode a star](https://github.com/anomalyco/opencode).

## Build and contribute

See the [build guide](OPENWORK.md) and [MIT license](LICENSE). The memory integration uses parts of [Open-Memex](https://github.com/stoneskin/open-memex) under [Apache 2.0](bundled/openwork-memory/LICENSE). To build an older version, check out its tag first. Send pull requests to `openwork` in this fork.

We started with [OpenCode v2.6.6](https://github.com/anomalyco/opencode/tree/bd15a6c20e7fc1af357e209f5627f184e644c40c). To try an upstream update, add `https://github.com/anomalyco/opencode.git` as `upstream`, fetch its tags and merge the chosen release on a new branch. Review the desktop changes and run the checks in `OPENWORK.md`.

<details>
<summary>Session sharing and the original Mac download</summary>

The public source includes the desktop app and its extensions. It omits internal workflows and provisioning scripts bundled in the original 0.0.3 download.

On the `openwork` branch, sharing requires a private GitHub repository with an initialized `main` branch. Set `SMORE_SESSIONS_REPO=owner/name` in the app’s environment and sign in with the GitHub CLI. To use an existing clean checkout, set `SMORE_SESSIONS_DIR` to its absolute path. Review sessions before sharing them. Automated redaction can miss sensitive information.

</details>

<details>
<summary>Upstream OpenCode README and installation instructions</summary>

The links below install upstream OpenCode.

<p align="center">
  <a href="https://opencode.ai">
    <picture>
      <source srcset=".github/assets/logo-ornate-dark.svg" media="(prefers-color-scheme: dark)">
      <source srcset=".github/assets/logo-ornate-light.svg" media="(prefers-color-scheme: light)">
      <img src=".github/assets/logo-ornate-light.svg" alt="OpenCode logo">
    </picture>
  </a>
</p>
<p align="center">The open source AI coding agent</p>
<p align="center">
  <a href="https://opencode.ai/discord"><img alt="Discord" src="https://img.shields.io/discord/1391832426048651334?style=flat-square&label=discord" /></a>
  <a href="https://www.npmjs.com/package/@opencode/cli"><img alt="npm" src="https://img.shields.io/npm/v/@opencode/cli?style=flat-square" /></a>
  <a href="https://github.com/anomalyco/opencode/actions/workflows/release.yml"><img alt="Build status" src="https://img.shields.io/github/actions/workflow/status/anomalyco/opencode/release.yml?style=flat-square&branch=dev" /></a>
</p>

<p align="center">
  <a href="README.md">English</a> |
  <a href="README.zh.md">简体中文</a> |
  <a href="README.zht.md">繁體中文</a> |
  <a href="README.ko.md">한국어</a> |
  <a href="README.de.md">Deutsch</a> |
  <a href="README.es.md">Español</a> |
  <a href="README.fr.md">Français</a> |
  <a href="README.it.md">Italiano</a> |
  <a href="README.da.md">Dansk</a> |
  <a href="README.ja.md">日本語</a> |
  <a href="README.pl.md">Polski</a> |
  <a href="README.ru.md">Русский</a> |
  <a href="README.bs.md">Bosanski</a> |
  <a href="README.ar.md">العربية</a> |
  <a href="README.no.md">Norsk</a> |
  <a href="README.br.md">Português (Brasil)</a> |
  <a href="README.th.md">ไทย</a> |
  <a href="README.tr.md">Türkçe</a> |
  <a href="README.uk.md">Українська</a> |
  <a href="README.bn.md">বাংলা</a> |
  <a href="README.gr.md">Ελληνικά</a> |
  <a href="README.vi.md">Tiếng Việt</a>
</p>

[![OpenCode Terminal UI](services/site/public/v1/docs/assets/lander/screenshot.png)](https://opencode.ai)

---

### Installation

```bash
# YOLO
curl -fsSL https://opencode.ai/v2/install | bash

# Package managers
npm i -g @opencode/cli@latest      # or bun/pnpm/yarn
brew install anomalyco/tap/opencode-v2 # macOS and Linux (recommended, always up to date)
brew install opencode              # macOS and Linux (official brew formula, updated less)
sudo pacman -S opencode            # Arch Linux (Stable)
paru -S opencode-beta              # Arch Linux (Latest from AUR)
mise use -g opencode               # Any OS
nix run github:anomalyco/opencode  # Nix
```

> [!TIP]
> Remove versions older than 0.1.x before installing.

### Desktop App (BETA)

OpenCode is also available as a desktop application. Download it from [opencode.ai/download](https://opencode.ai/download).

| Platform              | Download                           |
| --------------------- | ---------------------------------- |
| macOS (Apple Silicon) | `opencode-desktop-mac-arm64.dmg`   |
| macOS (Intel)         | `opencode-desktop-mac-x64.dmg`     |
| Windows               | `opencode-desktop-win-x64.exe`     |
| Linux                 | `.deb`, `.rpm`, or `.AppImage`     |

```bash
# macOS (Homebrew)
brew install --cask opencode-desktop
```

To build OpenCode (Rune) from source or try `dev` desktop builds, see [`packages/desktop`](./packages/desktop).

#### Installation Directory

The install script installs OpenCode to `$HOME/.opencode/bin`.

### Agents

OpenCode includes two built-in agents you can switch between with the `Tab` key.

- **build** - Default, full-access agent for development work
- **plan** - Read-only agent for analysis and code exploration
  - Denies file edits by default
  - Asks permission before running bash commands
  - Ideal for exploring unfamiliar codebases or planning changes

Also included is a **general** subagent for complex searches and multistep tasks.
This is used internally and can be invoked using `@general` in messages.

Learn more about [agents](https://opencode.ai/docs/agents).

### Documentation

For more info on how to configure OpenCode, [**head over to our docs**](https://opencode.ai/docs).

### Contributing

If you're interested in contributing to OpenCode, please read our [contributing docs](./CONTRIBUTING.md) before submitting a pull request.

### Building on OpenCode

If you are working on a project that's related to OpenCode and is using "opencode" as part of its name, for example "opencode-dashboard" or "opencode-mobile", please add a note to your README to clarify that it is not built by the OpenCode team and is not affiliated with us in any way.

---

**Join our community** [Discord](https://discord.gg/opencode) | [X.com](https://x.com/opencode)

</details>
