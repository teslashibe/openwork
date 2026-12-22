# S’more OpenWork

S’more OpenWork is a macOS desktop distribution of OpenCode (`anomalyco/opencode` `v2.6.6`) with S’more’s Field Guide theme, first-launch welcome and migration flow, multi-provider model setup, squad configuration, and bundled team extensions

## Architecture

OpenWork keeps OpenCode’s native Rust and Rune controls, spacing, and fonts (`Inter` and `IBM Plex Mono`). S’more’s UI layer ships as one built-in Psychoscript plugin at `packages/desktop/plugins/smore-openwork` (contract `1.22`), backed by small host hooks for app identity (`com.makesmores.openwork`, URL scheme `openwork`, profile directory `smore-openwork`), luminance-aware Flame button contrast, and default theme selection.

### Built-in plugin contributions

- `ctx.AddTheme` (`smore`, `S’more`): Ten light tokens (`#FBFAF6` Paper, `#2F382E` Ink, `#FF6A2B` Flame, `#4B6753` Moss, `#D29A62` Graham, `#9B2C1D` Bad ink, `#2C3C31` Pine) and ten dark tokens (`#1E2A22` Flame ink, `#F5F4EE` Cream, `#FF6A2B` Flame, `#A6DDB0` Mint, `#F2CB5E` Gold, `#F7DDD6` Bad tint, `#DCE4DA` Mist), active from frame 0 alongside stock `OpenCode` (`oc-2`).
- `ctx.AddSlot` (`window.overlay`): Full-window welcome screen with the S’more flame wordmark, winter camp scene in light and dark mode (one `ui.shader` node in `camp_scene.js` moves the fire, smoke, embers, snow, deer, rabbit and bird on the timings of the web sign-in page, and holds a still when the system asks for reduced motion), email sign-up and sign-in on S’more’s own sign-in pages (email code, then an authenticator or backup code when the account has two-step sign-in), and `No sign in`.
- `ctx.AddDialog` (`setup`, `signin`): Four-step setup wizard:
  1. `Bring your set-up over`: Scans `~/.claude`, `~/.codex`, and `~/.config/opencode` and copies selected instructions, skills, connected MCP tool manifests, and session transcripts without modifying or deleting source files.
  2. `Connect your models`: Connects S’more, Venice (side-by-side browser pane and API key), Antigravity, ChatGPT, Claude (local Mac sign-in detection or browser OAuth), Alibaba Model Studio (with Singapore, Virginia, and Beijing region selection), OpenRouter (a pasted key, with its free models listed), local Ollama (`localhost:11434`), local LM Studio (`localhost:1234`), or any custom OpenAI-compatible endpoint.
  3. `Squad`: Sets default lead model, parallel team member count (`2, 3, 4, 6, 8, 12`), and team member model, with a live request diagram.
  4. `Choose where to work`: Starts in `~/Documents/OpenWork`, picks an existing folder, or clones a GitHub repository.
- `ctx.AddTitlebarItem`: Displays `S’more cloud` when signed in to S’more, or `Sign in` when running without a S’more account.
- `ctx.AddCommand` (`sign-out`): Signs out of S’more on the server, which ends the device token, and removes it from the Keychain.
- `ctx.AddSettingsPage` (`S’more account`), `ctx.AddDialog` (`workspaces`, `buy`) and `ctx.AddSlot` (`composer.before`): Shows the sign-in, the workspace, the plan and the credits, switches workspace, buys credits or a plan through Stripe in the browser, and says so above the composer when a S’more model call is refused for credits. See “S’more models and credits” below.
- `ctx.AddSettingsPage` (`Squad`) and `ctx.AddCodeBlock` (`squad`): Configures new session and squad defaults in Settings and renders live squad progress cards in the session timeline.

### Bundled providers and extensions

`bundled/` (packaged into `S'more OpenWork.app/Contents/Resources/openwork-bundled`) and `packages/core/src/plugin/provider/smore.ts` include default definitions and extensions for:

- Providers: `venice` (`Grok 4.7`, `DeepSeek V4 Pro 0813`, `Kimi K3`), `bailian-token-plan` (`Alibaba Cloud Model Studio` 22-model catalog), and `@anthonyhaussman/opencode-agy-auth`.
- Team extensions and skills: `smore-sessions`, `open-ultracode`, `opencode-artifact-viewer`, `opencode-split`, `opencode-voice-dictation`, and S’more agents, commands, and skills.

## Building the macOS app

Run the desktop guardrails and build `S'more OpenWork.app` (`v0.0.3`):

```bash
cd packages/desktop
bash scripts/guardrails.sh
bun x tsc --noEmit -p plugins/tsconfig.json

OPENCODE_CLI_VERSION=2.6.6 \
OPENCODE_RUNE_VERSION=0.0.3 \
OPENCODE_RUNE_BUILD_CHANNEL=stable \
OPENCODE_RUNE_PROFILE=release-thin \
OPENCODE_NO_PGO=1 \
bash apps/desktop/scripts/build-app.sh ../../dist
```

## Signing and packaging a release

`build-app.sh` leaves the app ad-hoc signed. An ad-hoc signature changes with every build, so macOS treats each release as a new app and asks again for Keychain and privacy access. `openwork-package.sh` signs every release with one fixed identity, then writes the `.dmg`, the `.zip` and `SHA256SUMS.txt`:

```bash
cd packages/desktop
OPENWORK_CODESIGN_IDENTITY="<name or SHA-1 from: security find-identity -v -p codesigning>" \
OPENWORK_CODESIGN_TEAM_ID="<team id>" \
bash apps/desktop/scripts/openwork-package.sh ../../dist 0.0.3
```

The script refuses an ad-hoc identity and stops if the signed app reports a team other than `OPENWORK_CODESIGN_TEAM_ID`. With a `Developer ID Application` identity it signs with the hardened runtime and the entitlements in `.github/release/entitlements`, which is what Apple notarization needs. With any other identity, such as an Apple Development certificate, the signature is stable across releases but Gatekeeper on other Macs still asks the person to allow the app by hand. Keep the identity in the Keychain or in CI secrets, never in the repository.

## Signing in to S’more

`plugins/smore-openwork/auth.js` signs in against `https://app.makesmores.com` with the server’s routes for native apps. They take no cookie, origin or request token, and the server refuses them from a browser:

1. `POST /auth/device/code` to email a six-digit code, then `POST /auth/device/verify` with the code and this Mac’s name.
2. `POST /auth/device/second-step` with an authenticator code or a backup code when the account has two-step sign-in. The short-lived token from step 1 goes with it as a bearer.
3. `GET /api/me` to read the signed-in account, and `POST /auth/logout` to sign out, each with the device token as a bearer.
4. `GET /api/workspaces`, `GET /api/billing/models`, `POST /api/billing/model-checkout`, `GET /api/billing/model-checkouts/{id}` and the model gateway under `/api/models/v1`, each with the device token as a bearer and the chosen workspace in `X-Workspace-ID`.

A finished sign-in answers a device token (`smd_…`). It is for this app on this Mac only: the server stores its hash, lists it under Signed-in devices in the web app’s Security settings as “Desktop app on” this Mac’s name, and ends it there with Sign out, on `POST /auth/logout`, or when it expires. The server accepts it on the routes above and refuses it everywhere else.

The device token is kept in the macOS Keychain through the plugin `Secrets` service and nowhere else. The short-lived token between the email code and the second step stays in memory. Codes and tokens are never logged. A web session that version 0.0.2 left in the Keychain is deleted on first read, and the person signs in again. An account that must set up two-step sign-in first is sent to the web app to do it.

For local testing, `--openwork-auth-origin http://127.0.0.1:<port>` points sign-in at a local server. Any other value is ignored.

## S’more models and credits

`plugins/smore-openwork/account.js` is the account’s state machine and `checkout.js` is the purchase’s. `account_ui.js` runs both and `account_view.js` draws them. `cloud.js` reads S’more and `gateway.js` writes the provider.

After sign-in the app reads `GET /api/workspaces`. One workspace is used as it is. With more than one, the last page of sign-in asks which, and Settings › S’more account switches later. The chosen workspace’s id is kept in the plugin’s `account` store and goes out as `X-Workspace-ID` on every S’more request.

With a workspace chosen, the app reads `GET /api/billing/models` and `GET /api/models/v1/models`, then writes two entries to the runtime’s global config (`opencode.json` under `OPENCODE_CONFIG_DIR`, `$XDG_CONFIG_HOME/opencode` or `~/.config/opencode`):

- `providers.smore`: the gateway at `{origin}/api/models/v1`, the header `X-Workspace-ID`, the gateway’s model list with each price turned from credits into US dollars for a million tokens (1,000 credits are $1), and `identity: "smore"`.
- `identities.smore`: a command the runtime runs to get the bearer token, `/usr/bin/security find-generic-password -s smore-openwork.model-gateway -a <name> -w`.

The config names a Keychain item and never has the token in it. The app’s own Keychain item can only be read by the app, so on sign-in the plugin copies the device token into a second Keychain item that `/usr/bin/security` may read. The token reaches `security -i` on standard input, so it is in no argument list, file or log. Any program running as the same macOS user can read that second item through `/usr/bin/security` without a prompt, which is weaker than the app’s own item. Each sign-in uses a new item name, since the runtime remembers a command’s answer for five minutes. An item that already has the right token is left alone, and one with another value is deleted and made again, because macOS asks the person before it changes an item in place. Signing out, a sign-in that S’more ended, and a missing workspace all delete the item and both config entries. A config file that is not plain JSON (comments, trailing commas) is left alone, and S’more’s models are then not offered. All of this is macOS only.

The model picker shows each S’more model’s price for a million tokens in credits (`2,270 in, 6,800 out`) through `Models.SetBadges`.

A purchase goes `pick`, `opening`, `waiting`, then `done` or `ended`: `POST /api/billing/model-checkout` answers a Stripe URL that opens in the browser, and the dialog asks `GET /api/billing/model-checkouts/{id}` every 3 seconds until it is `paid` or `ended`. A workspace that already has a plan changes it in the web app, so `409 plan_exists` opens `manage_url`. People, roles, billing and security are changed in the web app too, and their rows only open the browser.

Of a failed model call, a plugin sees only the status of the session’s last failed reply (`Session.lastErrorStatus`), without the error body. On 402 or 403 from a session on the `smore` provider the plugin reads `GET /api/billing/models` again. If the workspace has no credits, the person is at their monthly limit, or the model needs a plan, the notice shows above the composer with `Buy credits` for an admin and `Use another model` for everyone. Credits are also read again when a turn on a S’more model ends, since the gateway knows a streamed answer’s cost only at the end.

The macOS bundle also registers the `smore-openwork://` URL scheme (`apps/desktop/scripts/build-app.sh`), so a web page can bring the app to the front. The app does not read those links.

## Headless visual verification

Every onboarding and settings screen can be rendered headlessly in an isolated `RUNE_DIRS_ROOT` scratch directory without touching `~/.claude`, `~/.codex`, or `~/.config/opencode`:

```bash
RUNE_DIRS_ROOT=/tmp/openwork-verify \
  "dist/S'more OpenWork.app/Contents/MacOS/OpenWork" \
  --live --no-local-server \
  --scheme light \
  --size 1440x900 \
  --openwork-screen welcome \
  --snap /tmp/openwork-welcome-light.png
```

Pass the screen name after a space, not with `=`. The welcome screen, the sign-in pages and the set-up dialog need `--live --no-local-server`; `done`, `done-no-account`, the `settings-*` screens and the account’s dialogs and notices run without `--live`. The account’s screens show sample values and reach no server. A plain `--snap` is the first frame, before the trail in the camp scene has drawn; add `--at 6` for a settled frame. `--script FILE.json --realtime` replays taps and typing, which is how the sign-in flow is checked against a local server.

Supported `--openwork-screen` values include `welcome`, `signup`, `signup-code`, `signin`, `signin-code`, `signin-second`, `signin-backup`, `signin-wrong`, `signin-setup`, `bring`, `bringing`, `brought`, `models`, `models-no-account`, `models-more`, `venice`, `connect-anti`, `connect-gpt`, `connect-claude`, `connect-claudeweb`, `connect-ali`, `connect-or`, `connect-ollama`, `connect-ollama-up`, `connect-lm`, `connect-own`, `work`, `folder`, `done`, `done-no-account`, `settings-account`, `settings-account-member`, `settings-account-out`, `signin-workspace`, `workspaces`, `credits`, `plans`, `credits-waiting`, `credits-done`, `plan-done`, `credits-ended`, `no-credits`, `no-credits-member`, `settings-squad`, `settings-providers`, `settings-appearance`, `settings-extensions`, and `settings-about`.

## Syncing with upstream OpenCode

`upstream` points to `https://github.com/anomalyco/opencode.git`. Because S’more’s onboarding, theme tokens, providers, and squad UI live in `packages/desktop/plugins/smore-openwork`, `packages/ui/src/theme/themes/smore.json`, `packages/core/src/plugin/provider/smore.ts`, and `bundled/`, upstream merges stay localized:

```bash
git fetch upstream --tags
git merge upstream/dev
cd packages/desktop/apps/desktop && bun tools/themes.ts "$(cd ../../../ui/src/theme && pwd)"
cd ../.. && bash scripts/guardrails.sh
```
