# S’more Camp

S’more Camp adds a setup guide, the Field Guide theme and team tools to OpenCode for macOS, Windows and Linux (`anomalyco/opencode` `v2.6.6`)

The desktop app is free. Select **No sign in** to use it without a S’more account. You can connect your own provider or choose **Set up later**. S’more cloud plans and model credits are optional.

## Navigation and appearance

New profiles follow the system appearance and open in Sidebar with sessions grouped by Status and team members visible. Switch between Sidebar and top tabs from the title bar, or press Shift+Command+B on Mac or Ctrl+Shift+B on Windows. Camp remembers the layout. A narrow window uses a drawer, and Settings has its own navigation. Existing profiles keep their saved layout and grouping.

Home, Search sessions, New session, Automations, Settings and Help are available in both layouts. Use the session header for actions such as mute, copy and export. A command approval defaults to **Allow once**. If the runtime offers a lasting rule, the prompt shows the patterns it covers and puts **Allow always** in the menu.

<a id="memories-on-mac"></a>

## Memories

If you write release notes for one repository, you can save “Start with what changed for users” for that folder. For a preference you want in every project, select **Personal · all folders**.

1. Open **Settings → Memories** or type `/memories`. Choose **New memory** to write a note. To bring one over, choose **Import**, select the source and open a file with **Review**. During setup, select a source with memory files and choose **Review memories**.
2. Keep just the text you want, up to 1,200 characters. Check the project folder or choose **Personal**. Project recall uses that exact folder. Other folders, including separate worktrees, won't receive it.
3. Choose **Add memory** to save the note on this computer. **Use in model requests** starts off. When you turn it on, the local OpenCode server includes the note in requests to the selected model, including requests from connected clients. The server normally picks up the first note while it’s running. If the note doesn’t appear, check its scope and use `/reload` in OpenCode.
4. Use **Disable** for one note or **Pause all** to stop recall and sharing. **Edit** lets you change the text, change its scope or remove it. These changes apply to future requests. They leave source files, past messages and any copies a provider received intact.

Camp never turns a conversation into a saved memory automatically. **Save archive** is separate from importing notes. If a file changes during review, open it again. Leave passwords, keys and other sensitive information out of your notes.

<details>
<summary>Storage, import locations and optional MCP access</summary>

The Mac and Linux apps need Python 3. The Windows installer includes Python 3.13.17. Camp looks for Markdown files under `~/.claude/projects/*/memory/`, `~/.codex/memories/` and `~/.config/opencode/memories/`. Each file opens separately for review. The preview accepts UTF-8 files up to 64 KiB.

On first save, Camp adds a read-only context plugin at `plugins/smore-openwork-memory/` inside your OpenCode configuration directory. OpenCode clients using that directory share the same recall settings. The default directory is `~/.config/opencode`. The app respects `OPENCODE_CONFIG_DIR` and `XDG_CONFIG_HOME`. It stores up to 100 notes in `.openwork-memory.json`, a local, unencrypted file with owner-only permissions. You can enable up to five personal notes and eight per project.

To share a note with an MCP client, enable it and check **Also share with connected MCP tools**. Configure your client to run `python3 -I` with the absolute path to `plugins/smore-openwork-memory/mcp.py` as its next argument. On Windows, use the full path to `python\python.exe` in the Camp installation and keep your OpenCode configuration inside your user profile. Supply your project's absolute folder as a final argument to include shared notes for that project. Without it, only shared personal notes are available. The `openwork_memories` tool can read those notes. It has no save or delete command.

This integration adapts the context hook from [Open-Memex 0.14.0](https://github.com/stoneskin/open-memex) and uses its preference selection and secret detection. It uses a separate store and omits automatic capture, indexing and model write tools. See the [notice](bundled/openwork-memory/NOTICE) and [Apache 2.0 license](bundled/openwork-memory/LICENSE).

</details>

## Architecture

Camp keeps OpenCode’s native Rust and Rune controls, spacing, and fonts (`Inter` and `IBM Plex Mono`). S’more’s UI layer ships as one built-in Psychoscript plugin at `packages/desktop/plugins/smore-openwork` (contract `1.22`), backed by small host hooks for app identity (`com.makesmores.openwork`, URL scheme `openwork`, profile directory `smore-openwork`), luminance-aware Flame button contrast, and default theme selection.

### Built-in plugin contributions

- `ctx.AddTheme` (`smore`, `S’more`): Light mode uses Paper (`#FBFAF6`) and Ink (`#2F382E`). Dark mode uses neutral gray surfaces (`#080808`, `#161616`, `#242424`) with light text (`#EDEDED`). Both use Flame (`#FF6A2B`) for primary actions. The built-in OpenCode theme (`oc-2`) remains available.
- `ctx.AddSlot` (`window.overlay`): The welcome screen uses the winter camp scene in light and dark mode. The scene stays still on Windows and on Macs with reduced motion enabled. Sign-up and sign-in open in the default browser. The app also offers a native email code and a guest path.
- `ctx.AddDialog` (`setup`, `signin`): Four-step setup wizard:
  1. `Bring your set-up over`: Select any combination of Claude Code, Codex and OpenCode. All sources and past sessions start unchecked. Choose which instructions, skill guides, tool names and transcripts to save in a private local archive under `~/.config/smore-openwork/imported`, or select **Start fresh** to skip the archive. Open it in Finder or File Explorer from the results page or command palette. Nothing runs automatically. The archive omits tool settings and environment values. Instructions and transcripts may still contain sensitive text. Each archive includes at most 200 transcripts per tool and an index of up to 500 OpenCode sessions.
  2. `Connect your models`: Choose S’more, Venice, Antigravity, ChatGPT, Claude Code, Alibaba Model Studio, OpenRouter, Ollama, LM Studio or an OpenAI-compatible endpoint. Claude uses the local Claude Code sign-in. Custom providers need the exact model ID. Browser connections depend on the methods the local runtime offers.
  3. `Squad`: Choose a lead model, a team member model and a count (`2, 3, 4, 6, 8, 12`). `/squad` opens Settings. `/camp-team <task>` asks the lead to delegate to the configured number of `camp-member` subagents. The lead model controls the actual tool calls. Check child sessions for progress.
  4. `Choose where to work`: Starts in `~/Documents/Camp`, picks an existing folder, or clones a GitHub repository.
- `ctx.AddTitlebarItem`: Displays `S’more cloud` when signed in to S’more, or `Sign in` when running without a S’more account.
- `ctx.AddCommand` (`sign-out`): Requests revocation and clears the local credential. If the server was unreachable, use Security in the web app to revoke the device.
- `ctx.AddSettingsPage` (`S’more account`), `ctx.AddDialog` (`workspaces`, `buy`) and `ctx.AddSlot` (`composer.before`): Switch workspaces, check your plan and credits, or open Stripe in your browser. If a model request fails because you’ve run out of credits, a notice appears above the composer.
- `ctx.AddSettingsPage` (`Squad`) and `ctx.AddCodeBlock` (`squad`): Set defaults for new sessions and render `squad` blocks in the timeline. Open the team members under a running session or use the activity indicator above the composer to follow individual workers.

### Bundled providers and extensions

`bundled/` (packaged into `S'more Camp.app/Contents/Resources/openwork-bundled`) and `packages/core/src/plugin/provider/smore.ts` include default definitions and extensions for:

- Providers: `venice` (`Grok 4.7`, `DeepSeek V4 Pro 0813`, `Kimi K3`), `bailian-token-plan` (`Alibaba Cloud Model Studio` 22-model catalog), and `@anthonyhaussman/opencode-agy-auth`.
- Team extensions and skills: `smore-sessions`, `open-ultracode`, `opencode-artifact-viewer`, `opencode-split`, `opencode-voice-dictation`, and S’more agents, commands, and skills.

## Building the Windows preview

Use the fork’s [Windows workflow](.github/workflows/openwork-windows.yml) on a clean Windows x64 runner. It stamps the desktop version, builds the Rust launcher and library with `release-thin` and PGO off, then packages the OpenCode CLI, embedded Python and `bundled/` into a per-user installer. The build script checks both downloaded archives against pinned SHA-256 values. Run desktop scripts from `packages/desktop`.

Review `openwork-windows-x64` and `windows-install-record` together. Compare the installer checksum with `SHA256SUMS.txt` and check the installed files, setup screens, OpenCode registration, memory permissions, reinstall and removal before publishing. The workflow has read-only repository access. Publishing is a separate step.

The preview uses `com.makesmores.openwork` and `openwork://`. It installs by default in `%LOCALAPPDATA%\Programs\com.makesmores.openwork`. Keep work files elsewhere because setup replaces that directory. To update, quit Camp and run the new installer from the [download page](https://makesmores.com/camp/). To uninstall, open **Settings → Apps → Installed apps** and select **S’more Camp**. Sign out first if you used a S’more account.

## Building the Linux preview

Use the fork’s [Linux workflow](.github/workflows/openwork-linux.yml) on a clean Ubuntu 24.04 x64 runner, by hand or by pushing to `linux-preview`. It builds the app against glibc 2.31 with `release-thin`, then [`linux.sh`](.github/openwork/linux.sh) packs it with the OpenCode CLI and `bundled/` as `Smore-Camp-<version>-linux-x64.AppImage`. The script checks the CLI and the AppImage runtime against pinned SHA-256 values. The same script builds an arm64 AppImage on an arm64 machine.

Camp ships as an AppImage because it installs nothing system-wide. OpenCode’s `.deb` and `.rpm` own the `opencode` package name and `/usr/bin/opencode`, so a Camp package with those names would replace OpenCode. Inside the AppImage the executable is `smore-camp`, and the CLI and Camp’s bundled files are under `usr/share/smore-camp`.

Review `openwork-linux-x64` and `linux-run-record` together. [`capture.sh`](.github/openwork/capture.sh) starts the packed app on a virtual screen, saves a picture of each set-up screen and of a first start, and fails if the welcome screen does not come up or the bundled skills were not set up. The workflow has read-only repository access. Publishing is a separate step.

On an X11 desktop the app needs the `libxkbcommon-x11-0` package and names it at start if it is missing. The Linux preview has no updater: Camp’s update feed lists macOS builds only. To update, replace the AppImage with a newer one. The in-app browser and document viewer download OpenCode’s engines, which are unsigned on Linux, so `linux.sh` pins their SHA-256 values. After syncing with upstream, print new ones from `packages/desktop` with `OPENCODE_CHANNEL=latest bash ../../.github/release/engine-feed.sh --resolve-linux-pins x64`.

## Building the macOS app

Start each command block from the repository root. Run the desktop guardrails and build the `0.0.4` candidate:

```bash
cd packages/desktop
bash scripts/guardrails.sh
bun check --no-script -p plugins/tsconfig.json

OPENCODE_CLI_VERSION=2.6.6 \
OPENCODE_RUNE_VERSION=0.0.4 \
OPENCODE_RUNE_BUILD_CHANNEL=stable \
OPENCODE_RUNE_PROFILE=release-thin \
OPENCODE_NO_PGO=1 \
bash apps/desktop/scripts/build-app.sh ../../dist/rc9
```

## Signing and packaging a release

`build-app.sh` leaves the app ad-hoc signed. An ad-hoc signature changes with every build, so macOS treats each release as a new app and asks again for Keychain and privacy access. `openwork-package.sh` signs every release with one fixed identity, then writes the `.dmg`, the `.zip`, `SHA256SUMS.txt` and the update manifest `update-stable.json`:

```bash
cd packages/desktop
OPENWORK_CODESIGN_IDENTITY="<name or SHA-1 from: security find-identity -v -p codesigning>" \
OPENWORK_CODESIGN_TEAM_ID="<team id>" \
bash apps/desktop/scripts/openwork-package.sh ../../dist/rc9 0.0.4
```

The script refuses ad-hoc signing and checks the team ID when supplied. A `Developer ID Application` identity enables the hardened runtime and the entitlements in `.github/release/entitlements`. Notarization is a separate step. An Apple Development signature is suitable for local verification. Gatekeeper can block that build on other Macs. Keep signing keys in the Keychain or CI secrets.

Before a production release, compare the previous and candidate builds on dedicated macOS and Windows hardware as required by `packages/desktop/AGENTS.md`. Use local binaries because Camp’s release filenames differ from upstream’s. Run the following on each machine, with `BASE` and `HEAD_BUILD` pointing to the respective builds. Hold the release until both platforms pass.

```bash
cd packages/desktop
bun run perf/pre-release.ts --base "$BASE" --head "$HEAD_BUILD" --thorough
```

### Updates on macOS

Camp checks for a newer release 10 seconds after launch and every 10 minutes after that. It reads `https://makesmores.com/downloads/openwork/update-stable.json` and compares versions by semver, so `0.0.5` is newer than `0.0.5-rc.1`. It downloads the `.zip` the manifest names and checks its size and SHA-256. The unpacked app must carry Camp’s bundle ID and a valid signature from team `4DA2SHVCTJ`, made with an Apple Development or a Developer ID certificate. The Gatekeeper check is off while builds are not notarized (`MAC_REQUIRE_NOTARIZED` in `packages/desktop/features/updater/src/config.rs`).

When the download has passed those checks, Camp shows an **Update Ready** toast with **Restart Now** and **Later**. Restart Now swaps the app in place and reopens it. Later closes the toast and keeps the download, and the next launch offers it again without downloading twice. With **Install updates on quit** turned on in Settings, the swap happens at the next quit. The first launch of a version newer than the one that last ran in the profile shows **Updated to** and the version number.

To publish an update, upload the `.zip` first and `update-stable.json` last, both to `https://makesmores.com/downloads/openwork/`. Set `OPENWORK_UPDATE_BASE_URL` when packaging if the `.zip` and `.dmg` are served from another folder. Sign every release with the same team, because an installed copy refuses a build signed by another one. Windows still updates by installer, and Linux by replacing the AppImage.

### Updating from 0.0.5-rc.1 or earlier

These builds do not update themselves. Quit the app, open the new Mac disk image and drag S’more Camp into Applications. Releases before 0.0.5 were named S’more OpenWork, so delete that app once the new one is in place. Keep the existing profile. The [download page](https://makesmores.com/camp/) lists the current public version.

## Signing in to S’more

Camp uses `https://app.makesmores.com/app/desktop/openwork`. Check the matching code, account and workspace in the browser before approving this computer. Agents issues a single-use approval that expires after 90 seconds. `browser_auth.js` starts a temporary listener on `127.0.0.1` for up to ten minutes. The app sends the approval, state and PKCE verifier to `POST /auth/device/exchange`. Agents rechecks the session and workspace membership before issuing a device token.

The cloud link reuses a matching browser session. A different account or workspace requires an explicit choice. An expired browser session goes through Agents sign-in. The device token stays out of browser URLs and cannot sign in to the web app.

The email-code fallback uses these routes:

1. `POST /auth/device/code` to email a six-digit code, then `POST /auth/device/verify` with the code and the computer’s name.
2. `POST /auth/device/second-step` with an authenticator code or a backup code when the account has two-step sign-in. The short-lived token from step 1 goes with it as a bearer.
3. `GET /api/me` to read the signed-in account, and `POST /auth/logout` to sign out, each with the device token as a bearer.
4. `GET /api/workspaces`, `GET /api/billing/models`, `POST /api/billing/model-checkout`, `GET /api/billing/model-checkouts/{id}` and the model gateway under `/api/models/v1`, each with the device token as a bearer and the chosen workspace in `X-Workspace-ID`.

A successful sign-in returns a restricted bearer token (`smd_…`). Agents stores its hash and lists the device in Security. Sign out there or call `POST /auth/logout` to revoke it before it expires.

The plugin stores the device token through `Secrets` in macOS Keychain, Windows Credential Manager or the Linux keyring (Secret Service). If that write fails, the plugin keeps its copy in memory. The model gateway uses a separate item, described below. The short-lived token between the email code and the second step stays in memory. The app discards legacy web sessions from 0.0.2 on first read and asks you to sign in again. Accounts that require two-step enrollment finish setup in the browser.

For local testing, `--openwork-auth-origin http://127.0.0.1:<port>` or `http://localhost:<port>` points sign-in at a loopback server. These sessions skip the production credential. macOS uses a separate gateway service for them. Windows and Linux disable gateway sharing for loopback sign-ins. Other origins fall back to production.

## S’more models and credits

`plugins/smore-openwork/account.js` is the account’s state machine and `checkout.js` is the purchase’s. `account_ui.js` runs both and `account_view.js` draws them. `cloud.js` reads S’more and `gateway.js` writes the provider.

After sign-in the app checks `GET /api/workspaces` for the workspace approved in the browser. The email-code path uses a sole workspace or asks which to use. You can switch later in Settings › S’more account. The plugin stores the chosen workspace ID in `account` and sends it as `X-Workspace-ID` on workspace requests. A failed lookup offers a retry.

Once you choose a workspace, the app reads `GET /api/billing/models` and `GET /api/models/v1/models`. When models are available, the app sets two entries in the runtime’s global config (`opencode.json` or `opencode.jsonc` under `OPENCODE_CONFIG_DIR`, `$XDG_CONFIG_HOME/opencode` or `~/.config/opencode`):

- `providers.smore`: the gateway at `{origin}/api/models/v1`, the header `X-Workspace-ID`, the gateway’s model list with each price turned from credits into US dollars for a million tokens (1,000 credits are $1), and `identity: "smore"`.
- `identities.smore`: a command the runtime runs to get the bearer token. macOS uses `/usr/bin/security find-generic-password -s smore-openwork.model-gateway -a <name> -w`. Windows uses the absolute path to the installed `opencode-desktop.exe` with `--openwork-model-identity <name>`. Linux uses the path of the AppImage with the same arguments.

The plugin copies the device token into a second Keychain or Credential Manager item. **Other programs running under your user account can read this copy without a prompt.** Each sign-in uses a new item name because the runtime caches the command’s answer for five minutes. Signing out attempts to remove the shared item and both config entries. Revoke the device in Security if the computer was offline or cleanup failed.

`config.js` serializes provider, gateway and Squad edits with a file lock. It preserves unrelated keys, comments and trailing commas in `opencode.json` or `opencode.jsonc`, checks the edited content and replaces the file atomically. An unreadable file, a symlink, duplicate keys or both filenames present stop the edit. First-launch defaults apply only when neither file exists. The Mac helpers require Python 3.

The model picker shows each S’more model’s price for a million tokens in credits (`2,270 in, 6,800 out`) through `Models.SetBadges`.

`POST /api/billing/model-checkout` returns a Stripe URL. Camp opens it in the browser and checks `GET /api/billing/model-checkouts/{id}` every three seconds. Only a matching `paid` or `ended` response confirms the outcome. If the purchase is missing or three checks fail in a row, Camp pauses. **Check again** checks the same purchase. **Open Billing** opens the workspace in the browser. If your session expires, sign in and check Billing before paying again.

For a workspace that already has a plan, `409 plan_exists` opens `manage_url`. Manage people, roles, billing and security in the web app.

The plugin sees the last failure status (`Session.lastErrorStatus`) without the error body. On a 402 or 403 from `smore`, it checks `GET /api/billing/models` for exhausted credits, a monthly limit or a missing plan. Everyone can choose `Use another model`. Admins can also choose `Buy credits`. The plugin refreshes the balance when a turn ends because the gateway calculates the cost of a streamed answer at the end.

The macOS bundle also registers the `smore-openwork://` URL scheme (`apps/desktop/scripts/build-app.sh`), so a web page can bring the app to the front. The app does not read those links.

## Headless visual verification

Every onboarding and settings screen can be rendered headlessly in an isolated `RUNE_DIRS_ROOT` scratch directory without touching `~/.claude`, `~/.codex`, or `~/.config/opencode`:

```bash
scratch=$(mktemp -d)
RUNE_DIRS_ROOT="$scratch" \
  "dist/rc7/S'more Camp.app/Contents/MacOS/OpenWork" \
  --openwork-auth-origin http://127.0.0.1:59999 \
  --live --no-local-server \
  --scheme light \
  --size 1440x900 \
  --openwork-screen welcome \
  --snap "$scratch/openwork-welcome-light.png"
```

Pass the screen name after a space, not with `=`. The welcome screen, the sign-in pages and the set-up dialog need `--live --no-local-server`; `done`, `done-no-account`, the `settings-*` screens and the account’s dialogs and notices run without `--live`. The account’s screens show sample values and reach no server. A plain `--snap` is the first frame, before the trail in the camp scene has drawn; add `--at 6` for a settled frame. `--script FILE.json --realtime` replays taps and typing, which is how the sign-in flow is checked against a local server.

Supported `--openwork-screen` values include `welcome`, `signup`, `signup-code`, `signin`, `signin-code`, `signin-second`, `signin-backup`, `signin-wrong`, `signin-setup`, `bring`, `bringing`, `brought`, `models`, `models-no-account`, `models-more`, `venice`, `connect-anti`, `connect-gpt`, `connect-claude`, `connect-claudeweb`, `connect-ali`, `connect-or`, `connect-ollama`, `connect-ollama-up`, `connect-lm`, `connect-own`, `work`, `folder`, `done`, `done-no-account`, `settings-account`, `settings-account-member`, `settings-account-out`, `signin-workspace`, `workspaces`, `credits`, `plans`, `credits-waiting`, `credits-unknown`, `credits-done`, `plan-done`, `credits-ended`, `no-credits`, `no-credits-member`, `settings-squad`, `settings-providers`, `settings-appearance`, `settings-extensions`, and `settings-about`.

## Syncing with upstream OpenCode

`upstream` points to `https://github.com/anomalyco/opencode.git`. Review the native navigation, permission prompts and packaging scripts alongside the S’more plugin, provider and theme files when merging updates. Use a release tag for a versioned update or the upstream default branch for integration work:

```bash
git fetch upstream --tags
git merge upstream/dev
cd packages/desktop
bun apps/desktop/tools/themes.ts "$(cd ../ui/src/theme && pwd)" > apps/desktop/assets/themes.json
bash scripts/guardrails.sh
```
