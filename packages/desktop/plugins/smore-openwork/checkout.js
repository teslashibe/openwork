// Buying credits or choosing a plan, as one state machine (`DesktopCredits`, `DesktopPlans`,
// `DesktopCreditsWaiting`, `DesktopCreditsDone`). The card is typed on Stripe, in the browser:
// the app starts a checkout, opens it, and asks S’more every three seconds whether it was paid.
//
// State is one of:
//   { phase: "closed", attempt }
//   { phase: "pick", attempt, kind, choice, error }  the list of packs or plans; `error` is ""
//                                                     or why the last try failed
//   { phase: "opening", attempt, kind, choice }      asking S’more for a checkout
//   { phase: "waiting", attempt, kind, choice,       Checking the purchase made in Stripe
//     checkoutId, url, failures }
//   { phase: "unknown", attempt, kind, choice,       Paused until the buyer checks again
//     checkoutId, url }
//   { phase: "done", attempt, kind, choice,          paid; `total` is null until the
//     credits, total }                                workspace's new figure is read
//   { phase: "ended", attempt, kind, choice }        the checkout ran out or was called off
//
// `kind` is "credits" or "plan". `choice` is the pack number or the plan id; "" in the plan
// list is pay as you go, which has nothing to pay for. `attempt` counts the checkouts started
// since the app opened.
//
// `step(state, event)` answers `[next, effects]` and does nothing else. Timers and answers
// arrive as events carrying the `attempt` they belong to, and a late one is dropped.
//
// Effects:
//   { type: "create", attempt, kind, choice }        POST /api/billing/model-checkout
//   { type: "open", url }                            open a link in the browser
//   { type: "wait", attempt, seconds }               a timer, answered by a "tick" event
//   { type: "poll", attempt, checkoutId }            GET /api/billing/model-checkouts/{id}
//   { type: "refresh", attempt }                     re-read the workspace's credits
//   { type: "expired" }                              clear the expired device session
//   { type: "manage", url }                          open the workspace's billing page (`url`
//                                                     when S’more named it, else "")
//   { type: "close" }                                close the dialog

const POLL_SECONDS = 3;
const MAX_FAILURES = 3;

function start() {
    return { phase: "closed", attempt: 0 };
}

function closed(state) {
    return { phase: "closed", attempt: state.attempt };
}

function pick(state, kind, choice, error) {
    return { phase: "pick", attempt: state.attempt, kind, choice, error };
}

function step(state, event) {
    switch (event.type) {
        case "open":
            return [pick(state, event.kind, event.choice, ""), []];
        case "select":
            if (state.phase !== "pick") return [state, []];
            return [pick(state, state.kind, event.choice, ""), []];
        case "continue": {
            if (state.phase !== "pick") return [state, []];
            // `event.current` is the plan the workspace is on, "" for pay as you go.
            if (state.kind === "plan" && state.choice === event.current) {
                return [closed(state), [{ type: "close" }]];
            }
            // Leaving a plan is done on the workspace's billing page.
            if (state.kind === "plan" && state.choice === "") {
                return [closed(state), [{ type: "manage", url: "" }, { type: "close" }]];
            }
            const attempt = state.attempt + 1;
            return [
                { phase: "opening", attempt, kind: state.kind, choice: state.choice },
                [{ type: "create", attempt, kind: state.kind, choice: state.choice }],
            ];
        }
        case "created":
            if (state.phase !== "opening" || event.attempt !== state.attempt) return [state, []];
            return [
                {
                    phase: "waiting",
                    attempt: state.attempt,
                    kind: state.kind,
                    choice: state.choice,
                    checkoutId: event.checkoutId,
                    url: event.url,
                    failures: 0,
                },
                [
                    { type: "open", url: event.url },
                    { type: "wait", attempt: state.attempt, seconds: POLL_SECONDS },
                ],
            ];
        case "refused":
            if (state.phase !== "opening" || event.attempt !== state.attempt) return [state, []];
            if (event.reason === "signed_out") return [closed(state), [{ type: "close" }, { type: "expired" }]];
            // The workspace has a plan already: plans are changed on its billing page.
            if (event.reason === "plan_exists") {
                return [closed(state), [{ type: "manage", url: event.manageUrl || "" }, { type: "close" }]];
            }
            return [pick(state, state.kind, state.choice, event.reason), []];
        case "tick":
            if (state.phase !== "waiting" || event.attempt !== state.attempt) return [state, []];
            return [state, [{ type: "poll", attempt: state.attempt, checkoutId: state.checkoutId }]];
        case "status": {
            if (state.phase !== "waiting" || event.attempt !== state.attempt) return [state, []];
            if (event.reason === "signed_out") return [closed(state), [{ type: "close" }, { type: "expired" }]];
            if (event.status === "paid") {
                return [
                    {
                        phase: "done",
                        attempt: state.attempt,
                        kind: state.kind,
                        choice: state.choice,
                        credits: event.credits,
                        total: null,
                    },
                    [{ type: "refresh", attempt: state.attempt }],
                ];
            }
            if (event.status === "ended") {
                return [{ phase: "ended", attempt: state.attempt, kind: state.kind, choice: state.choice }, []];
            }
            // An unavailable checkout can still have been paid. Never start a second one here.
            const failures = event.status === "open" ? 0 : state.failures + 1;
            if (failures >= MAX_FAILURES || event.reason === "checkout_not_found") {
                const { attempt, kind, choice, checkoutId, url } = state;
                return [{ phase: "unknown", attempt, kind, choice, checkoutId, url }, []];
            }
            return [Object.assign({}, state, { failures }), [{ type: "wait", attempt: state.attempt, seconds: POLL_SECONDS }]];
        }
        case "check":
            if (state.phase !== "unknown") return [state, []];
            return [
                Object.assign({}, state, { phase: "waiting", failures: 0 }),
                [{ type: "poll", attempt: state.attempt, checkoutId: state.checkoutId }],
            ];
        case "balance":
            if (state.phase !== "done" || event.attempt !== state.attempt) return [state, []];
            return [Object.assign({}, state, { total: event.total }), []];
        case "reopen":
            if (state.phase !== "waiting") return [state, []];
            return [state, [{ type: "open", url: state.url }]];
        case "again":
            if (state.phase !== "ended") return [state, []];
            return [pick(state, state.kind, state.choice, ""), []];
        case "close":
            if (state.phase === "closed") return [state, []];
            return [closed(state), [{ type: "close" }]];
        case "dismissed":
            return [closed(state), []];
        default:
            return [state, []];
    }
}

module.exports = { start, step, POLL_SECONDS };
