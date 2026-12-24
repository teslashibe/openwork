// Set-up step 1, the three screens of bringing a set-up over: what was found on this computer
// (`DesktopBring.dc.html`), the copy as it runs (`DesktopBringing.dc.html`) and what came over
// (`DesktopBrought.dc.html`). Each takes the wizard's own state and hands back nodes.

const ui = require("@opencode/ui");
const parts = require("./parts");
const migration = require("./migration");

const COUNT_STYLE = Object.freeze(Object.assign({}, parts.LINE_STYLE, { wrap: false, noWrap: true, tabular: true }));

// `.oc-tw`: the arrow that opens a tool, or one part of it.
function twisty(key, label, open, onPress) {
    return ui.iconButton({
        key,
        icon: open ? "chevron-down" : "chevron-right",
        variant: "ghost-muted",
        size: "small",
        label,
        expanded: open,
        onPress,
    });
}

// A tick box on its own, named for a screen reader by the row it sits in. A dash says some of
// what it stands for is ticked.
function box(key, label, pick, onChange) {
    return ui.box({ w: 16, h: 20, shrink: false }, [
        ui.checkbox({
            key,
            text: "",
            label,
            checked: pick.n === pick.of && pick.of > 0,
            indeterminate: pick.n > 0 && pick.n < pick.of,
            surface: "layer-1",
            onChange,
        }),
    ]);
}

// Ticking a tool or a part ticks everything under it, and ticking it again clears it.
function setOff(off, keys, leave) {
    for (const key of keys) {
        if (leave) off[key] = true;
        else delete off[key];
    }
}

// `DesktopBring`: each tool found, opening into its parts, and each longer part into its items.
// `state` is `{ tools, off, open }`; `changed` runs after a tick or an arrow.
function found(view, state, changed) {
    const flip = (key) => view.Handler(() => {
        state.open[key] = !state.open[key];
        changed();
    });
    const rows = [];
    for (const tool of state.tools) {
        const pick = migration.toolPick(tool, state.off);
        const toolOpen = Boolean(state.open[tool.id]) && tool.groups.length > 0;
        const toolKeys = tool.groups.flatMap((group) => group.items.map((item) => migration.itemKey(tool, group, item)));
        const inner = [
            ui.row({ w: "full", minH: 56, pl: 8, pr: 16, py: 10, gap: 8, align: "center" }, [
                tool.groups.length
                    ? twisty(`found-open-${tool.id}`, `What ${tool.name} keeps`, toolOpen, flip(tool.id))
                    : ui.box({ w: 24, shrink: false }),
                // A tool with only memory files has nothing to tick: those are reviewed one at a time.
                tool.groups.length
                    ? box(`found-${tool.id}`, `Bring ${tool.name} over`, pick, view.Handler(() => {
                        setOff(state.off, toolKeys, pick.n === pick.of);
                        changed();
                    }))
                    : ui.box({ w: 16, shrink: false }),
                ui.box({ pl: 4, shrink: false }, [parts.markTile(tool.mark, tool.name.slice(0, 1))]),
                ui.col({ grow: 1, shrink: true, minW: 120, gap: 2 }, [
                    ui.text(tool.name, parts.TITLE_STYLE),
                    ui.text(
                        tool.groups.length
                            ? migration.toolLine(tool, state.off)
                            : `${migration.plural(tool.memories, "memory file")}, reviewed one at a time`,
                        parts.LINE_STYLE,
                    ),
                ]),
                pick.of
                    ? ui.text(pick.n === pick.of ? migration.plural(pick.of, "item") : `${pick.n} of ${pick.of}`, COUNT_STYLE)
                    : null,
            ]),
        ];
        if (toolOpen) {
            for (const group of tool.groups) {
                const id = `${tool.id}/${group.k}`;
                const gp = migration.groupPick(tool, group, state.off);
                const keys = group.items.map((item) => migration.itemKey(tool, group, item));
                // A part with one item names it; a longer one counts what is ticked and opens.
                const deep = gp.of > 1;
                const groupOpen = deep && Boolean(state.open[id]);
                inner.push(
                    ui.row({ key: `found-part-${id}`, w: "full", minH: 36, pl: 40, pr: 16, py: 6, gap: 8, align: "center" }, [
                        deep
                            ? twisty(`found-open-${id}`, `${group.label} from ${tool.name}`, groupOpen, flip(id))
                            : ui.box({ w: 24, shrink: false }),
                        box(`found-${id}`, `${group.label} from ${tool.name}`, gp, view.Handler(() => {
                            setOff(state.off, keys, gp.n === gp.of);
                            changed();
                        })),
                        ui.text(group.label, parts.TITLE_STYLE),
                        ui.spacer({ grow: 1 }),
                        ui.text(deep ? (gp.n === gp.of ? String(gp.of) : `${gp.n} of ${gp.of}`) : group.items[0].name, COUNT_STYLE),
                    ]),
                );
                if (!groupOpen) continue;
                for (const item of group.items) {
                    const key = migration.itemKey(tool, group, item);
                    const on = !state.off[key];
                    inner.push(
                        ui.row({ key: `found-item-${key}`, w: "full", minH: 32, pl: 104, pr: 16, py: 4, gap: 8, align: "center" }, [
                            box(`found-${key}`, item.name, { n: on ? 1 : 0, of: 1 }, view.Handler(() => {
                                setOff(state.off, [key], on);
                                changed();
                            })),
                            ui.text(item.name, Object.assign({}, parts.LINE_STYLE, { color: "text-strong", wrap: false, truncate: true })),
                            ui.spacer({ grow: 1 }),
                            group.k === "sess"
                                ? ui.text(migration.plural(item.n, tool.chat ? "chat" : "session"), COUNT_STYLE)
                                : null,
                        ]),
                    );
                }
            }
            inner.push(ui.box({ h: 6 }));
        }
        rows.push(ui.col({ key: `found-tool-${tool.id}`, w: "full" }, inner));
    }
    return rows;
}

// How far each kind has come: `at` counts what the copy has reported so far, kind by kind.
function progress(totals, at) {
    let waiting = true;
    return migration.KINDS.filter(([k]) => totals[k] > 0).map(([k, name]) => {
        const got = Math.min(totals[k], (at && at[k]) || 0);
        const done = got >= totals[k];
        const now = !done && waiting;
        if (now) waiting = false;
        return { k, name, n: totals[k], got, done, now };
    });
}

// `DesktopBringing`: each kind copies in turn, with the count and the bar under them.
function copying(totals, at) {
    const kinds = progress(totals, at);
    const total = kinds.reduce((sum, kind) => sum + kind.n, 0);
    const got = kinds.reduce((sum, kind) => sum + kind.got, 0);
    return [
        parts.listCard("bringing-kinds", kinds.map((kind) =>
            ui.row({ key: `bringing-${kind.k}`, w: "full", minH: 44, px: 16, py: 10, gap: 12, align: "center" }, [
                ui.box({ w: 16, h: 16, shrink: false }, [
                    kind.done
                        ? ui.icon("check", { size: 16, color: "status-success" })
                        : kind.now ? ui.loader({ size: 16 }) : null,
                ]),
                ui.text(kind.name, Object.assign({}, parts.TITLE_STYLE, kind.done || kind.now ? {} : { color: "text-weak" })),
                ui.spacer({ grow: 1 }),
                ui.text(kind.done ? String(kind.n) : `${kind.got} of ${kind.n}`, COUNT_STYLE),
            ]),
        )),
        parts.section(`${got} of ${total} items`, [
            ui.progressBar({ key: "bringing-progress", w: "full", value: got, max: Math.max(1, total), label: "Items copied" }),
        ]),
    ];
}

// `DesktopBrought`: what came over by kind, then each tool's share of it. `result` is what the
// copy reported, so the numbers are what landed, not what was ticked.
function copied(view, state, result, extra) {
    const byKind = result.kinds || {};
    const byTool = result.tools || {};
    const tiles = migration.KINDS.filter(([k]) => byKind[k] > 0).map(([k, name]) =>
        ui.frame({ key: `brought-${k}`, grow: 1, minW: 120, pad: 16, gap: 2, direction: "col", radius: 10, fill: "surface-1", border: "border-weak", borderWidth: 1 }, [
            ui.text(String(byKind[k]), { size: 20, weight: "medium", lineHeight: 28, color: "text-strong", tabular: true }),
            ui.text(name, parts.LINE_STYLE),
        ]),
    );
    const rows = state.tools.filter((tool) => byTool[tool.id] > 0).map((tool) =>
        parts.listRow({
            key: `copied-${tool.id}`,
            leading: parts.markTile(tool.mark, tool.name.slice(0, 1)),
            title: tool.name,
            description: migration.toolLine(tool, state.off),
            right: [
                ui.text(migration.plural(byTool[tool.id], "item"), COUNT_STYLE),
                ui.badge({ text: "Copied", variant: "success" }),
            ],
        }),
    );
    return [
        tiles.length ? ui.row({ w: "full", gap: 8, wrap: true }, tiles) : null,
        rows.length ? parts.section("Copied from", [parts.listCard("copied-tools-list", rows)]) : null,
        ...(extra || []),
    ];
}

module.exports = { found, copying, copied };
