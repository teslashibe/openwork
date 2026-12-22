// The S’more account on this Mac as one state machine: who is signed in, which workspace is
// chosen, and what that workspace has for models (plan, credits, the gateway's model list).
//
// State is one of:
//   { phase: "out" }                                   nobody is signed in
//   { phase: "loading", attempt, saved }               reading the person's workspaces
//   { phase: "failed", attempt, saved, reason }        S’more could not be reached
//   { phase: "choosing", attempt, workspaces }         signed in, no workspace chosen yet
//   { phase: "ready", attempt, workspaces, workspace,  signed in, in a workspace
//     billing, models, refused, turns }
//
// In "ready", `billing` is { phase: "loading" } | { phase: "failed" } | { phase: "ready", data },
// `models` is null until the gateway's list arrives, and `refused` is the last model call the
// gateway turned down for credits (a session id and its message count), so one refusal re-reads
// the credits once. `turns` are the ids of the sessions with a turn running on a S’more model:
// the gateway knows a streamed answer's cost only when it ends, so the credits are read again
// as each turn ends.
//
// `step(state, event)` answers `[next, effects]` and does nothing else: the caller runs the
// effects, and each answer or timer comes back as an event. `attempt` goes up with every load,
// and an answer from an older attempt is dropped.
//
// Effects:
//   { type: "load", attempt }                          read the workspaces
//   { type: "fetch", attempt, workspaceId }            read billing and the model list
//   { type: "billing", attempt, workspaceId }          read billing only
//   { type: "remember", workspaceId }                  keep the chosen workspace ("" forgets it)
//   { type: "offer", workspaceId, models }             give the runtime the S’more models
//   { type: "withdraw" }                               take the S’more models away
//   { type: "expired" }                                the sign-in is gone: say so in the app

const OUT = Object.freeze({ phase: "out" });
// S’more no longer takes this Mac's sign-in (it ran out, or was ended in the web app).
const EXPIRED = Object.freeze([
    Object.freeze({ type: "expired" }),
    Object.freeze({ type: "remember", workspaceId: "" }),
    Object.freeze({ type: "withdraw" }),
]);

function start() {
    return OUT;
}

function attemptOf(state) {
    return state.attempt || 0;
}

function enter(state, workspaces, workspace) {
    const attempt = attemptOf(state) + 1;
    return [
        {
            phase: "ready",
            attempt,
            workspaces,
            workspace,
            billing: { phase: "loading" },
            models: null,
            refused: "",
            turns: [],
        },
        [
            { type: "remember", workspaceId: workspace.id },
            { type: "fetch", attempt, workspaceId: workspace.id },
        ],
    ];
}

function step(state, event) {
    switch (event.type) {
        case "signed_in": {
            const attempt = attemptOf(state) + 1;
            return [{ phase: "loading", attempt, saved: event.saved || "" }, [{ type: "load", attempt }]];
        }
        case "signed_out":
            // Also from "out": a sign-in that ended while the app was closed is cleared up too.
            return [{ phase: "out", attempt: attemptOf(state) }, [{ type: "remember", workspaceId: "" }, { type: "withdraw" }]];
        case "loaded": {
            if (state.phase !== "loading" || event.attempt !== state.attempt) return [state, []];
            const saved = event.workspaces.find((w) => w.id === state.saved);
            const only = event.workspaces.length === 1 ? event.workspaces[0] : null;
            const workspace = state.saved ? saved : only;
            if (workspace) return enter(state, event.workspaces, workspace);
            return [
                { phase: "choosing", attempt: state.attempt, workspaces: event.workspaces },
                [{ type: "withdraw" }],
            ];
        }
        case "load_failed":
            if (state.phase !== "loading" || event.attempt !== state.attempt) return [state, []];
            if (event.reason === "signed_out") return [{ phase: "out", attempt: state.attempt }, EXPIRED];
            return [{ phase: "failed", attempt: state.attempt, saved: state.saved, reason: event.reason }, []];
        case "retry": {
            if (state.phase !== "failed") return [state, []];
            const attempt = state.attempt + 1;
            return [{ phase: "loading", attempt, saved: state.saved }, [{ type: "load", attempt }]];
        }
        case "pick": {
            if (state.phase !== "choosing" && state.phase !== "ready") return [state, []];
            const workspace = state.workspaces.find((w) => w.id === event.workspaceId);
            if (!workspace) return [state, []];
            if (state.phase === "ready" && state.workspace.id === workspace.id) return [state, []];
            return enter(state, state.workspaces, workspace);
        }
        case "billing":
            if (state.phase !== "ready" || event.attempt !== state.attempt) return [state, []];
            return [Object.assign({}, state, { billing: { phase: "ready", data: event.data } }), []];
        case "billing_failed":
            if (state.phase !== "ready" || event.attempt !== state.attempt) return [state, []];
            if (event.reason === "signed_out") return [{ phase: "out", attempt: state.attempt }, EXPIRED];
            // A failed re-read keeps the figures already on screen.
            if (state.billing.phase === "ready") return [state, []];
            return [Object.assign({}, state, { billing: { phase: "failed" } }), []];
        case "models":
            if (state.phase !== "ready" || event.attempt !== state.attempt) return [state, []];
            if (event.reason === "signed_out") return [{ phase: "out", attempt: state.attempt }, EXPIRED];
            if (!event.models.length) return [Object.assign({}, state, { models: [] }), [{ type: "withdraw" }]];
            return [state, [{ type: "offer", attempt: state.attempt, workspaceId: state.workspace.id, models: event.models }]];
        case "offered":
            if (state.phase !== "ready" || event.attempt !== state.attempt) return [state, []];
            return [Object.assign({}, state, { models: event.models }), []];
        case "refresh":
            if (state.phase !== "ready") return [state, []];
            return [state, [{ type: "billing", attempt: state.attempt, workspaceId: state.workspace.id }]];
        case "refused":
            if (state.phase !== "ready" || state.refused === event.key) return [state, []];
            return [
                Object.assign({}, state, { refused: event.key }),
                [{ type: "billing", attempt: state.attempt, workspaceId: state.workspace.id }],
            ];
        case "turn": {
            if (state.phase !== "ready") return [state, []];
            const running = state.turns.includes(event.sessionId);
            if (event.busy === running) return [state, []];
            if (event.busy) {
                return [Object.assign({}, state, { turns: state.turns.concat([event.sessionId]) }), []];
            }
            return [
                Object.assign({}, state, { turns: state.turns.filter((id) => id !== event.sessionId) }),
                [{ type: "billing", attempt: state.attempt, workspaceId: state.workspace.id }],
            ];
        }
        default:
            return [state, []];
    }
}

// Whether a model call S’more turned down (`status` 402 or 403) still stands, going by the
// workspace's figures: no credits left, the person's limit reached, or a model that needs a plan.
// Before the figures are read, the refusal itself is the answer.
function blocked(state, status) {
    if (state.phase !== "ready") return false;
    if (state.billing.phase !== "ready") return true;
    const data = state.billing.data;
    if (status === 403) return data.plan == null;
    return data.credits <= 0 || (data.limit != null && data.used >= data.limit);
}

module.exports = { start, step, blocked };
