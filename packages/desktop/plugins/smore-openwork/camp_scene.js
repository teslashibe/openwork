// The winter camp scene (`Desktop.dc.html` `.oc-art`, 1440 x 760), moving as it does on the web app.
//
//   const campScene = require("./camp_scene").create(ctx);
//   campScene.state(view).status                      -> put it in a view.Memo version
//   campScene(view, { placement: "welcome" })         -> the node, pinned across the bottom of its parent
//   campScene(view, { placement: "signup" })          -> lower, its base cut off (`SignIn.dc.html` `.si-art`)
//
// The parent must be the page's full-size box (`w: "full"`, `h: "full"`, `clip: true`); the scene's ground is
// transparent, so the page colour shows through.
//
// One `ui.shader` draws it on the GPU from the host's clock, so no script runs per frame. Its child is the
// scene at rest (camp_art.js REST), which is also what shows while the shader compiles, when it fails and
// where shaders are not available. The shader moves the pieces of ATLAS with the timings of the site's
// motion rules (`SignIn.dc.html`: fg-breathe, fg-tongue, fg-smoke, fg-rise, fg-graze, fg-twitch, fg-hop,
// snow-fall, fg-draw). Every piece keeps its own period, so nothing loops with a seam.
// Under reduced motion the clock is off and the same shader draws every piece where the board draws it.

const ui = require("@opencode/ui");
const art = require("./camp_art");

const ASPECT = 1440 / 760;
// Sign-up: the scene's bottom edge sits at SIGNUP_TOP + SIGNUP_RISE x the page width from the top of the
// page, or at the bottom of the page when the page is taller. From `.si-art`: the panel ends 604 down the
// board, the scene is pulled up by 22% of the page width less its 40 of padding, and is 760/1440 of it tall.
const SIGNUP_TOP = 612.8;
const SIGNUP_RISE = 760 / 1440 - 0.22;

// Base64 to bytes (the plugin runtime has no atob).
const B64 = new Uint8Array(128);
for (let i = 0; i < 64; i++) {
    B64["ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".charCodeAt(i)] = i;
}
function bytesOf(b64) {
    let len = b64.length;
    while (len > 0 && b64.charCodeAt(len - 1) === 61) {
        len -= 1;
    }
    const out = new Uint8Array((len * 3) >> 2);
    let j = 0;
    let acc = 0;
    let bits = 0;
    for (let i = 0; i < len; i++) {
        acc = ((acc << 6) | B64[b64.charCodeAt(i)]) & 0xffffff;
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            out[j++] = (acc >> bits) & 255;
        }
    }
    return out;
}

function num(n) {
    const s = String(Math.round(n * 1000) / 1000);
    return s.includes(".") ? s : s + ".0";
}

function vec(list) {
    return `vec${list.length}<f32>(${list.map(num).join(", ")})`;
}

// The fragment shader, with the scene's measurements written in.
function shaderSource(m) {
    const rect = (name) => vec(m.pieces[name].slice(0, 4));
    const at = (name) => vec(m.pieces[name].slice(4, 6));
    const piece = (name, q) => `piece(${q}, ${rect(name)}, ${at(name)})`;
    const cover = (name) => `cover(p, ${rect(name)}, ${at(name)})`;
    const pivot = (name) => vec(m.pivots[name]);

    // Each flake only ever crosses a narrow column, so a pixel tests the few flakes of its own column.
    const COLUMN = 48;
    const columns = [];
    for (const s of m.snow) {
        const lo = Math.floor((s[0] - 22 - s[2] - 2) / COLUMN);
        const hi = Math.floor((s[0] + 14 + s[2] + 2) / COLUMN);
        for (let i = lo; i <= hi; i++) {
            (columns[i] = columns[i] || []).push(`c = flake(c, p, ${s.map(num).join(", ")});`);
        }
    }
    const snow = columns
        .map((calls, i) => (calls ? `        case ${i} { ${calls.join(" ")} }` : ""))
        .filter(Boolean)
        .join("\n");

    const embers = m.embers.map((e) => `        c = ember(c, p, ${e.map(num).join(", ")});`).join("\n");
    const ex = m.embers.flatMap((e) => [e[0] - e[2], e[0] + e[2], e[0] + e[4] - e[2], e[0] + e[4] + e[2]]);
    const ey = m.embers.flatMap((e) => [e[1] - 120 - e[3], e[1] + 34 + e[3]]);
    const emberZone = [Math.min(...ex) - 2, Math.min(...ey) - 2, Math.max(...ex) - Math.min(...ex) + 4, Math.max(...ey) - Math.min(...ey) + 4];

    const smoke = ["sm1", "sm2", "sm3"]
        .map((name, i) => `        c = smoke(c, p, ${num(-3 * i)}, ${rect(name)}, ${at(name)});`)
        .join("\n");

    return `
const SCENE = ${vec(m.scene)};
const ATLAS = ${vec(m.atlas)};

var<private> g_t: f32;
var<private> g_px: f32;
var<private> g_dark: bool;
var<private> g_still: bool;

fn sat(x: f32) -> f32 { return clamp(x, 0.0, 1.0); }
fn over(d: vec4<f32>, s: vec4<f32>) -> vec4<f32> { return s + d * (1.0 - s.a); }
fn seg(f: f32, a: f32, b: f32) -> f32 { return sat((f - a) / (b - a)); }
fn inside(p: vec2<f32>, r: vec4<f32>) -> bool {
    return p.x >= r.x && p.y >= r.y && p.x <= r.x + r.z && p.y <= r.y + r.w;
}

// CSS cubic-bezier(x1, y1, x2, y2) at x.
fn bez(x: f32, x1: f32, y1: f32, x2: f32, y2: f32) -> f32 {
    let cx = 3.0 * x1;
    let bx = 3.0 * (x2 - x1) - cx;
    let ax = 1.0 - cx - bx;
    let cy = 3.0 * y1;
    let by = 3.0 * (y2 - y1) - cy;
    let ay = 1.0 - cy - by;
    var u = x;
    for (var i = 0; i < 6; i = i + 1) {
        let d = (3.0 * ax * u + 2.0 * bx) * u + cx;
        if (abs(d) < 0.00001) { break; }
        u = clamp(u - (((ax * u + bx) * u + cx) * u - x) / d, 0.0, 1.0);
    }
    return ((ay * u + by) * u + cy) * u;
}
fn ease_in_out(x: f32) -> f32 { return bez(x, 0.42, 0.0, 0.58, 1.0); }
// The site's --ease.
fn ease(x: f32) -> f32 { return bez(x, 0.2, 0.0, 0.38, 0.9); }

// How far through its loop an animation with a start delay is (it holds its first frame until then).
fn cycle(delay: f32, dur: f32) -> f32 {
    let u = (g_t - delay) / dur;
    if (u < 0.0) { return 0.0; }
    return fract(u);
}
// The same for an "alternate" animation: there and back.
fn swing(dur: f32) -> f32 {
    let u = g_t / dur;
    let k = floor(u);
    let f = u - k;
    if (k - 2.0 * floor(k * 0.5) > 0.5) { return 1.0 - f; }
    return f;
}

// CSS rotate(deg) of a vector (y points down).
fn turn(d: vec2<f32>, deg: f32) -> vec2<f32> {
    let a = radians(deg);
    let c = cos(a);
    let s = sin(a);
    return vec2<f32>(c * d.x - s * d.y, s * d.x + c * d.y);
}

// One piece of the atlas: r is where it sits in the scene, a its corner in the atlas (2 texels per unit).
fn piece(q: vec2<f32>, r: vec4<f32>, a: vec2<f32>) -> vec4<f32> {
    let l = q - r.xy;
    if (l.x < 0.0 || l.y < 0.0 || l.x > r.z || l.y > r.w) { return vec4<f32>(0.0); }
    let c = clamp(l * 2.0, vec2<f32>(0.5), r.zw * 2.0 - vec2<f32>(0.5));
    return rune_tex0((a + c) / ATLAS);
}
// How much of a resting piece covers this pixel, spread by a pixel so no rim of it is left behind.
fn cover(p: vec2<f32>, r: vec4<f32>, a: vec2<f32>) -> f32 {
    let o = max(g_px, 0.5);
    return max(
        piece(p, r, a).a,
        max(
            max(piece(p + vec2<f32>(o, o), r, a).a, piece(p + vec2<f32>(-o, o), r, a).a),
            max(piece(p + vec2<f32>(o, -o), r, a).a, piece(p + vec2<f32>(-o, -o), r, a).a),
        ),
    );
}
// A moving piece m between what is behind it (b, which already holds what is in front) and what is in front (f).
fn between(b: vec4<f32>, m: vec4<f32>, f: vec4<f32>) -> vec4<f32> {
    return b * (1.0 - m.a) + f * m.a + m * (1.0 - f.a);
}

// fg-smoke: 9 s, ease-in-out; drifts up and to the right while it fades in and out.
fn smoke(c: vec4<f32>, p: vec2<f32>, delay: f32, r: vec4<f32>, a: vec2<f32>) -> vec4<f32> {
    var off = vec2<f32>(0.0);
    var op = 1.0;
    if (!g_still) {
        let f = cycle(delay, 9.0);
        off = mix(vec2<f32>(-6.0, 18.0), vec2<f32>(22.0, -26.0), ease_in_out(f));
        if (f < 0.3) {
            op = 0.95 * ease_in_out(f / 0.3);
        } else if (f < 0.75) {
            op = mix(0.95, 0.7, ease_in_out((f - 0.3) / 0.45));
        } else {
            op = 0.7 * (1.0 - ease_in_out((f - 0.75) / 0.25));
        }
    }
    if (g_dark) { op = op * 0.24; }
    return over(c, piece(p - off, r, a) * op);
}

// fg-rise: 4.2 s, linear; an ember climbs 154 units, drifts dx sideways and fades.
fn ember(c: vec4<f32>, p: vec2<f32>, cx: f32, cy: f32, hw: f32, hh: f32, dx: f32, delay: f32, hot: f32) -> vec4<f32> {
    var o = vec2<f32>(cx, cy);
    var op = 1.0;
    if (!g_still) {
        let f = cycle(delay, 4.2);
        o = o + vec2<f32>(dx * f, 34.0 - 154.0 * f);
        if (f < 0.12) {
            op = f / 0.12;
        } else if (f < 0.7) {
            op = mix(1.0, 0.9, (f - 0.12) / 0.58);
        } else {
            op = 0.9 * (1.0 - (f - 0.7) / 0.3);
        }
    }
    let q = abs(p - o) / vec2<f32>(hw, hh);
    let d = (1.0 - q.x - q.y) / length(vec2<f32>(1.0 / hw, 1.0 / hh));
    let k = sat(d / g_px + 0.5) * op;
    if (k <= 0.0) { return c; }
    let col = mix(vec3<f32>(0.949, 0.796, 0.369), vec3<f32>(1.0, 0.416, 0.169), hot);
    return over(c, rune_from_srgb(vec4<f32>(col, k)));
}

// snow-fall: linear; a flake falls the height of the scene while it drifts 36 units left.
fn flake(c: vec4<f32>, p: vec2<f32>, cx: f32, cy: f32, r: f32, dur: f32, delay: f32) -> vec4<f32> {
    var o = vec2<f32>(cx, cy);
    if (!g_still) {
        let f = cycle(delay, dur);
        o = vec2<f32>(cx + 14.0 - 36.0 * f, 810.0 * f - 30.0);
    }
    let d = distance(p, o);
    if (d > r + 0.3 + g_px) { return c; }
    let fill = sat((r - d) / g_px + 0.5);
    if (g_dark) {
        return over(c, rune_from_srgb(vec4<f32>(0.961, 0.957, 0.933, 0.45 * fill)));
    }
    let ring = sat((r + 0.3 - d) / g_px + 0.5) - sat((r - 0.3 - d) / g_px + 0.5);
    let white = over(c, rune_from_srgb(vec4<f32>(1.0, 1.0, 1.0, fill)));
    return over(white, rune_from_srgb(vec4<f32>(0.294, 0.404, 0.325, 0.3 * ring)));
}

@fragment
fn fs_main(in: RuneShaderIn) -> @location(0) vec4<f32> {
    let p = in.uv * SCENE;
    g_t = u_rune.time;
    g_px = SCENE.x / max(u_rune.pixel_size.x, 1.0);
    g_dark = rune_param(0u) > 0.5;
    g_still = rune_param(1u) > 0.5;
    var c = rune_sample(in.uv);

    if (!g_still) {
        // fg-draw: the trail draws itself towards the fire once, 0.5 s after the clock starts.
        if (g_t < 4.2 && inside(p, ${rect("noTrail")})) {
            let reach = mix(${num(m.trail[0])}, ${num(m.trail[1])}, ease(sat((g_t - 0.5) / 3.6)));
            c = mix(c, ${piece("noTrail", "p")}, sat((p.x - reach) / g_px + 0.5));
        }
        // fg-graze: every 17 s the deer lowers its head, nibbles and lifts it again.
        if (inside(p, ${vec(m.zones.deerHead)})) {
            if (${cover("deerHead")} > 0.004) { c = ${piece("back_deerHead", "p")}; }
            let f = cycle(3.0, 17.0);
            let deg = -62.0 * ease(seg(f, 0.34, 0.41)) + 5.0 * ease(seg(f, 0.5, 0.53))
                - 5.0 * ease(seg(f, 0.53, 0.56)) + 62.0 * ease(seg(f, 0.66, 0.74));
            let o = ${pivot("deerHead")};
            c = over(c, ${piece("deerHead", "o + turn(p - o, -deg)")});
        }
    }
    // The smoke rises behind the flame and in front of the deer.
    if (inside(p, ${vec(m.zones.smoke)})) {
${smoke}
    }
    if (!g_still) {
        // fg-breathe (2.8 s) and, inside it, fg-tongue (1.7 s): both there and back, from the flame's foot.
        if (inside(p, ${vec(m.zones.flame)})) {
            if (max(${cover("flameOuter")}, ${cover("flameInner")}) > 0.004) { c = ${piece("back_flame", "p")}; }
            let f = swing(2.8);
            var s = vec2<f32>(1.0);
            var skew = 0.0;
            if (f < 0.5) {
                let u = ease_in_out(f / 0.5);
                s = mix(vec2<f32>(1.0, 1.0), vec2<f32>(0.97, 1.04), u);
                skew = -1.5 * u;
            } else {
                let u = ease_in_out((f - 0.5) / 0.5);
                s = mix(vec2<f32>(0.97, 1.04), vec2<f32>(1.02, 0.97), u);
                skew = mix(-1.5, 1.0, u);
            }
            let foot = ${pivot("flame")};
            var d = (p - foot) / s;
            d.x = d.x - tan(radians(skew)) * d.y;
            let q = foot + d;
            let u2 = ease_in_out(swing(1.7));
            let root = ${pivot("tongue")};
            let q2 = root + (q - root) / mix(vec2<f32>(1.0, 0.9), vec2<f32>(0.94, 1.08), u2);
            let flame = over(${piece("flameOuter", "q")}, ${piece("flameInner", "q2")});
            c = between(c, flame, ${piece("front_flame", "p")});
        }
        // fg-hop: every 11 s the bird hops, then tips forward for a moment.
        if (inside(p, ${vec(m.zones.bird)})) {
            if (${cover("bird")} > 0.004) { c = ${piece("back_bird", "p")}; }
            let f = cycle(5.0, 11.0);
            let lift = -5.0 * ease(seg(f, 0.7, 0.73)) + 5.0 * ease(seg(f, 0.73, 0.76));
            let deg = -8.0 * ease(seg(f, 0.76, 0.8)) + 8.0 * ease(seg(f, 0.88, 0.92));
            let o = ${pivot("bird")};
            c = over(c, ${piece("bird", "o + turn(p - o - vec2<f32>(0.0, lift), -deg)")});
        }
        // fg-twitch: every 7 s the rabbit's ears flick, behind its head.
        if (inside(p, ${vec(m.zones.ears)})) {
            if (${cover("ears")} > 0.004) { c = ${piece("back_ears", "p")}; }
            let f = cycle(2.0, 7.0);
            let deg = -9.0 * ease_in_out(seg(f, 0.8, 0.83)) + 12.0 * ease_in_out(seg(f, 0.83, 0.86))
                - 3.0 * ease_in_out(seg(f, 0.86, 0.9));
            let o = ${pivot("ears")};
            c = between(c, ${piece("ears", "o + turn(p - o, -deg)")}, ${piece("front_ears", "p")});
        }
    }
    if (inside(p, ${vec(emberZone)})) {
${embers}
    }
    // The snow falls in front of everything but the strip of ground along the bottom edge.
    if (p.y < ${num(m.strip)}) {
        switch i32(floor(p.x / ${num(COLUMN)})) {
${snow}
            default { }
        }
    }
    return c;
}
`;
}

/** Binds the scene to a plugin: `create(ctx)` returns `campScene(view, opts)` with `campScene.state(view)`. */
exports.create = function create(ctx) {
    const Images = ctx.GetService("Images");
    let Shaders = null;
    try {
        // A custom shader forces even a software-only Windows window onto DX12 WARP.
        // Keep the same illustration at rest on Windows, including the sign-up page.
        if (ctx.GetService("App").Platform !== "windows") Shaders = ctx.GetService("Shaders");
    } catch (_err) {
        Shaders = null;
    }

    // Image ids start at 0, so "not asked for yet" is null, never a falsy test.
    let restId = null;
    let atlasId = null;
    let shaderId = null;
    let shaderTried = false;

    // The host decodes the image off the UI thread; an image it has let go of reads as failed and is made again.
    function imageStatus(id) {
        const st = id === null ? null : Images.State(id);
        return st ? st.status : "failed";
    }

    function shaderStatus() {
        if (!Shaders) {
            return "none";
        }
        if (!shaderTried) {
            shaderTried = true;
            try {
                shaderId = Shaders.Create(shaderSource(art.META)) || null;
            } catch (_err) {
                shaderId = null;
            }
        }
        return shaderId ? Shaders.Status(shaderId) : "none";
    }

    /** Where the scene's parts stand. Put `status` in the version of a `view.Memo` that holds the scene. */
    function state(view) {
        if (restId === null || imageStatus(restId) === "failed") {
            restId = Images.FromEncoded(bytesOf(art.REST));
            if (restId === undefined) {
                restId = null;
            }
        }
        const shader = shaderStatus();
        let atlas = "none";
        if (shader === "ready" || shader === "pending") {
            if (atlasId === null || imageStatus(atlasId) === "failed") {
                atlasId = Images.FromEncoded(bytesOf(art.ATLAS));
                if (atlasId === undefined) {
                    atlasId = null;
                }
            }
            atlas = imageStatus(atlasId);
        }
        const still = !!(view && view.reducedMotion);
        const dark = !!(view && view.dark);
        return {
            id: "camp-scene",
            rest: restId,
            shader: shader !== "failed" && shader !== "missing" && shader !== "none" && atlas === "loaded" ? shaderId : null,
            status: `${imageStatus(restId)}:${atlas}:${shader}:${still ? "s" : "m"}${dark ? "d" : "l"}`,
        };
    }

    function campScene(view, opts) {
        const placement = (opts && opts.placement) || "welcome";
        const key = (opts && opts.key) || "camp-scene";
        const st = state(view);
        if (st.rest === null) {
            return null;
        }
        const still = !!view.reducedMotion;
        const frame = { pin: { left: 0, right: 0, bottom: 0 }, aspect: ASPECT };
        const rest = ui.image({ key: `${key}-rest`, image: st.rest, w: "full", h: "full", fit: "fill" });
        const scene = st.shader
            ? ui.shader(
                {
                    key: `${key}-art`,
                    ...frame,
                    shader: st.shader,
                    textures: [{ image: atlasId, fit: "stretch" }],
                    uniforms: [view.dark ? 1 : 0, still ? 1 : 0],
                    clock: !still,
                    pending: "unshaded",
                },
                [rest],
            )
            : ui.box({ key: `${key}-still`, ...frame }, [rest]);
        if (placement !== "signup") {
            return scene;
        }
        // A line SIGNUP_TOP + SIGNUP_RISE x width down the page, or the page's bottom edge when that is lower:
        // the scene hangs up from it, and whatever falls below the page is cut off by the parent.
        return ui.col({ key: `${key}-signup`, pin: { left: 0, right: 0, top: 0, bottom: 0 } }, [
            ui.box({ key: `${key}-drop`, w: "full", minH: SIGNUP_TOP, grow: 1 }),
            ui.box({ key: `${key}-line`, w: "full", aspect: 1 / SIGNUP_RISE, shrink: false }, [scene]),
        ]);
    }

    campScene.state = state;
    return campScene;
};
