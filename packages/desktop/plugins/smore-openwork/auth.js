// S’more account sign-in for the desktop app (`DesktopSignIn.dc.html`, `DesktopSignUp.dc.html`):
// an emailed six-digit code, then the account's second step when it has one (an authenticator
// code or a backup code).
//
// Rules this file keeps:
// - Every request goes to S’more's own origin over HTTPS. The one exception is a development
//   server on this machine (see `resolveOrigin`).
// - The session token lives only in the OS keychain (`Secrets`). The ten-minute sign-in token
//   that sits between the email code and the second step stays in memory.
// - Codes and tokens are never logged, never written to a plugin store, and never returned to
//   callers: callers get a reason word and build their own message from it.
//
// S’more's sign-in routes are the web app's routes. They answer a request only when it carries
// the app's own origin and the CSRF token the app issued, so this client fetches that token
// first and sends both, as the web app does.

const PRODUCTION_ORIGIN = "https://app.makesmores.com";
const SESSION_COOKIE = "__Host-smore_session";
const SIGN_IN_COOKIE = "__Host-smore_sign_in";
const CSRF_COOKIE = "__Host-smore_csrf";
const SESSION_SECRET = "smore.session";
const TIMEOUT_S = 20;

// `--openwork-auth-origin http://127.0.0.1:<port>` points sign-in at a server on this machine,
// for development. Anything that is not a loopback address is ignored.
function resolveOrigin(arg) {
    const match = /^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}$/.exec(String(arg || ""));
    return match ? match[0] : PRODUCTION_ORIGIN;
}

// The value of `name` from a `Set-Cookie` line, or "" when the line sets another cookie or
// clears this one.
function cookieValue(headers, name) {
    const line = headers && typeof headers["set-cookie"] === "string" ? headers["set-cookie"] : "";
    const first = line.split(";")[0];
    const eq = first.indexOf("=");
    if (eq < 0 || first.slice(0, eq).trim() !== name) {
        return "";
    }
    return first.slice(eq + 1).trim();
}

function digits(text) {
    return String(text || "").replace(/\D/g, "");
}

function retryAfterSeconds(headers) {
    const n = Number(headers && headers["retry-after"]);
    return Number.isFinite(n) && n > 0 ? Math.ceil(n) : 0;
}

function create(services, originArg) {
    const Http = services.Http;
    const Secrets = services.Secrets;
    const origin = resolveOrigin(originArg);

    let csrf = "";
    let signInToken = "";
    // Used only when this Mac has no keychain: the session then lasts until the app quits.
    let sessionInMemory = "";

    async function send(method, path, json, cookies) {
        const jar = csrf ? [`${CSRF_COOKIE}=${csrf}`] : [];
        for (const pair of cookies || []) {
            jar.push(`${pair[0]}=${pair[1]}`);
        }
        const headers = { accept: "application/json" };
        if (jar.length > 0) {
            headers.cookie = jar.join("; ");
        }
        if (method !== "GET") {
            headers.origin = origin;
            headers["x-csrf-token"] = csrf;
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

    async function refreshCsrf() {
        csrf = "";
        const res = await send("GET", "/app/sign-in", null, []);
        csrf = cookieValue(res.headers, CSRF_COOKIE);
        return csrf !== "";
    }

    // One write to a sign-in route. A 403 means the CSRF token is stale, so it is fetched again
    // and the request is sent once more.
    async function post(path, json, cookies) {
        if (!csrf && !(await refreshCsrf())) {
            return { status: 0, headers: {}, json: null };
        }
        const res = await send("POST", path, json, cookies);
        if (res.status !== 403) {
            return res;
        }
        if (!(await refreshCsrf())) {
            return { status: 0, headers: {}, json: null };
        }
        return send("POST", path, json, cookies);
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

    async function readSession() {
        if (sessionInMemory) {
            return sessionInMemory;
        }
        if (!Secrets || !Secrets.Available()) {
            return "";
        }
        try {
            return (await Secrets.GetAsync(SESSION_SECRET)) || "";
        } catch (_err) {
            return "";
        }
    }

    async function writeSession(token) {
        sessionInMemory = "";
        if (Secrets && Secrets.Available()) {
            try {
                if (await Secrets.SetAsync(SESSION_SECRET, token)) {
                    return;
                }
            } catch (_err) {
                // Falls through to memory.
            }
        }
        sessionInMemory = token;
    }

    async function clearSession() {
        sessionInMemory = "";
        signInToken = "";
        if (Secrets && Secrets.Available()) {
            try {
                await Secrets.DeleteAsync(SESSION_SECRET);
            } catch (_err) {
                // Nothing stored.
            }
        }
    }

    // A sign-in route answered 200: either a session started, or the second step is next.
    async function accept(res) {
        const next = res.json && typeof res.json.next === "string" ? res.json.next : "";
        if (next === "two_step" || next === "two_step_setup") {
            signInToken = cookieValue(res.headers, SIGN_IN_COOKIE);
            if (!signInToken) {
                return { ok: false, reason: "unavailable" };
            }
            return { ok: true, next };
        }
        const session = cookieValue(res.headers, SESSION_COOKIE);
        if (!session) {
            return { ok: false, reason: "unavailable" };
        }
        signInToken = "";
        await writeSession(session);
        return { ok: true, next: "done" };
    }

    // Emails a six-digit code. `mode` is "signin" or "signup".
    async function sendCode(email, mode) {
        const res = await post("/auth/code", { email, mode }, []);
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
        const res = await post("/auth/verify", body, []);
        return res.status === 200 ? accept(res) : failure(res);
    }

    // The second step: a six-digit authenticator code, or one of the account's backup codes.
    async function secondStep(code, isBackup) {
        if (!signInToken) {
            return { ok: false, reason: "start_again" };
        }
        const body = isBackup ? { backupCode: String(code || "").trim() } : { code: digits(code) };
        const res = await post("/auth/second-step", body, [[SIGN_IN_COOKIE, signInToken]]);
        if (res.status === 200) {
            return accept(res);
        }
        const failed = failure(res);
        if (failed.reason === "start_again") {
            signInToken = "";
        }
        return failed;
    }

    // Who is signed in on this Mac, from the stored session. A session the server no longer
    // accepts is removed.
    async function account() {
        const session = await readSession();
        if (!session) {
            return { ok: false, reason: "signed_out" };
        }
        const res = await send("GET", "/api/me", null, [[SESSION_COOKIE, session]]);
        if (res.status === 200 && res.json && typeof res.json.email === "string") {
            const twoStep = res.json.twoStep && typeof res.json.twoStep === "object" ? res.json.twoStep : {};
            return {
                ok: true,
                email: res.json.email,
                name: typeof res.json.name === "string" ? res.json.name : "",
                twoStepOn: twoStep.on === true,
            };
        }
        if (res.status === 401) {
            await clearSession();
            return { ok: false, reason: "signed_out" };
        }
        return { ok: false, reason: res.status === 0 ? "offline" : "unavailable" };
    }

    // Ends the session on the server, then forgets it here whether or not the server answered.
    async function signOut() {
        const session = await readSession();
        if (session) {
            await post("/auth/logout", null, [[SESSION_COOKIE, session]]);
        }
        await clearSession();
    }

    function forgetSignIn() {
        signInToken = "";
    }

    return { origin, sendCode, verifyCode, secondStep, account, signOut, forgetSignIn };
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
