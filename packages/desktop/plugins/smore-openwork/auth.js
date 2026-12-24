// S’more account sign-in for the desktop app (`DesktopSignIn.dc.html`, `DesktopSignUp.dc.html`):
// an emailed six-digit code, then the account's second step when it has one (an authenticator
// code or a backup code). A finished sign-in gives this Mac a device token of its own.
//
// Rules this file keeps:
// - Every request goes to S’more's own origin over HTTPS. The one exception is a development
//   server on this machine (see `resolveOrigin`).
// - The device token lives only in the OS keychain: the app's own item (`Secrets`), and a second
//   item the model runtime can read (see `share`). The ten-minute sign-in token that sits between
//   the email code and the second step stays in memory.
// - Codes and tokens are never logged, never written to a plugin store or a file, never put on a
//   command line, and never returned to callers: callers get a reason word and build their own
//   message from it, or the answer of a request this file sent for them (`request`).
//
// The routes are S’more's native sign-in routes (`/auth/device/*`). They take no cookie and no
// request token, and they refuse a browser. The device token is sent as a bearer and is good for
// a short list of routes: `GET /api/me`, `POST /auth/logout` (which revokes it),
// `GET /api/workspaces`, the model billing routes (`/api/billing/models`,
// `/api/billing/model-checkout`, `/api/billing/model-checkouts/{id}`) and the model gateway
// (`/api/models/v1/*`). The account's owner sees this Mac under Settings, Security, Signed-in
// devices in the web app and can sign it out there.

const PRODUCTION_ORIGIN = "https://app.makesmores.com";
const DEVICE_TOKEN_PREFIX = "smd_";
const TOKEN_SECRET = "smore.session";
// The keychain item the model runtime reads the device token from. `/usr/bin/security` makes
// it, so `/usr/bin/security` can read it back without a keychain prompt; the app's own item
// answers only to the app. A development server gets an item of its own.
const SHARED_SERVICE = "smore-openwork.model-gateway";
const SHARED_SERVICE_DEV = "smore-openwork.model-gateway.dev";
const SHARED_LABEL = "OpenWork model access";
const SECURITY_TOOL = "/usr/bin/security";
// A scratch run (`RUNE_DIRS_ROOT`) never touches the login keychain.
const SECURITY_SHELL = 'if [ -n "$RUNE_DIRS_ROOT" ]; then exit 0; fi; exec /usr/bin/security -i';
const DEVICE_NAME_MAX = 64;
const TIMEOUT_S = 20;

// `--openwork-auth-origin http://127.0.0.1:<port>` points sign-in at a server on this machine,
// for development. Anything that is not a loopback address is ignored.
function resolveOrigin(arg) {
    const match = /^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}$/.exec(String(arg || ""));
    return match ? match[0] : PRODUCTION_ORIGIN;
}

function digits(text) {
    return String(text || "").replace(/\D/g, "");
}

function retryAfterSeconds(headers) {
    const n = Number(headers && headers["retry-after"]);
    return Number.isFinite(n) && n > 0 ? Math.ceil(n) : 0;
}

function isDeviceToken(value) {
    return typeof value === "string" && value.startsWith(DEVICE_TOKEN_PREFIX) && value.length > DEVICE_TOKEN_PREFIX.length;
}

// A name for the shared keychain item's account: letters, digits, dots and dashes only, since
// it is written into a `security` command.
function sharedName(name) {
    return /^[A-Za-z0-9.-]{1,64}$/.test(String(name || "")) ? String(name) : "";
}

function create(services, originArg) {
    const windows = services.App && services.App.Platform === "windows";
    const linux = services.App && services.App.Platform === "linux";
    // Windows and Linux keep the runtime's copy of the token in the app's own secret store and
    // hand it over through the app's executable (`share`); only macOS has `/usr/bin/security`.
    const viaApp = windows || linux;
    const USER_AGENT = windows ? "SmoreOpenWork (Windows)" : linux ? "SmoreOpenWork (Linux)" : "SmoreOpenWork (Macintosh)";
    const Http = services.Http;
    const Process = services.Process;
    const origin = resolveOrigin(originArg);
    // A loopback development server must never see a production credential.
    const Secrets = origin === PRODUCTION_ORIGIN ? services.Secrets : null;
    const sharedService = origin === PRODUCTION_ORIGIN ? SHARED_SERVICE : SHARED_SERVICE_DEV;

    let signInToken = "";
    // Used only when this Mac has no keychain: the sign-in then lasts until the app quits.
    let tokenInMemory = "";
    // This Mac's name, as System Settings shows it: what the web app lists this device as.
    // It is read once, in the background, and a sign-in never waits for it: until it is known
    // the server lists the device as "Desktop app".
    let deviceName = "";
    if (Process && typeof Process.RunAsync === "function") {
        Promise.resolve()
            .then(() => Process.RunAsync(viaApp
                ? { program: "openwork-python", args: ["-I", "-c", "import platform; print(platform.node())"], timeout: 5 }
                : { program: "/usr/sbin/scutil", args: ["--get", "ComputerName"], timeout: 5 }))
            .then((out) => {
                const name = out && out.ok && typeof out.stdout === "string" ? out.stdout.trim() : "";
                deviceName = Array.from(name).slice(0, DEVICE_NAME_MAX).join("");
            })
            .catch(() => {});
    }

    // One request. `bearer` is the sign-in token or the device token, when the route takes one.
    // `workspaceId` names the workspace the request is for (`X-Workspace-ID`).
    async function send(method, path, json, bearer, workspaceId) {
        const headers = { accept: "application/json", "user-agent": USER_AGENT };
        if (bearer) {
            headers.authorization = `Bearer ${bearer}`;
        }
        if (workspaceId) {
            headers["x-workspace-id"] = workspaceId;
        }
        const request = { url: origin + path, method, headers, timeout: TIMEOUT_S };
        if (json) {
            request.json = json;
        }
        try {
            const res = await Http.FetchAsync(request);
            return res && typeof res.status === "number" ? res : { status: 0, headers: {}, json: null };
        } catch (_err) {
            return { status: 0, headers: {}, json: null };
        }
    }

    function failure(res) {
        const word = res.json && typeof res.json.error === "string" ? res.json.error : "";
        if (res.status === 0) {
            return { ok: false, reason: "offline" };
        }
        if (res.status === 429 && word !== "start_again") {
            return { ok: false, reason: "too_many", retryAfter: retryAfterSeconds(res.headers) };
        }
        if (res.status === 401 || word === "start_again") {
            return { ok: false, reason: "start_again" };
        }
        if (word === "code_wrong" || word === "code_expired" || word === "code_spent" || word === "email_not_sent") {
            const attemptsLeft = res.json && Number.isInteger(res.json.attemptsLeft) ? res.json.attemptsLeft : null;
            return { ok: false, reason: word, attemptsLeft };
        }
        if (res.status === 400 && res.json && res.json.code === "invalid_request") {
            return { ok: false, reason: res.json.field === "email" ? "email" : "invalid" };
        }
        if (res.status === 403) {
            return { ok: false, reason: "rejected" };
        }
        return { ok: false, reason: "unavailable" };
    }

    async function forgetStored() {
        if (Secrets && Secrets.Available()) {
            try {
                await Secrets.DeleteAsync(TOKEN_SECRET);
            } catch (_err) {
                // Nothing stored.
            }
        }
    }

    // The device token on this Mac, or "". Version 0.0.2 kept a web session under the same
    // keychain name: that value is not a device token, so it is removed and the person signs
    // in again.
    async function readToken() {
        if (tokenInMemory) {
            return tokenInMemory;
        }
        if (!Secrets || !Secrets.Available()) {
            return "";
        }
        let stored = "";
        try {
            stored = (await Secrets.GetAsync(TOKEN_SECRET)) || "";
        } catch (_err) {
            return "";
        }
        if (stored && !isDeviceToken(stored)) {
            await forgetStored();
            return "";
        }
        return stored;
    }

    async function writeToken(token) {
        tokenInMemory = "";
        if (Secrets && Secrets.Available()) {
            try {
                if (await Secrets.SetAsync(TOKEN_SECRET, token)) {
                    return;
                }
            } catch (_err) {
                // Falls through to memory.
            }
        }
        tokenInMemory = token;
    }

    async function clearToken() {
        tokenInMemory = "";
        signInToken = "";
        await forgetStored();
    }

    // A sign-in route answered 200: either this Mac has its device token, or the second step
    // is next.
    async function accept(res) {
        const next = res.json && typeof res.json.next === "string" ? res.json.next : "";
        if (next === "two_step" || next === "two_step_setup") {
            signInToken = typeof res.json.signInToken === "string" ? res.json.signInToken : "";
            if (!signInToken) {
                return { ok: false, reason: "unavailable" };
            }
            return { ok: true, next };
        }
        const token = res.json && res.json.token;
        if (next !== "done" || !isDeviceToken(token)) {
            return { ok: false, reason: "unavailable" };
        }
        signInToken = "";
        await writeToken(token);
        return { ok: true, next: "done" };
    }

    async function exchange(proof, current) {
        const res = await send("POST", "/auth/device/exchange", proof);
        if (res.status !== 200) return failure(res);
        if (!current() || !res.json || !res.json.workspaceId) {
            if (res.json && isDeviceToken(res.json.token)) await send("POST", "/auth/logout", null, res.json.token);
            return { ok: false, reason: "start_again" };
        }
        const result = await accept(res);
        return Object.assign({}, result, { workspaceId: res.json.workspaceId });
    }

    // Emails a six-digit code. `mode` is "signin" or "signup".
    async function sendCode(email, mode) {
        const res = await send("POST", "/auth/device/code", { email, mode }, "");
        if (res.status === 202) {
            const wait = res.json && Number.isFinite(res.json.resendAfter) ? res.json.resendAfter : 30;
            return { ok: true, resendAfter: Math.max(0, Math.ceil(wait)) };
        }
        return failure(res);
    }

    // Checks the emailed code. `profile` carries `mode` and, for a new account, `name`.
    async function verifyCode(email, code, profile) {
        const body = { email, code: digits(code), mode: profile.mode };
        if (profile.name) {
            body.name = profile.name;
        }
        if (profile.timeZone) {
            body.timeZone = profile.timeZone;
        }
        if (deviceName) {
            body.deviceName = deviceName;
        }
        const res = await send("POST", "/auth/device/verify", body, "");
        return res.status === 200 ? accept(res) : failure(res);
    }

    // The second step: a six-digit authenticator code, or one of the account's backup codes.
    async function secondStep(code, isBackup) {
        if (!signInToken) {
            return { ok: false, reason: "start_again" };
        }
        const body = isBackup ? { backupCode: String(code || "").trim() } : { code: digits(code) };
        if (deviceName) {
            body.deviceName = deviceName;
        }
        const res = await send("POST", "/auth/device/second-step", body, signInToken);
        if (res.status === 200) {
            return accept(res);
        }
        const failed = failure(res);
        if (failed.reason === "start_again") {
            signInToken = "";
        }
        return failed;
    }

    // Who is signed in on this Mac, from the stored device token. A token the server no longer
    // accepts (expired, or signed out from the web app) is removed.
    async function account() {
        const token = await readToken();
        if (!token) {
            return { ok: false, reason: "signed_out" };
        }
        const res = await send("GET", "/api/me", null, token);
        if (res.status === 200 && res.json && typeof res.json.email === "string") {
            const twoStep = res.json.twoStep && typeof res.json.twoStep === "object" ? res.json.twoStep : {};
            return {
                ok: true,
                id: typeof res.json.id === "string" ? res.json.id : "",
                email: res.json.email,
                name: typeof res.json.name === "string" ? res.json.name : "",
                twoStepOn: twoStep.on === true,
            };
        }
        if (res.status === 401) {
            await clearToken();
            return { ok: false, reason: "signed_out" };
        }
        return { ok: false, reason: res.status === 0 ? "offline" : "unavailable" };
    }

    // Revokes the device token on the server, then forgets it here whether or not the server
    // answered.
    async function signOut() {
        const token = await readToken();
        if (token) {
            await send("POST", "/auth/logout", null, token);
        }
        await clearToken();
    }

    function forgetSignIn() {
        signInToken = "";
    }

    // One signed-in request to S’more, for `workspaceId` when it is given. The device token is
    // read and sent here and never handed to the caller. The answer is `{ status, json }`;
    // status 0 means S’more could not be reached or nobody is signed in on this Mac.
    async function request(method, path, json, workspaceId) {
        const token = await readToken();
        if (!token) {
            return { status: 0, json: null, signedOut: true };
        }
        const res = await send(method, path, json || null, token, workspaceId || "");
        return { status: res.status, json: res.json == null ? null : res.json, signedOut: false };
    }

    // Runs commands in `/usr/bin/security`, given on its standard input. Answers whether they
    // worked and what they printed. The wait is long on purpose: if macOS does ask the person
    // something (a locked keychain), they get time to answer before the command is stopped.
    async function security(stdin) {
        if (!Process || typeof Process.RunAsync !== "function") {
            return { ok: false, text: "" };
        }
        try {
            const out = await Process.RunAsync({ program: "/bin/sh", args: ["-c", SECURITY_SHELL], stdin, timeout: 120 });
            return { ok: Boolean(out && out.ok), text: out && typeof out.stdout === "string" ? out.stdout.trim() : "" };
        } catch (_err) {
            return { ok: false, text: "" };
        }
    }

    // The model runtime gets a separate copy of the device token: in Windows Credential Manager
    // or the Linux keyring (Secret Service) via Secrets, or in the macOS Keychain via
    // security's stdin.
    //
    // An item that is already right is left alone, and one with another value is deleted and
    // made again: macOS asks the person before it changes an item in place.
    async function share(name) {
        const account = sharedName(name);
        const token = await readToken();
        // Only a well-formed token is written into the command.
        if (!account || !/^smd_[A-Za-z0-9_-]{16,256}$/.test(token)) {
            return false;
        }
        if (viaApp) return Boolean(Secrets && Secrets.Available() && await Secrets.SetAsync(`gateway.${account}`, token));
        const item = `-s ${sharedService} -a ${account}`;
        const found = await security(`find-generic-password ${item} -w\n`);
        if (found.ok && found.text === token) {
            return true;
        }
        if (found.ok) {
            await security(`delete-generic-password ${item}\n`);
        }
        const added = await security(
            `add-generic-password -U ${item} -l "${SHARED_LABEL}" -T ${SECURITY_TOOL} -w ${token}\n`,
        );
        return added.ok;
    }

    // Removes the shared keychain item made by `share`.
    async function unshare(name) {
        const account = sharedName(name);
        if (!account) {
            return false;
        }
        if (viaApp) return Boolean(Secrets && Secrets.Available() && await Secrets.DeleteAsync(`gateway.${account}`));
        const removed = await security(`delete-generic-password -s ${sharedService} -a ${account}\n`);
        return removed.ok;
    }

    // The command that prints the shared token, for the runtime's `identities` config. It names
    // the keychain item and has no secret in it.
    function sharedCommand(name) {
        const account = sharedName(name);
        // The first word stands for this app: `gateway.js` puts the installed app's path there.
        if (viaApp && account) return [windows ? "opencode-desktop.exe" : "smore-camp", "--openwork-model-identity", account];
        return account ? [SECURITY_TOOL, "find-generic-password", "-s", sharedService, "-a", account, "-w"] : null;
    }

    return {
        origin,
        exchange,
        sendCode,
        verifyCode,
        secondStep,
        account,
        signOut,
        forgetSignIn,
        request,
        share,
        unshare,
        sharedCommand,
    };
}

// The line shown under the form for a failed step. No codes or addresses are repeated in it.
function messageFor(result) {
    const reason = result && result.reason;
    if (reason === "email") return "Enter a valid email address";
    if (reason === "email_not_sent") return "We couldn’t send the email, try again in a minute";
    if (reason === "code_wrong") {
        if (result.attemptsLeft === 1) return "That code isn’t right, 1 try left";
        if (Number.isInteger(result.attemptsLeft)) return `That code isn’t right, ${result.attemptsLeft} tries left`;
        return "That code isn’t right, check it and try again";
    }
    if (reason === "code_expired") return "That code has expired, send a new one";
    if (reason === "code_spent") return "That code was already used, send a new one";
    if (reason === "too_many") {
        const minutes = Math.ceil((result.retryAfter || 0) / 60);
        return minutes > 0
            ? `Too many tries, wait ${minutes} ${minutes === 1 ? "minute" : "minutes"} and try again`
            : "Too many tries, wait a few minutes and try again";
    }
    if (reason === "start_again") return "This sign-in ran out of time, start again";
    if (reason === "offline") return "Can’t reach S’more, check your connection";
    return "S’more can’t sign you in right now, try again shortly";
}

module.exports = { create, messageFor, resolveOrigin, PRODUCTION_ORIGIN };
