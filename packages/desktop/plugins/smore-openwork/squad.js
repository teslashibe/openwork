// Squad configuration, Settings › Squad page (`DesktopWork.dc.html`, `DesktopSettingsModels.dc.html`),
// server/OpenUltraCode role sync, and the in-timeline `Squad` card (`DesktopSquad.dc.html`).

const ui = require("@opencode/ui");
const parts = require("./parts");
const providers = require("./providers");
const config = require("./config");

const SQUAD_SIZES = ["2", "3", "4", "6", "8", "12"];

const EFFORT_OPTIONS = [
    { value: "low", label: "Low" },
    { value: "medium", label: "Medium" },
    { value: "high", label: "High" },
];

// Built-in catalog order matching Desktop.dc.html & DesktopApp.dc.html:
// S’more's own models come from its gateway (`buildModelOptions`); Venice lists Grok 4.7, DeepSeek V4 Pro 0813, Kimi K3 first.
const CURATED_MODELS = {
    venice: [
        { id: "venice/grok-4.7", label: "Grok 4.7 (Venice)" },
        { id: "venice/deepseek-v4-pro-0813", label: "DeepSeek V4 Pro 0813 (Venice)" },
        { id: "venice/kimi-k3", label: "Kimi K3 (Venice)" },
    ],
    anti: [
        { id: "google-agy/gemini-3.1-pro", label: "Gemini 3.1 Pro (Antigravity)" },
        { id: "google-agy/claude-opus-4-6", label: "Opus 4.6 (Antigravity)" },
    ],
    gpt: [
        { id: "openai/gpt-5.4", label: "GPT-5.4 (ChatGPT)" },
        { id: "openai/codex-5.3", label: "Codex 5.3 (ChatGPT)" },
    ],
    claude: [
        { id: "claude-agent/opus", label: "Claude Opus (Claude)" },
        { id: "claude-agent/sonnet", label: "Claude Sonnet (Claude)" },
    ],
    ali: [
        { id: "bailian-token-plan/qwen4-max", label: "Qwen4 Max (Alibaba Model Studio)" },
        { id: "bailian-token-plan/deepseek-v4-pro-0813", label: "DeepSeek V4 Pro 0813 (Alibaba Model Studio)" },
        { id: "bailian-token-plan/glm-5.4", label: "GLM-5.4 (Alibaba Model Studio)" },
    ],
    or: providers.OPENROUTER_FREE_MODELS.map((m) => ({ id: `openrouter/${m[0]}`, label: `${m[1]} (OpenRouter, free)` })),
};

function accountMeta(acctKey, customName) {
    if (acctKey === "smore") {
        return { key: "smore", init: "S", mark: "", name: "S’more" };
    }
    if (acctKey === "own" && customName) {
        const init = String(customName).trim().slice(0, 2).toUpperCase() || "KY";
        return { key: "own", init, mark: "", name: customName };
    }
    const found = providers.ALL_ACCOUNTS.find((a) => a.key === acctKey || a.serverId === acctKey);
    if (found) {
        return { key: found.key, init: found.init, mark: found.mark, name: found.name };
    }
    return { key: acctKey || "smore", init: "S", mark: "", name: "S’more" };
}

// An account's own mark on a tile: S’more's flame, a provider's mark, or its letters.
function accountTile(acct) {
    return acct.key === "smore" ? parts.flameTile() : parts.markTile(acct.mark, acct.init);
}

function accountKeyFromModel(modelValue) {
    const prefix = String(modelValue || "").split("/")[0];
    if (prefix === "smore") return "smore";
    const found = providers.ALL_ACCOUNTS.find((a) => a.key === prefix || a.serverId === prefix);
    return found ? found.key : "smore";
}

// `smoreModels` is what S’more's gateway offers the chosen workspace (`account_ui.js`): empty
// when nobody is signed in or no workspace is chosen. `t` reads the plugin's strings.
function buildModelOptions(onboardingState, Models, smoreModels, t) {
    const conn = onboardingState.connected || {};
    const customName = onboardingState.customProviderName || "";
    const activeKeys = [];
    for (const a of providers.ALL_ACCOUNTS) {
        if (conn[a.key]) activeKeys.push(a.key);
    }

    const seen = new Set();
    const options = [];
    for (const model of smoreModels || []) {
        const id = `smore/${model.id}`;
        if (!seen.has(id)) {
            seen.add(id);
            options.push({ value: id, label: t("squad.model.smore", { name: model.name }) });
        }
    }
    for (const k of activeKeys) {
        const discovered = onboardingState.discovered && onboardingState.discovered[k];
        const acct = providers.ALL_ACCOUNTS.find((a) => a.key === k);
        const curated = discovered && discovered.length
            ? discovered.map((id) => ({ id: `${acct.serverId}/${id}`, label: `${id} (${acct.name})` }))
            : onboardingState.discovered ? [] : CURATED_MODELS[k] || [];
        for (const item of curated) {
            if (!seen.has(item.id)) {
                seen.add(item.id);
                const label = k === "own" && customName
                    ? `${item.id.slice(7)} (${customName})`
                    : item.label;
                options.push({ value: item.id, label });
            }
        }
    }

    // Merge live models from OpenCode's catalog so newly connected provider models show immediately.
    if (Models && typeof Models.List === "function") {
        try {
            const live = Models.List() || [];
            for (const entry of live) {
                if (!entry || !entry.providerId || !entry.modelId) continue;
                const fullId = `${entry.providerId}/${entry.modelId}`;
                if (seen.has(fullId)) continue;
                const match = providers.ALL_ACCOUNTS.find((a) => a.serverId === entry.providerId);
                if (match && conn[match.key] && !onboardingState.discovered) {
                    seen.add(fullId);
                    const mName = entry.name || entry.modelId;
                    options.push({ value: fullId, label: `${mName} (${match.name})` });
                }
            }
        } catch (_err) {
            // Safe fallback to curated catalog
        }
    }

    // Nothing to run on yet: one row that says so keeps the lists from being empty.
    if (options.length === 0) {
        options.push({ value: "", label: t("squad.model.none") });
    }
    return options;
}

// The squad starts on the first account that has models, in the order the models step lists them
// (`DesktopWork.dc.html`): the lead on that account's first model, its largest, and the team
// members on the one half-way down its list, a mid-sized one.
const DEFAULT_ORDER = Object.freeze(["claude-agent", "openai", "google-agy", "smore"]);

function startingSquad(options) {
    const prefixes = DEFAULT_ORDER.concat(providers.ALL_ACCOUNTS.map((a) => a.serverId));
    for (const prefix of prefixes) {
        const own = options.filter((o) => o.value.startsWith(`${prefix}/`));
        if (own.length) return { lead: own[0].value, crew: own[Math.floor(own.length / 2)].value };
    }
    const first = options[0] ? options[0].value : "";
    return { lead: first, crew: first };
}

function resolveSquadValues(squadState, _onboardingState, options) {
    const start = startingSquad(options);
    const valid = (v) => options.some((o) => o.value === v);
    const lead = valid(squadState.lead) ? squadState.lead : start.lead;
    const crew = valid(squadState.crew) ? squadState.crew : start.crew;
    const defaultModel = valid(squadState.defaultModel) ? squadState.defaultModel : lead;
    const count = SQUAD_SIZES.includes(String(squadState.count)) ? String(squadState.count) : "4";
    const effort = ["low", "medium", "high"].includes(squadState.effort) ? squadState.effort : "high";

    return { lead, crew, defaultModel, count, effort };
}

function renderSquadSection(opts) {
    const { values, options, customName, onSetLead, onSetCount, onSetCrew, showPreview } = opts;
    const countNum = Number(values.count) || 4;
    const leadAcct = accountMeta(accountKeyFromModel(values.lead), customName);
    const crewAcct = accountMeta(accountKeyFromModel(values.crew), customName);
    const summaryLine = leadAcct.key === crewAcct.key
        ? `1 lead and ${countNum} team members, all on ${leadAcct.name}`
        : `Lead on ${leadAcct.name}, ${countNum} team members on ${crewAcct.name}`;

    const sizeOptions = SQUAD_SIZES.map((n) => ({ value: n, label: n }));
    const crewTiles = [];
    for (let i = 0; i < countNum; i++) {
        crewTiles.push(accountTile(crewAcct));
    }

    return ui.col({ w: "full", gap: 16 }, [
        parts.section(opts.sectionTitle || "Defaults for new sessions", [
            parts.listCard("smore-squad-seats", [
                parts.listRow({
                    key: "smore-squad-lead",
                    title: "Lead model",
                    description: "Plans the work and checks what comes back, starts on your largest connected model",
                    right: ui.select({
                        key: "smore-squad-lead-select",
                        value: values.lead,
                        options,
                        onChange: onSetLead,
                    }),
                }),
                parts.listRow({
                    key: "smore-squad-count",
                    title: "Team members (agents)",
                    description: "How many work at once",
                    right: ui.select({
                        key: "smore-squad-count-select",
                        value: values.count,
                        options: sizeOptions,
                        onChange: onSetCount,
                    }),
                }),
                parts.listRow({
                    key: "smore-squad-crew",
                    title: "Team member model",
                    description: "The model every team member runs on, starts on a mid-sized one",
                    right: ui.select({
                        key: "smore-squad-crew-select",
                        value: values.crew,
                        options,
                        onChange: onSetCrew,
                    }),
                }),
            ]),
        ]),
        showPreview !== false
            ? parts.section("Each request", [
                parts.listCard("smore-squad-preview", [
                    ui.row(
                        {
                            w: "full",
                            minH: 56,
                            px: 16,
                            py: 12,
                            gap: 8,
                            align: "center",
                            wrap: true,
                            role: "img",
                            label: summaryLine,
                        },
                        [
                            accountTile(leadAcct),
                            ui.icon("arrow-right", { size: 16, color: "icon-weak" }),
                            ...crewTiles,
                            ui.spacer({ grow: 1 }),
                            ui.text(summaryLine, {
                                size: 13,
                                color: "text-weak",
                                textAlign: "end",
                            }),
                        ],
                    ),
                ]),
            ])
            : null,
    ]);
}

const PY_SYNC_SQUAD = `
if payload.get("defaultModel"):
    data["model"] = payload["defaultModel"]
if payload.get("crew") and payload.get("lead"):
    count = int(payload["count"])
    if count not in (2,3,4,6,8,12): raise ValueError("Unsupported team size")
    # The squad's entries were named openwork-* before the app became S’more Camp. Drop those, so
    # the old command does not stay behind pointing at settings this save no longer updates.
    data.get("agents", {}).pop("openwork-member", None)
    data.get("commands", {}).pop("openwork-team", None)
    worker = data.setdefault("agents", {}).setdefault("camp-member", {})
    worker.update({"mode":"subagent", "model":payload["crew"], "description":"Complete one part of a S’more Camp squad task"})
    command = data.setdefault("commands", {}).setdefault("camp-team", {})
    command.update({
        "model":payload["lead"],
        "description": "Run a squad with %d team members" % count,
        "template": "Act as the squad lead. Use the subagent tool with agent camp-member to delegate distinct parts to %d team members in parallel. Wait for their results and verify the combined work. Report any missing results. Task: $ARGUMENTS" % count,
    })
`;

async function syncSquadToServerAsync(Process, Composer, values) {
    const saved = await config.write(Process, PY_SYNC_SQUAD, values);
    if (!saved.ok) return saved;
    if (Composer && typeof Composer.Active === "function" && Composer.Active() && values.defaultModel) {
        const slash = String(values.defaultModel).indexOf("/");
        if (slash > 0) {
            const pid = values.defaultModel.slice(0, slash);
            const mid = values.defaultModel.slice(slash + 1);
            try {
                Composer.SetModel(pid, mid, values.effort);
            } catch (_err) {
                // Model may not be active in composer yet
            }
        }
    }
    return saved;
}

// Renders a ```squad JSON fenced block in the timeline matching `DesktopSquad.dc.html`.
function renderSquadCodeBlock(view, rawCode, squadDefaults, onboardingState, Tabs) {
    let spec = null;
    try {
        spec = JSON.parse(rawCode);
    } catch (_err) {
        return null;
    }
    if (!spec || typeof spec !== "object") {
        return null;
    }
    const customName = onboardingState.customProviderName || "";
    const leadModel = spec.leadModel || squadDefaults.lead || "";
    const leadAcct = accountMeta(accountKeyFromModel(leadModel), customName);
    const crewAcct = accountMeta(accountKeyFromModel(spec.crewModel || squadDefaults.crew || leadModel), customName);
    const members = Array.isArray(spec.members) ? spec.members : [];
    const summary = spec.summary || (leadAcct.key === crewAcct.key
        ? `1 lead and ${members.length} team members, all on ${crewAcct.name}`
        : `Lead on ${leadAcct.name}, ${members.length} team members on ${crewAcct.name}`);

    const memberRows = members.map((m, idx) => {
        const pct = typeof m.progress === "number" ? Math.max(0, Math.min(100, m.progress)) : 0;
        const status = String(m.status || "Working");
        const variant = status === "Done" ? "success" : status === "Question" ? "warning" : "neutral";
        const sid = m.sessionId ? String(m.sessionId) : "";
        return parts.listRow({
            key: `squad-member-${idx}`,
            leading: m.init ? parts.letterTile(m.init, true) : accountTile(crewAcct),
            title: String(m.name || `Team member ${idx + 1}`),
            description: String(m.task || ""),
            right: [
                typeof m.progress === "number" || m.countText
                    ? ui.col({ w: 120, gap: 4 }, [
                        ui.progressBar({ value: pct, max: 100, label: String(m.name || "Progress") }),
                        m.countText ? ui.text(String(m.countText), { size: 12, color: "text-weak" }) : null,
                    ])
                    : null,
                ui.badge({ text: status, variant }),
                ui.button({
                    text: "Open",
                    variant: "ghost",
                    size: "small",
                    disabled: !sid,
                    onPress: sid
                        ? view.Handler(() => {
                            if (Tabs && typeof Tabs.Open === "function") {
                                Tabs.Open({ sessionId: sid });
                            }
                        })
                        : undefined,
                }),
            ],
        });
    });

    return parts.listCard("squad-timeline-card", [
        ui.row({ w: "full", px: 16, py: 10, gap: 8, align: "center" }, [
            ui.text("Squad", { size: 13, weight: "medium", color: "text-strong" }),
            ui.spacer({ grow: 1 }),
            ui.text(summary, { size: 12, color: "text-weak" }),
        ]),
        parts.listRow({
            key: "squad-lead-row",
            leading: accountTile(leadAcct),
            title: "Lead",
            description: String(spec.leadTask || "Plans the work and checks what comes back"),
            right: ui.badge({ text: String(spec.leadBadge || leadModel), variant: "subtle" }),
        }),
        ...memberRows,
    ]);
}

module.exports = {
    SQUAD_SIZES,
    EFFORT_OPTIONS,
    accountMeta,
    accountTile,
    accountKeyFromModel,
    buildModelOptions,
    resolveSquadValues,
    renderSquadSection,
    syncSquadToServerAsync,
    renderSquadCodeBlock,
};
