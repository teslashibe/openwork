// Stock OpenCode UI building blocks used across Welcome, the 4-step Set-up dialog,
// S’more Sign-in, Settings › Squad, and the in-timeline Squad card.

const ui = require("@opencode/ui");

const TITLE_STYLE = Object.freeze({
    size: 13,
    weight: "medium",
    lineHeight: 20,
    color: "text-strong",
});

const LINE_STYLE = Object.freeze({
    size: 13,
    weight: "regular",
    lineHeight: 18,
    color: "text-weak",
    wrap: true,
});

const SECTION_STYLE = Object.freeze({
    size: 13,
    weight: "medium",
    lineHeight: 20,
    color: "text-weak",
});

// 28x28 rounded letter tile matching `.oc-tile.l` in Desktop.dc.html.
function letterTile(initials, muted) {
    return ui.frame(
        {
            w: 28,
            h: 28,
            shrink: false,
            radius: 6,
            center: true,
            fill: muted ? "surface-2" : "#2C3C31",
        },
        [
            ui.text(String(initials || "?"), {
                size: 12,
                weight: "semibold",
                lineHeight: 16,
                color: muted ? "text-strong" : "#F5F4EE",
                noWrap: true,
            }),
        ],
    );
}

// 28x28 S’more flame tile matching `.oc-tile.l.own` in Desktop.dc.html.
function flameTile() {
    return ui.frame(
        {
            w: 28,
            h: 28,
            shrink: false,
            radius: 6,
            center: true,
            fill: "surface-2",
        },
        [
            ui.icon("smore-openwork:flame", {
                size: 16,
                color: "#FF6A2B",
            }),
        ],
    );
}

// The marks this plugin carries in `icons/`, each drawn from the app's own provider and app icons
// (`packages/ui/src/assets/icons`). Without a mark the tile shows the letters it is given.
const MARKS = Object.freeze(["alibaba", "claude", "cursor", "google", "lmstudio", "ollama", "openai", "opencode", "openrouter", "venice"]);

// 28x28 tile with a tool's or an account's own mark, matching `.oc-mark` in Desktop.dc.html.
function markTile(mark, letters) {
    if (!MARKS.includes(mark)) return letterTile(letters, true);
    return ui.frame(
        {
            w: 28,
            h: 28,
            shrink: false,
            radius: 6,
            center: true,
            fill: "surface-2",
        },
        [
            ui.icon(`smore-openwork:${mark}`, {
                size: 16,
                color: "text-strong",
            }),
        ],
    );
}

// 28x28 icon tile matching `.oc-tile.l` with a stock OpenCode icon inside.
function iconTile(iconName, darkFill) {
    return ui.frame(
        {
            w: 28,
            h: 28,
            shrink: false,
            radius: 6,
            center: true,
            fill: darkFill ? "#2C3C31" : "surface-2",
        },
        [
            ui.icon(iconName, {
                size: 16,
                color: darkFill ? "#F5F4EE" : "text-strong",
            }),
        ],
    );
}

// Top-left S’more flame + wordmark from Desktop.dc.html.
function flameWordmark() {
    return ui.row({ gap: 8, align: "center" }, [
        ui.icon("smore-openwork:flame", { size: 20, color: "#FF6A2B" }),
        ui.text("S’more", {
            size: 16,
            weight: "semibold",
            lineHeight: 22,
            tracking: -0.2,
            color: "text-strong",
            noWrap: true,
        }),
    ]);
}

// Left padding for a full-window header that opens with the wordmark. macOS draws its window
// buttons over that corner: three 14 pt buttons on a 23 pt pitch from x = 20
// (`Titlebar::traffic_lights(20, 25)`), so they end 80 pt in. The design's 24 pt padding
// (`Desktop.dc.html` `.oc-splash-top`) starts after them there, and from the edge elsewhere.
function wordmarkInset(platform) {
    return platform === "macos" ? 80 + 24 : 24;
}

function section(title, children) {
    return ui.col({ w: "full", gap: 8 }, [
        title ? ui.text(title, SECTION_STYLE) : null,
        ...(Array.isArray(children) ? children : [children]),
    ]);
}

// A bordered list card matching `.oc-list` with hairline dividers between rows.
function listCard(key, rows, fill) {
    const valid = (rows || []).filter(Boolean);
    const out = [];
    for (let i = 0; i < valid.length; i++) {
        if (i > 0) {
            out.push(
                ui.box({ w: "full", px: 16 }, [
                    ui.divider({ color: "border-weak" }),
                ]),
            );
        }
        out.push(valid[i]);
    }
    return ui.frame(
        {
            key,
            w: "full",
            direction: "col",
            radius: 10,
            fill: fill || "surface-1",
            border: "border-weak",
            borderWidth: 1,
        },
        out,
    );
}

// A row inside `listCard` matching `.oc-row`: optional leading tile, title + subtitle, and trailing control(s).
function listRow(opts) {
    const right = Array.isArray(opts.right) ? opts.right.filter(Boolean) : opts.right ? [opts.right] : [];
    return ui.row(
        {
            key: opts.key,
            w: "full",
            minH: 56,
            px: 16,
            py: 12,
            gap: 12,
            align: "center",
        },
        [
            opts.leading || null,
            ui.col({ grow: 1, shrink: true, minW: 120, gap: 2 }, [
                ui.text(opts.title, TITLE_STYLE),
                opts.description ? ui.text(opts.description, LINE_STYLE) : null,
            ]),
            ...(right.length > 0 ? [ui.row({ gap: 8, align: "center", shrink: false }, right)] : []),
        ],
    );
}

// A selectable radio row inside `listCard` matching `.oc-row > .oc-pick` in `DesktopFolder.dc.html`:
// `[16pt stock radio dot] [28pt icon tile] [title + subtitle] [meta]`.
function radioRow(opts) {
    return ui.row(
        {
            key: opts.key,
            role: "button",
            label: opts.title,
            w: "full",
            minH: 56,
            px: 16,
            py: 12,
            gap: 12,
            align: "center",
            cursor: "pointer",
            hover: "surface-hover",
            onPress: opts.onSelect,
        },
        [
            ui.box({ w: 16, h: 20, shrink: false }, [
                ui.radio({
                    key: `${opts.key}-dot`,
                    label: opts.title,
                    checked: opts.checked,
                    onChange: opts.onSelect,
                }),
            ]),
            opts.leading || null,
            ui.col({ grow: 1, shrink: true, minW: 120, gap: 2 }, [
                ui.text(opts.title, TITLE_STYLE),
                opts.description ? ui.text(opts.description, LINE_STYLE) : null,
            ]),
            // `.oc-row .meta`: a short note at the end of the row, such as a price.
            opts.meta ? ui.text(opts.meta, Object.assign({}, LINE_STYLE, { wrap: false, noWrap: true, tabular: true })) : null,
        ],
    );
}

// Bottom dialog footer matching `.oc-foot` in Desktop.dc.html.
function dialogFooter(leftNodes, rightNodes, borderless) {
    const left = (Array.isArray(leftNodes) ? leftNodes : [leftNodes]).filter(Boolean);
    const right = (Array.isArray(rightNodes) ? rightNodes : [rightNodes]).filter(Boolean);
    return ui.col({ w: "full", shrink: false }, [
        borderless ? null : ui.divider({ color: "border-weak" }),
        ui.row({ w: "full", px: 16, py: 12, gap: 8, align: "center" }, [
            ...left,
            ui.spacer({ grow: 1 }),
            ...right,
        ]),
    ]);
}

module.exports = {
    TITLE_STYLE,
    LINE_STYLE,
    SECTION_STYLE,
    letterTile,
    flameTile,
    markTile,
    iconTile,
    flameWordmark,
    wordmarkInset,
    section,
    listCard,
    listRow,
    radioRow,
    dialogFooter,
};
