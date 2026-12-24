// The camp team: team members that do jobs on a schedule without being asked.
//
// A team member is an OpenCode agent (`camp-team-<id>` in the global config), a folder of its own, one
// session it reports in, and one server automation per job that prompts that session on a cron.
// This file holds the presets, the shape of the saved team and what gets written to the server.

const config = require("./config");

const AGENT_PREFIX = "camp-team-";
const DEFAULT_TEAM = Object.freeze({ stage: "new", members: [] });

// Every schedule the set-up offers is a plain cron, which the server's automations run as written.
const SCHEDULES = Object.freeze({
    "d-0600": { label: "Every day at 6:00 am", cron: "0 6 * * *" },
    "wd-0600": { label: "Weekdays at 6:00 am", cron: "0 6 * * 1-5" },
    "d-0730": { label: "Every day at 7:30 am", cron: "30 7 * * *" },
    "wd-0730": { label: "Weekdays at 7:30 am", cron: "30 7 * * 1-5" },
    "d-0800": { label: "Every day at 8:00 am", cron: "0 8 * * *" },
    "wd-0800": { label: "Weekdays at 8:00 am", cron: "0 8 * * 1-5" },
    "d-0900": { label: "Every day at 9:00 am", cron: "0 9 * * *" },
    "wd-0900": { label: "Weekdays at 9:00 am", cron: "0 9 * * 1-5" },
    "d-1800": { label: "Every day at 6:00 pm", cron: "0 18 * * *" },
    "d-2000": { label: "Every day at 8:00 pm", cron: "0 20 * * *" },
    "twice": { label: "Every day at 9:00 am and 3:00 pm", cron: "0 9,15 * * *" },
    "hourly": { label: "Every hour", cron: "0 * * * *" },
    "mon-0600": { label: "Mondays at 6:00 am", cron: "0 6 * * 1" },
    "mon-0800": { label: "Mondays at 8:00 am", cron: "0 8 * * 1" },
    "mon-0900": { label: "Mondays at 9:00 am", cron: "0 9 * * 1" },
    "fri-0900": { label: "Fridays at 9:00 am", cron: "0 9 * * 5" },
    "fri-1600": { label: "Fridays at 4:00 pm", cron: "0 16 * * 5" },
    "sun-1800": { label: "Sundays at 6:00 pm", cron: "0 18 * * 0" },
    "first-0900": { label: "The 1st of each month at 9:00 am", cron: "0 9 1 * *" },
});

const ANY_SCHEDULE = Object.freeze(["d-0900", "wd-0900", "d-1800", "twice", "hourly", "mon-0900", "fri-1600", "first-0900"]);

const RULES = [
    "You run scheduled jobs in this session and report here, in this folder.",
    "Use the tools you have. If a job needs a tool you do not have, such as email or calendar access, say which one is missing in one line and stop.",
    "Write drafts for the user to read. Never send, post, pay, delete or change anything outside this folder unless the user tells you to in this session.",
    "Keep each report short, with what needs the user first.",
].join(" ");

function job(id, title, line, on, choices, prompt) {
    return { id, title, line, on, choices, schedule: choices[0], prompt };
}

const PRESETS = Object.freeze([
    {
        id: "scout",
        name: "Scout",
        face: "fox",
        role: "Assistant",
        line: "Reads your inbox and calendar and tells you what needs you",
        says: "Your brief will be ready at 7:30",
        does: "You are the user’s assistant. You read their inbox and calendar and tell them what needs them.",
        jobs: [
            job("brief", "Morning brief", "What needs you today, from your inbox and calendar", true, ["wd-0730", "d-0730", "wd-0900"],
                "Morning brief. From my inbox and calendar, list what needs me today: meetings with their times, messages waiting on a reply, and deadlines. Put the most urgent first and keep it to one screen."),
            job("replies", "Reply drafts", "Answers written for you to read and send", true, ["twice", "hourly", "wd-0900"],
                "Reply drafts. Find the emails that are waiting on an answer from me. Write a short draft reply to each for me to read. Do not send anything."),
            job("meetings", "Meeting notes", "Who you’re meeting and what was said last time", false, ["wd-0800", "d-1800", "d-0730"],
                "Meeting notes. For each meeting on my calendar in the next day, say who I am meeting and what was said or agreed last time, from my email and notes."),
        ],
    },
    {
        id: "miles",
        name: "Miles",
        face: "hare",
        role: "Trainer",
        line: "Plans your training and changes it when you check in",
        says: "Lay out your shoes, I’ll plan the miles",
        does: "You are the user’s trainer. You plan their training in training-plan.md in this folder and change it when they check in.",
        jobs: [
            job("today", "Today’s session", "The day’s run or workout, changed to fit how the last one went", true, ["d-0600", "wd-0600", "d-2000"],
                "Today’s session. Give me today’s run or workout from training-plan.md in this folder, changed to fit how my last check-in went. If there is no plan yet, ask me for my goal race, its date and my weekly distance now."),
            job("week", "Week plan", "Next week’s training, planned around your calendar", true, ["sun-1800", "mon-0600"],
                "Week plan. Plan next week’s training around my calendar and write it to training-plan.md in this folder."),
            job("race", "Race countdown", "How many weeks are left and what to change", false, ["mon-0600", "first-0900"],
                "Race countdown. Say how many weeks are left until my goal race and what to change in training-plan.md."),
        ],
    },
    {
        id: "penny",
        name: "Penny",
        face: "beaver",
        role: "Books",
        line: "Files receipts and chases late invoices",
        says: "Send me the receipts, I’ll keep the books tidy",
        does: "You keep the user’s books. You file receipts from the receipts folder here into receipts.csv and draft reminders for late invoices.",
        jobs: [
            job("receipts", "File receipts", "Names each receipt and gives it a category", true, ["d-1800", "fri-0900", "hourly"],
                "File receipts. Look in the receipts folder here, and in my inbox if you can read it, for new receipts. Give each a clear name with the date, the seller and the amount, and add a line with a category to receipts.csv."),
            job("invoices", "Late invoices", "A polite nudge drafted for each overdue invoice", true, ["fri-0900", "mon-0900", "d-0900"],
                "Late invoices. List the invoices that are overdue and write a polite reminder for each, for me to read and send."),
            job("month", "Month summary", "Money in and money out for the month", false, ["first-0900", "fri-1600"],
                "Month summary. Add up money in and money out for last month from receipts.csv and my invoices, by category."),
        ],
    },
    {
        id: "hoot",
        name: "Hoot",
        face: "owl",
        role: "Research",
        line: "Reads what’s new on your topics and sends a digest",
        says: "I read it all so you can skip most of it",
        does: "You do the user’s research. You follow the topics in topics.md in this folder and write digests with links.",
        jobs: [
            job("digest", "Weekly digest", "What’s new on the topics you follow", true, ["mon-0800", "fri-1600", "d-0800"],
                "Weekly digest. Read what is new on the topics in topics.md in this folder and write a digest with links. If topics.md is missing, ask me what to follow."),
            job("watch", "Watch a page", "Tells you when a web page changes", false, ["d-0900", "hourly"],
                "Watch a page. Check the pages listed in watch.md in this folder and tell me what changed since the last check."),
            job("reading", "Reading list", "Short summaries of the links you save", false, ["fri-1600", "d-1800"],
                "Reading list. Write a short summary of each new link in reading-list.md in this folder."),
        ],
    },
]);

const OWN_FACES = Object.freeze([
    { face: "deer", label: "Deer" },
    { face: "bird", label: "Chickadee" },
]);

const OWN_EXAMPLES = Object.freeze(["Write a weekly update", "Watch competitor prices", "Remember birthdays"]);

// Open-source MCP servers that run with `npx` and need no account. Each was started against the
// server this app ships with before it was listed here.
const TOOL_CATALOG = Object.freeze([
    { id: "playwright", name: "Playwright", line: "Opens web pages, clicks and reads them", command: ["npx", "-y", "@playwright/mcp@latest"] },
    { id: "chrome-devtools", name: "Chrome DevTools", line: "Drives Chrome and reads its console and network", command: ["npx", "-y", "chrome-devtools-mcp@latest"] },
    { id: "filesystem", name: "Filesystem", line: "Reads and writes files in the camp team folder", command: ["npx", "-y", "@modelcontextprotocol/server-filesystem"], folder: true },
    { id: "memory", name: "Memory", line: "Keeps notes between jobs", command: ["npx", "-y", "@modelcontextprotocol/server-memory"] },
    { id: "context7", name: "Context7", line: "Looks up current docs for code libraries", command: ["npx", "-y", "@upstash/context7-mcp"] },
    { id: "sequential-thinking", name: "Sequential Thinking", line: "Works through a problem one step at a time", command: ["npx", "-y", "@modelcontextprotocol/server-sequential-thinking"] },
]);

function clone(value) {
    return JSON.parse(JSON.stringify(value));
}

function presetById(id) {
    return PRESETS.find((p) => p.id === id) || null;
}

function memberFromPreset(preset) {
    return {
        id: preset.id,
        preset: preset.id,
        name: preset.name,
        face: preset.face,
        role: preset.role,
        line: preset.line,
        does: preset.does,
        dir: "",
        sessionId: "",
        jobs: clone(preset.jobs).map((j) => Object.assign(j, { automationId: "" })),
    };
}

// A short title for a job someone described: the whole sentence when it is short, else its first words.
function titleFrom(text) {
    const said = String(text || "").trim().replace(/\s+/g, " ").replace(/[.!?]+$/, "");
    if (said.length <= 44) return said;
    const cut = said.slice(0, 41);
    const at = cut.lastIndexOf(" ");
    return `${(at > 20 ? cut.slice(0, at) : cut).replace(/[,;:]+$/, "")}…`;
}

function customJob(id, text, schedule) {
    const said = String(text || "").trim();
    return {
        id,
        title: titleFrom(said) || "Job",
        line: said,
        on: true,
        choices: ANY_SCHEDULE.slice(),
        schedule: SCHEDULES[schedule] ? schedule : ANY_SCHEDULE[0],
        prompt: said,
        automationId: "",
    };
}

function nextId(prefix, taken) {
    let n = 1;
    while (taken.indexOf(`${prefix}${n}`) >= 0) n += 1;
    return `${prefix}${n}`;
}

function customMember(team, spec) {
    const id = nextId("own-", (team.members || []).map((m) => m.id));
    const said = String(spec.does || "").trim();
    return {
        id,
        preset: "",
        name: String(spec.name || "").trim() || "Juniper",
        face: spec.face || OWN_FACES[0].face,
        role: "Your own",
        line: said,
        does: said,
        dir: "",
        sessionId: "",
        jobs: [customJob("job-1", said, spec.schedule)],
    };
}

function normalize(raw) {
    const team = Object.assign({}, DEFAULT_TEAM, raw || {});
    team.members = Array.isArray(team.members) ? team.members.filter((m) => m && m.id) : [];
    return team;
}

function scheduleLabel(id) {
    return SCHEDULES[id] ? SCHEDULES[id].label : "";
}

function scheduleOptions(theJob) {
    const ids = (theJob.choices && theJob.choices.length ? theJob.choices : ANY_SCHEDULE).filter((id) => SCHEDULES[id]);
    if (SCHEDULES[theJob.schedule] && ids.indexOf(theJob.schedule) < 0) ids.push(theJob.schedule);
    return ids.map((id) => ({ value: id, label: SCHEDULES[id].label }));
}

function agentId(member) {
    return `${AGENT_PREFIX}${member.id}`;
}

function systemPrompt(member) {
    return `You are ${member.name}, a team member in S’more Camp. ${member.does} ${RULES}`;
}

function activeJobs(member) {
    return (member.jobs || []).filter((j) => j.on);
}

// The next few runs across the team, soonest first, for the last step: [{ member, job, at }].
function firstUp(team, now, count) {
    const rows = [];
    for (const member of team.members) {
        for (const theJob of activeJobs(member)) {
            const at = nextRun(SCHEDULES[theJob.schedule] && SCHEDULES[theJob.schedule].cron, now);
            if (at) rows.push({ member, job: theJob, at });
        }
    }
    rows.sort((a, b) => a.at - b.at);
    return rows.slice(0, count);
}

function cronField(field, min, max) {
    if (field === "*") return null;
    const out = [];
    for (const part of field.split(",")) {
        const range = part.split("-").map((n) => parseInt(n, 10));
        const stop = range.length > 1 ? range[1] : range[0];
        for (let n = range[0]; n <= stop; n += 1) if (n >= min && n <= max) out.push(n);
    }
    return out;
}

// The next local time a five-field cron of the kinds in SCHEDULES matches, or null.
function nextRun(cron, now) {
    if (!cron) return null;
    const f = cron.split(" ");
    if (f.length !== 5) return null;
    const mins = cronField(f[0], 0, 59);
    const hours = cronField(f[1], 0, 23);
    const days = cronField(f[2], 1, 31);
    const weekdays = cronField(f[4], 0, 6);
    const at = new Date(now);
    at.setSeconds(0, 0);
    at.setMinutes(at.getMinutes() + 1);
    for (let i = 0; i < 60 * 24 * 62; i += 1) {
        if (
            (!mins || mins.indexOf(at.getMinutes()) >= 0)
            && (!hours || hours.indexOf(at.getHours()) >= 0)
            && (!days || days.indexOf(at.getDate()) >= 0)
            && (!weekdays || weekdays.indexOf(at.getDay()) >= 0)
        ) {
            return at.getTime();
        }
        at.setMinutes(at.getMinutes() + 1);
    }
    return null;
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function whenLabel(at, now) {
    const d = new Date(at);
    const today = new Date(now);
    const hour = d.getHours() % 12 || 12;
    const mins = d.getMinutes() < 10 ? `0${d.getMinutes()}` : `${d.getMinutes()}`;
    const time = `${hour}:${mins} ${d.getHours() < 12 ? "am" : "pm"}`;
    const dayStart = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const gap = Math.round((dayStart(d) - dayStart(today)) / 86400000);
    if (gap === 0) return `Today at ${time}`;
    if (gap === 1) return `Tomorrow at ${time}`;
    if (gap < 7) return `${DAY_NAMES[d.getDay()]} at ${time}`;
    return `${MONTH_NAMES[d.getMonth()]} ${d.getDate()} at ${time}`;
}

const PY_SYNC_AGENTS = `
agents = data.setdefault("agents", {})
keep = set()
for m in payload["members"]:
    key = payload["prefix"] + m["id"]
    keep.add(key)
    agents.setdefault(key, {}).update({"mode": "primary", "description": m["description"], "system": m["system"]})
for key in [k for k in agents if k.startswith(payload["prefix"]) and k not in keep]:
    del agents[key]
`;

const PY_FOLDERS = `
import json, os, re, sys

req = json.loads(sys.stdin.read())
home = os.environ.get("SMORE_OPENWORK_MIGRATION_HOME") or os.environ.get("RUNE_DIRS_ROOT") or os.path.expanduser("~")
root = os.path.join(home, "Documents", "Camp", "Team")
dirs = {}
used = set(m["dir"] for m in req["members"] if m.get("dir"))
for m in req["members"]:
    folder = m.get("dir")
    if not folder:
        base = os.path.join(root, re.sub(r"[^A-Za-z0-9 _-]", "", m["name"]).strip() or m["id"])
        folder, n = base, 2
        while folder in used:
            folder = base + " " + str(n)
            n += 1
    used.add(folder)
    os.makedirs(folder, exist_ok=True)
    dirs[m["id"]] = folder
os.makedirs(root, exist_ok=True)
print(json.dumps({"ok": True, "root": root, "dirs": dirs}))
`;

// A server the user already has is never replaced: the same one is switched on, and a different one
// under the same name is added beside it. Servers written in OpenCode's older shape sit directly
// under "mcp" and take "enabled" where the newer ones take "disabled".
const PY_SYNC_TOOL = `
config = payload.get("config")
mcp = data.get("mcp")
if mcp is None:
    mcp = {}
    if config: data["mcp"] = mcp
if not isinstance(mcp, dict): raise ValueError("Unexpected mcp settings")
native = mcp.get("servers")
if not isinstance(native, dict) or "type" in native: native = None
name = payload["name"]

def find(key):
    if native is not None and isinstance(native.get(key), dict): return native[key], False
    if key not in ("servers", "timeout") and isinstance(mcp.get(key), dict): return mcp[key], True
    return None, False

def same(entry):
    return entry.get("url") == config.get("url") and entry.get("command") == config.get("command")

entry, old = find(name)
if config and entry is not None and not same(entry):
    n = 2
    while find(name + "-" + str(n))[0] is not None and not same(find(name + "-" + str(n))[0]): n += 1
    name = name + "-" + str(n)
    entry, old = find(name)
if entry is not None:
    if old: entry["enabled"] = bool(payload["on"])
    elif payload["on"]: entry.pop("disabled", None)
    else: entry["disabled"] = True
elif config:
    if native is None:
        if "servers" in mcp: raise ValueError("Unexpected mcp.servers")
        native = mcp.setdefault("servers", {})
    native[name] = config
`;

async function foldersAsync(Process, members) {
    const failure = { ok: false, error: "Couldn’t make the camp team folder in Documents" };
    if (!Process || typeof Process.RunAsync !== "function") return failure;
    try {
        const out = await Process.RunAsync({
            program: "openwork-python",
            args: ["-I", "-c", PY_FOLDERS],
            stdin: JSON.stringify({ members: members.map((m) => ({ id: m.id, name: m.name, dir: m.dir || "" })) }),
            timeout: 30,
        });
        if (!out || !out.stdout) return failure;
        const result = JSON.parse(out.stdout.trim());
        return result.ok === true ? result : failure;
    } catch (_err) {
        return failure;
    }
}

function good(res) {
    return Boolean(res && res.ok);
}

const AUTOMATIONS = "/api/experimental/automation";

// Makes the saved team true on the server: agents, folders, one session a member, one automation a job.
// Returns { ok, team, error } with the ids it was given filled into `team`.
async function applyAsync(env, input) {
    const team = clone(normalize(input));
    const Server = env.Server;
    if (!Server || typeof Server.RequestAsync !== "function" || !Server.IsLive()) {
        return { ok: false, team, error: "The app’s server isn’t running yet, so try again in a moment" };
    }

    const folders = await foldersAsync(env.Process, team.members);
    if (!folders.ok) return { ok: false, team, error: folders.error };
    for (const member of team.members) member.dir = folders.dirs[member.id] || member.dir;

    const saved = await config.write(env.Process, PY_SYNC_AGENTS, {
        prefix: AGENT_PREFIX,
        members: team.members.map((m) => ({ id: m.id, description: `${m.name}, ${m.role}: ${m.line}`.slice(0, 240), system: systemPrompt(m) })),
    });
    if (!saved.ok) return { ok: false, team, error: saved.error };

    // Each member has a folder of its own, which the server opens cold, so they are set up side by side.
    const errors = await Promise.all(team.members.map((member) => syncMemberAsync(Server, member, env.model, env.cannotRun)));

    // Whatever the previous team had that this one doesn't: stop its jobs and put its session away.
    // This runs even when a member couldn't be set up, so a job that was dropped never keeps running.
    for (const old of normalize(env.previous).members) {
        const now = team.members.find((m) => m.id === old.id);
        for (const oldJob of old.jobs || []) {
            const kept = now && now.jobs.find((j) => j.automationId && j.automationId === oldJob.automationId);
            if (oldJob.automationId && !kept) await Server.RequestAsync("DELETE", `${AUTOMATIONS}/${Server.EncodeUri(oldJob.automationId)}`);
        }
        if (old.sessionId && (!now || now.sessionId !== old.sessionId)) {
            await Server.RequestAsync("PATCH", `/api/session/${Server.EncodeUri(old.sessionId)}`, { archived: true });
        }
    }
    Server.Invalidate("/api/agent");
    Server.Invalidate(AUTOMATIONS);
    const failed = errors.find(Boolean);
    if (failed) return { ok: false, team, error: failed };
    return { ok: true, team, root: folders.root };
}

// One member's session and jobs. Returns what went wrong in words, or "".
async function syncMemberAsync(Server, member, model, cannotRun) {
    if (member.sessionId) {
        const have = await Server.RequestAsync("GET", `/api/session/${Server.EncodeUri(member.sessionId)}`);
        if (have && have.status === 404) member.sessionId = "";
        else if (!good(have)) return `Couldn’t reach ${member.name}’s session, so try again in a moment`;
        else {
            const path = `/api/session/${Server.EncodeUri(member.sessionId)}`;
            await Server.RequestAsync("PATCH", path, { title: member.name, archived: false });
            const current = have.json && have.json.data ? have.json.data.model : null;
            if (model && (!current || cannotRun(current.providerID, current.id))) await Server.RequestAsync("POST", `${path}/model`, { model });
        }
    }
    if (!member.sessionId) {
        const made = await createSessionAsync(Server, member, model);
        if (!made) return `Couldn’t start ${member.name}’s session, so try again in a moment`;
        member.sessionId = made;
        for (const theJob of member.jobs) theJob.automationId = "";
    }
    for (const theJob of member.jobs) {
        const error = await syncJobAsync(Server, member, theJob);
        if (error) return error;
    }
    return "";
}

// Moves one session off a model that is known not to run.
async function repairModelAsync(Server, sessionId, model, cannotRun) {
    const path = `/api/session/${Server.EncodeUri(sessionId)}`;
    const have = await Server.RequestAsync("GET", path);
    const current = good(have) && have.json && have.json.data ? have.json.data.model : null;
    if (current && cannotRun(current.providerID, current.id)) await Server.RequestAsync("POST", `${path}/model`, { model });
}

// The agent was written to the config file a moment ago and a new folder loads it late. The session only
// keeps the agent's name, so a short wait is enough: the agent is there long before a job first runs.
async function createSessionAsync(Server, member, model) {
    for (let i = 0; i < 6; i += 1) {
        const agent = await Server.RequestAsync("GET", `/api/agent/${Server.EncodeUri(agentId(member))}`, null, { directory: member.dir, timeout: 5 });
        if (good(agent)) break;
        await task.wait(0.3);
    }
    const made = await Server.RequestAsync("POST", "/api/session", {
        title: member.name,
        agent: agentId(member),
        location: { directory: member.dir },
        metadata: { campTeam: member.id },
    });
    const id = good(made) && made.json && made.json.data ? made.json.data.id : "";
    // A session with no model of its own runs on the server's first model, which may be one that isn't
    // connected. The member takes the model the user's own sessions run on.
    if (id && model) await Server.RequestAsync("POST", `/api/session/${Server.EncodeUri(id)}/model`, { model });
    return id;
}

async function syncJobAsync(Server, member, theJob) {
    const schedule = SCHEDULES[theJob.schedule];
    if (!schedule) return `${member.name}’s job ${theJob.title} has no time set`;
    const body = {
        name: `${member.name}: ${theJob.title}`,
        trigger: { type: "cron", cron: schedule.cron },
        action: { type: "prompt", prompt: theJob.prompt, to: { session: member.sessionId } },
    };
    const failed = `Couldn’t save ${member.name}’s job ${theJob.title}`;
    if (theJob.automationId) {
        const path = `${AUTOMATIONS}/${Server.EncodeUri(theJob.automationId)}`;
        const patched = await Server.RequestAsync("PATCH", path, body);
        if (patched && patched.status === 404) theJob.automationId = "";
        else if (!good(patched)) return failed;
        else {
            const state = await Server.RequestAsync("POST", `${path}/${theJob.on ? "resume" : "pause"}`);
            return good(state) ? "" : failed;
        }
    }
    if (!theJob.on) return "";
    const made = await Server.RequestAsync("POST", AUTOMATIONS, Object.assign({ sessionID: member.sessionId }, body));
    if (!good(made) || !made.json || !made.json.data) return failed;
    theJob.automationId = made.json.data.id;
    return "";
}

async function runJobNowAsync(Server, theJob) {
    if (!theJob.automationId) return false;
    return good(await Server.RequestAsync("POST", `${AUTOMATIONS}/${Server.EncodeUri(theJob.automationId)}/run`));
}

// The MCP servers the app's server knows, with whether each is connected: [{ name, title, status, error }].
async function listToolsAsync(Server, directory) {
    if (!Server || typeof Server.RequestAsync !== "function" || !Server.IsLive()) return null;
    const res = await Server.RequestAsync("GET", "/api/mcp", null, directory ? { directory } : undefined);
    if (!good(res) || !res.json || !Array.isArray(res.json.data)) return null;
    return res.json.data.map((s) => ({
        name: s.name,
        title: s.title || "",
        status: (s.status && s.status.status) || "",
        error: (s.status && s.status.error) || "",
    }));
}

// A pasted address or command for an MCP server that isn't on the list: { name, config } or null.
function parseToolLink(text) {
    const said = String(text || "").trim();
    if (/^https:\/\/\S+$/i.test(said)) {
        const host = said.replace(/^https:\/\//i, "").split(/[/?#]/)[0].split(":")[0].toLowerCase();
        // The name is the part of the address that says whose it is: mcp.linear.app is linear, and
        // mcp.example.co.uk is example.
        const labels = host.split(".").filter(Boolean);
        if (labels.length > 1) labels.pop();
        if (labels.length > 1 && /^(co|com|org|net|gov|ac|edu)$/.test(labels[labels.length - 1])) labels.pop();
        const owner = labels.filter((l) => l !== "www" && l !== "mcp" && l !== "api").pop() || labels.pop() || "";
        const name = owner.replace(/[^a-z0-9-]/g, "");
        return name ? { name, config: { type: "remote", url: said } } : null;
    }
    const words = said.split(/\s+/).filter(Boolean);
    if (words.length > 1 && /^(npx|uvx|bunx|node|docker)$/.test(words[0])) {
        // For docker the server is the image, which comes after "run" and its options.
        const rest = words.slice(1).filter((w) => !w.startsWith("-"));
        const images = rest.filter((w) => w !== "run" && !/^[/.~]/.test(w) && !/^[A-Z0-9_]+(=.*)?$/.test(w));
        const pkg = words[0] === "docker" ? images.find((w) => w.indexOf("/") >= 0) || images[0] || "" : rest[0] || "";
        const base = (pkg.replace(/@[^/@]*$/, "").split("/").pop() || "").replace(/:[^:]*$/, "");
        const name = base.toLowerCase().replace(/^(mcp-server-|server-)/, "").replace(/(-mcp-server|-mcp)$/, "").replace(/[^a-z0-9-]/g, "");
        return name ? { name, config: { type: "local", command: words } } : null;
    }
    return null;
}

function catalogConfig(entry, teamRoot) {
    return { type: "local", command: entry.folder && teamRoot ? entry.command.concat([teamRoot]) : entry.command.slice() };
}

// Turns an MCP server on or off in the global config, adding it first when `spec.config` is given.
async function setToolAsync(env, spec) {
    const saved = await config.write(env.Process, PY_SYNC_TOOL, spec);
    if (saved.ok && env.Server) env.Server.Invalidate("/api/mcp");
    // A switch always changes the file. When nothing changed, the server is set somewhere else, such as a project's own settings.
    if (saved.ok && !saved.changed && !spec.config) return { ok: false, error: "That server isn’t in the global OpenCode settings, so change it where it was added" };
    return saved;
}

module.exports = {
    AGENT_PREFIX,
    DEFAULT_TEAM,
    PRESETS,
    OWN_FACES,
    OWN_EXAMPLES,
    ANY_SCHEDULE,
    TOOL_CATALOG,
    normalize,
    clone,
    presetById,
    memberFromPreset,
    customMember,
    customJob,
    nextId,
    scheduleLabel,
    scheduleOptions,
    activeJobs,
    firstUp,
    nextRun,
    whenLabel,
    agentId,
    systemPrompt,
    applyAsync,
    foldersAsync,
    runJobNowAsync,
    repairModelAsync,
    listToolsAsync,
    parseToolLink,
    catalogConfig,
    setToolAsync,
};
