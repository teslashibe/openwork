// What the desktop app reads from S’more cloud once someone is signed in: their workspaces, a
// workspace's model plan and credits, a checkout, and the models the gateway serves.
//
// Every request goes through `auth.js` (`session.request`), which adds the device token and the
// workspace (`X-Workspace-ID`). Each answer is checked once, here, and handed on as plain values:
// callers never see a raw response.

function text(value) {
    return typeof value === "string" ? value : "";
}

function count(value) {
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

function list(value) {
    return Array.isArray(value) ? value : [];
}

function record(value) {
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

// Why a request did not give an answer. `signed_out` means the device token is gone or refused.
function reasonOf(res) {
    if (res.signedOut || res.status === 401) return "signed_out";
    if (res.status === 0) return "offline";
    const code = text(record(res.json).code);
    return code || "unavailable";
}

function workspaceOf(raw) {
    const item = record(raw);
    const id = text(item.id);
    if (!id) return null;
    return {
        id,
        name: text(item.name),
        personal: item.kind === "personal",
        admin: item.role === "admin",
        people: count(item.people),
    };
}

function planOf(raw) {
    const item = record(raw);
    const id = text(item.id);
    if (!id) return null;
    return {
        id,
        name: text(item.name) || id,
        priceCents: count(item.price_cents),
        monthlyCredits: count(item.monthly_credits),
        keepMonths: count(item.keep_months),
    };
}

function packOf(raw) {
    const item = record(raw);
    // Packs are numbered from 0, so 0 is a pack like any other.
    if (!Number.isInteger(item.pack) || item.pack < 0) return null;
    const pack = item.pack;
    return { pack, credits: count(item.credits), amountCents: count(item.amount_cents) };
}

function billingOf(raw) {
    const body = record(raw);
    const credits = record(body.credits);
    const you = record(body.you);
    const plan = planOf(body.plan);
    return {
        available: body.available === true,
        admin: body.role === "admin",
        canBuy: body.can_buy === true,
        manageUrl: text(body.manage_url),
        plan: plan ? Object.assign(plan, { pastDue: record(body.plan).status === "past_due" }) : null,
        credits: count(credits.total),
        used: count(you.used),
        // `null` when no admin has set a limit for this person.
        limit: Number.isFinite(you.monthly_limit) ? Math.max(0, Math.floor(you.monthly_limit)) : null,
        plans: list(body.plans).map(planOf).filter(Boolean),
        packs: list(body.packs).map(packOf).filter(Boolean),
    };
}

function modelOf(raw) {
    const item = record(raw);
    const id = text(item.id);
    if (!id) return null;
    const price = record(item.credits_per_1m);
    const long = record(item.long_context);
    return {
        id,
        name: text(item.name) || id,
        context: count(item.context_length),
        output: count(item.max_output_tokens),
        tools: item.tools === true,
        reasoning: item.reasoning === true,
        vision: item.vision === true,
        planOnly: item.plan_only === true,
        creditsIn: count(price.input),
        // A model with no cached price charges cached input as input; `creditsCacheWrite` is 0
        // for a model that does not charge for writing its cache.
        creditsCached: Number.isFinite(price.cached_input) ? count(price.cached_input) : count(price.input),
        creditsCacheWrite: count(price.cache_write),
        creditsOut: count(price.output),
        // Prices past `overTokens` of context, or null when the model has one price.
        long: count(long.over_tokens)
            ? {
                overTokens: count(long.over_tokens),
                creditsIn: count(long.input),
                creditsCached: Number.isFinite(long.cached_input) ? count(long.cached_input) : count(long.input),
                creditsCacheWrite: count(long.cache_write),
                creditsOut: count(long.output),
            }
            : null,
    };
}

function create(session) {
    // The person's workspaces, every page of them.
    async function workspaces() {
        const items = [];
        let cursor = "";
        for (let page = 0; page < 20; page++) {
            const path = cursor ? `/api/workspaces?cursor=${encodeURIComponent(cursor)}` : "/api/workspaces";
            const res = await session.request("GET", path, null, "");
            if (res.status !== 200) {
                return { ok: false, reason: reasonOf(res) };
            }
            const body = record(res.json);
            for (const raw of list(body.items)) {
                const item = workspaceOf(raw);
                if (item) items.push(item);
            }
            cursor = text(body.nextCursor);
            if (!cursor) break;
        }
        return { ok: true, items };
    }

    // The workspace's model plan and credits, and what this person may do about them.
    async function billing(workspaceId) {
        const res = await session.request("GET", "/api/billing/models", null, workspaceId);
        if (res.status !== 200) {
            return { ok: false, reason: reasonOf(res) };
        }
        return { ok: true, billing: billingOf(res.json) };
    }

    // The models the gateway serves this workspace.
    async function models(workspaceId) {
        const res = await session.request("GET", "/api/models/v1/models", null, workspaceId);
        if (res.status !== 200) {
            return { ok: false, reason: reasonOf(res) };
        }
        return { ok: true, models: list(record(res.json).data).map(modelOf).filter(Boolean) };
    }

    // Starts a Stripe checkout for a credit pack (`{ pack }`) or a plan (`{ plan }`).
    async function startCheckout(workspaceId, choice) {
        const body = choice.plan
            ? { kind: "plan", plan: choice.plan, source: "app" }
            : { kind: "credits", pack: choice.pack, source: "app" };
        const res = await session.request("POST", "/api/billing/model-checkout", body, workspaceId);
        const answer = record(res.json);
        if (res.status === 200 && text(answer.url) && text(answer.checkout_id)) {
            return { ok: true, url: text(answer.url), checkoutId: text(answer.checkout_id) };
        }
        return { ok: false, reason: reasonOf(res), manageUrl: text(answer.manage_url) };
    }

    // Where a checkout stands: "open", "paid" or "ended".
    async function checkout(workspaceId, checkoutId) {
        const res = await session.request(
            "GET",
            `/api/billing/model-checkouts/${encodeURIComponent(checkoutId)}`,
            null,
            workspaceId,
        );
        if (res.status !== 200) {
            return { ok: false, reason: reasonOf(res) };
        }
        const body = record(res.json);
        if (body.id !== checkoutId || !["open", "paid", "ended"].includes(body.status)) {
            return { ok: false, reason: "unavailable" };
        }
        return { ok: true, status: body.status, credits: count(body.credits) };
    }

    return { workspaces, billing, models, startCheckout, checkout };
}

// A link the app may hand to the browser: S’more's own pages, or any HTTPS page (Stripe).
function opens(origin, url) {
    const value = text(url);
    return value.startsWith("https://") || value.startsWith(`${origin}/`);
}

module.exports = { create, opens };
