// The `smore` model provider: S’more's own gateway (`{origin}/api/models/v1`, OpenAI
// compatible), paid for with the workspace's credits.
//
// The runtime reads providers from the global `opencode.json`, so that is where this goes:
//   providers.smore   the gateway address, the workspace (`X-Workspace-ID`), the models the
//                     gateway lists and `identity: "smore"`
//   identities.smore  a command that prints the device token from the keychain (`auth.js`,
//                     `share`); the runtime runs it and sends the token as the bearer
// The file names the keychain item and never has the token in it. Signed out, or with no workspace
// chosen, both entries are removed, so S’more's models are not offered.
//
// A plugin cannot write outside its own folders, so a child process edits the file: JavaScript
// for Automation (`/usr/bin/osascript`), which every Mac has. Other systems are not covered.

const PROVIDER_ID = "smore";
const PROVIDER_PACKAGE = "@opencode/ai/providers/openai-compatible";
const CREDITS_PER_DOLLAR = 1000;

// Reads `{ provider, identity }` as JSON on standard input and sets or removes `providers.smore`
// and `identities.smore`. A config that is not plain JSON (comments are legal in it) is left
// exactly as it is. A scratch run (`RUNE_DIRS_ROOT`) writes under the scratch root, as the
// plugin's other config writers do.
const JXA_WRITE_CONFIG = `
ObjC.import("Foundation");
function run() {
    const fm = $.NSFileManager.defaultManager;
    const env = ObjC.deepUnwrap($.NSProcessInfo.processInfo.environment);
    const stdin = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
    const input = JSON.parse(ObjC.unwrap($.NSString.alloc.initWithDataEncoding(stdin, $.NSUTF8StringEncoding)));
    const scratch = env.SMORE_OPENWORK_MIGRATION_HOME || env.RUNE_DIRS_ROOT || "";
    const dir = scratch
        ? scratch + "/.config/opencode"
        : env.OPENCODE_CONFIG_DIR || (env.XDG_CONFIG_HOME || env.HOME + "/.config") + "/opencode";
    let path = dir + "/opencode.json";
    if (!fm.fileExistsAtPath(path) && fm.fileExistsAtPath(dir + "/opencode.jsonc")) {
        path = dir + "/opencode.jsonc";
    }
    path = ObjC.unwrap($(path).stringByResolvingSymlinksInPath);
    let before = "";
    let data = {};
    if (fm.fileExistsAtPath(path)) {
        before = ObjC.unwrap($.NSString.stringWithContentsOfFileEncodingError(path, $.NSUTF8StringEncoding, null));
        if (typeof before !== "string") {
            return JSON.stringify({ ok: false, reason: "unreadable" });
        }
        if (before.trim() !== "") {
            try {
                data = JSON.parse(before);
            } catch (_err) {
                return JSON.stringify({ ok: false, reason: "not_plain_json" });
            }
        }
        if (!data || typeof data !== "object" || Array.isArray(data)) {
            return JSON.stringify({ ok: false, reason: "not_plain_json" });
        }
    }
    function put(section, value) {
        const entries = data[section] && typeof data[section] === "object" && !Array.isArray(data[section]) ? data[section] : {};
        if (value) {
            entries.smore = value;
        } else {
            delete entries.smore;
        }
        if (Object.keys(entries).length > 0) {
            data[section] = entries;
        } else {
            delete data[section];
        }
    }
    put("providers", input.provider);
    put("identities", input.identity);
    const after = JSON.stringify(data, null, 2) + "\\n";
    if (after === before || (before === "" && Object.keys(data).length === 0)) {
        return JSON.stringify({ ok: true, changed: false });
    }
    fm.createDirectoryAtPathWithIntermediateDirectoriesAttributesError(dir, true, $(), null);
    const wrote = $(after).writeToFileAtomicallyEncodingError(path, true, $.NSUTF8StringEncoding, null);
    return JSON.stringify({ ok: Boolean(wrote), changed: Boolean(wrote), reason: wrote ? "" : "unwritable" });
}
`;

// A model's price in the runtime's unit (US dollars for a million tokens): 1,000 credits are
// one dollar.
function dollars(credits) {
    return credits / CREDITS_PER_DOLLAR;
}

function costSpec(price) {
    return {
        input: dollars(price.creditsIn),
        output: dollars(price.creditsOut),
        cache: { read: dollars(price.creditsCached), write: dollars(price.creditsCacheWrite || 0) },
    };
}

function modelSpec(model) {
    const spec = {
        name: model.name,
        capabilities: {
            tools: model.tools,
            input: model.vision ? ["text", "image"] : ["text"],
            output: ["text"],
            // The gateway says only whether a model reasons, so no effort controls are offered.
            reasoning: { supported: model.reasoning },
        },
        cost: model.long
            ? [
                costSpec(model),
                Object.assign({ tier: { type: "context", size: model.long.overTokens } }, costSpec(model.long)),
            ]
            : costSpec(model),
    };
    if (model.context > 0 && model.output > 0) {
        spec.limit = { context: model.context, output: model.output };
    }
    return spec;
}

function providerSpec(origin, workspaceId, models) {
    const entries = {};
    for (const model of models) {
        entries[model.id] = modelSpec(model);
    }
    return {
        name: "S’more",
        package: PROVIDER_PACKAGE,
        settings: { baseURL: `${origin}/api/models/v1` },
        headers: { "X-Workspace-ID": workspaceId },
        identity: PROVIDER_ID,
        models: entries,
    };
}

async function write(Process, payload) {
    if (!Process || typeof Process.RunAsync !== "function") {
        return { ok: false, reason: "unsupported" };
    }
    try {
        const out = await Process.RunAsync({
            program: "/usr/bin/osascript",
            args: ["-l", "JavaScript", "-e", JXA_WRITE_CONFIG],
            stdin: JSON.stringify(payload),
            timeout: 20,
        });
        const answer = out && out.ok && typeof out.stdout === "string" ? JSON.parse(out.stdout) : null;
        return answer && typeof answer === "object" ? answer : { ok: false, reason: "unsupported" };
    } catch (_err) {
        return { ok: false, reason: "unsupported" };
    }
}

// Gives the runtime the S’more provider for one workspace. `command` prints the device token
// (`session.sharedCommand`).
function offer(Process, origin, workspaceId, models, command) {
    if (!workspaceId || !command || models.length === 0) {
        return withdraw(Process);
    }
    return write(Process, {
        provider: providerSpec(origin, workspaceId, models),
        identity: { type: "command", name: "S’more", command },
    });
}

// Takes the S’more provider away.
function withdraw(Process) {
    return write(Process, { provider: null, identity: null });
}

module.exports = { PROVIDER_ID, offer, withdraw };
