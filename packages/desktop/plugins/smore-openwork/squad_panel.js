// The squad's side panel (`DesktopApp.dc.html`, `squadOpen`): the lead and each team member of the
// session on show. It opens when a squad starts, and the session header keeps a button for it.
//
// A team member is a session the lead started with the `camp-member` agent (`squad.js` writes that
// agent and the `/camp-team` command). The app knows each one's title and whether it is still
// working, so the panel counts team members done, not what they found.

const ui = require("@opencode/ui");
const parts = require("./parts");
const squad = require("./squad");

const PANEL = "squad";
const MEMBER = "camp-member";

// What the panel shows for one session, from the sessions the app holds.
function read(Sessions, sessionId) {
    const lead = sessionId ? Sessions.Get(sessionId) : null;
    if (!lead) return { lead: null, team: [], done: 0 };
    const team = (Sessions.List({ directory: lead.directory }) || [])
        .filter((s) => s.parentId === lead.id && s.agent === MEMBER)
        .sort((a, b) => (a.created || 0) - (b.created || 0));
    return { lead, team, done: team.filter((s) => !s.busy).length };
}

function modelOf(session, fallback) {
    return session.providerId && session.modelId ? `${session.providerId}/${session.modelId}` : fallback || "";
}

// `.oc-sq-row`: one team member, opening its own session.
function memberRow(view, Tabs, member, index, acct) {
    return ui.frame(
        {
            key: `squad-member-${member.id}`,
            w: "full",
            direction: "row",
            minH: 56,
            px: 16,
            py: 10,
            gap: 12,
            align: "center",
            hover: "surface-hover",
            role: "button",
            label: `Open ${member.title || `team member ${index + 1}`}`,
            focusable: true,
            onPress: view.Handler(() => Tabs.Open({ sessionId: member.id })),
        },
        [
            squad.accountTile(acct),
            ui.col({ grow: 1, shrink: true, minW: 0, gap: 2 }, [
                ui.text(member.title || `Team member ${index + 1}`, Object.assign({}, parts.TITLE_STYLE, { wrap: false, truncate: true })),
                ui.text(`Team member ${index + 1}`, parts.LINE_STYLE),
            ]),
            ui.badge({ text: member.busy ? "Working" : "Done", variant: member.busy ? "neutral" : "success" }),
        ],
    );
}

function render(view, env, sessionId) {
    const { lead, team, done } = read(env.Sessions, sessionId);
    if (!lead || !team.length) {
        return ui.col({ w: "full", pad: 16 }, [
            ui.text("No squad in this session. Start one with /camp-team and your task", Object.assign({}, parts.LINE_STYLE, { wrap: true })),
        ]);
    }
    const defaults = env.readSquad();
    const customName = env.readOnboarding().customProviderName || "";
    const leadModel = modelOf(lead, defaults.lead);
    const leadAcct = squad.accountMeta(squad.accountKeyFromModel(leadModel), customName);
    const crewAcct = squad.accountMeta(squad.accountKeyFromModel(modelOf(team[0], defaults.crew || leadModel)), customName);
    const line = leadAcct.key === crewAcct.key
        ? `1 lead and ${team.length} team members, all on ${crewAcct.name}`
        : `Lead on ${leadAcct.name}, ${team.length} team members on ${crewAcct.name}`;

    return ui.col({ w: "full", pad: 16, gap: 16, scrollY: true }, [
        ui.col({ w: "full", gap: 8 }, [
            ui.text(`${done} of ${team.length} team members done`, parts.TITLE_STYLE),
            ui.progressBar({ key: "squad-progress", w: "full", value: done, max: team.length, label: "Team members done" }),
            ui.text(line, parts.LINE_STYLE),
        ]),
        parts.listCard("squad-panel-rows", [
            parts.listRow({
                key: "squad-panel-lead",
                leading: squad.accountTile(leadAcct),
                title: "Lead",
                description: lead.title || "Plans the work and checks what comes back",
                right: leadModel ? ui.badge({ text: lead.modelId || leadModel, variant: "subtle" }) : null,
            }),
            ...team.map((member, index) => memberRow(view, env.Tabs, member, index, crewAcct)),
        ]),
    ]);
}

// `env`: `{ Sessions, Layout, Tabs, readSquad, readOnboarding }`.
function install(ctx, env) {
    const { Sessions, Layout } = env;
    const changed = ctx.CreateSignal();
    // The sessions whose squad has opened the panel once. Closing it then stays the person's choice.
    const opened = new Set();

    ctx.AddPanel({
        id: PANEL,
        title: "Squad",
        icon: "branch-out",
        launcher: false,
        transient: true,
        // A list, not a document: narrow enough to sit beside the chat in a small window.
        width: 360,
        enabled: (sessionId) => read(Sessions, sessionId).team.length > 0,
        tabTitle: (sessionId) => {
            const n = read(Sessions, sessionId).team.length;
            return n ? `${n} team members` : "Squad";
        },
        render: (view, props) => {
            changed.Version();
            return render(view, env, props.sessionId);
        },
    });

    // `.oc-revbtn`: the header's button for the squad, lit while its panel is on show.
    ctx.AddSlot({
        id: "squad-button",
        at: "session.header",
        order: 30,
        render(view, props) {
            changed.Version();
            const sessionId = props.sessionId || "";
            const n = read(Sessions, sessionId).team.length;
            if (!n) return null;
            const shown = Layout.PanelState(PANEL, sessionId) === "visible";
            // Beside an open side region the header has little room, so the button keeps only its count.
            const short = props.compact || Layout.RegionOpen(sessionId);
            return ui.button({
                key: "squad-header-button",
                icon: "branch-out",
                text: short ? String(n) : `${n} team members`,
                label: `${n} team members`,
                variant: shown ? "neutral" : "ghost",
                size: "small",
                help: shown ? "Hide squad" : "Show squad",
                onPress: view.Handler(() => Layout.TogglePanel(PANEL, { sessionId })),
            });
        },
    });

    // A team member starting or finishing redraws the panel, and the first one in the session on
    // show opens it.
    Sessions.Changed.Connect((session) => {
        if (!session || session.agent !== MEMBER || !session.parentId) return;
        changed.Fire();
        const routed = Sessions.Routed();
        if (!routed || routed.id !== session.parentId || opened.has(routed.id)) return;
        opened.add(routed.id);
        if (!Layout.Narrow()) Layout.OpenPanel(PANEL, { sessionId: routed.id });
    });
}

module.exports = { PANEL, install };
