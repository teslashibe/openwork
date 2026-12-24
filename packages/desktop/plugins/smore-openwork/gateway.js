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
const config = require("./config");

const PROVIDER_ID = "smore";
const PROVIDER_PACKAGE = "@opencode/ai/providers/openai-compatible";
const CREDITS_PER_DOLLAR = 1000;

const UPDATE = `
if os.name == "nt" and payload["identity"]:
    desktop = Path(sys.executable).parent.parent / "opencode-desktop.exe"
    if not desktop.is_file(): raise ValueError("Missing S’more Camp installation")
    payload["identity"]["command"][0] = str(desktop)
elif sys.platform.startswith("linux") and payload["identity"]:
    # The app names itself (the AppImage file, or its executable): Python is the system's here.
    desktop = Path(os.environ.get("SMORE_OPENWORK_APP") or "")
    if not desktop.is_absolute() or not desktop.is_file(): raise ValueError("Missing S’more Camp installation")
    payload["identity"]["command"][0] = str(desktop)
for section, key in (("providers","provider"), ("identities","identity")):
    if payload[key]:
        data.setdefault(section, {})["smore"] = payload[key]
    elif section in data:
        data[section].pop("smore", None)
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

// Gives the runtime the S’more provider for one workspace. `command` prints the device token
// (`session.sharedCommand`).
function offer(Process, origin, workspaceId, models, command) {
    if (!workspaceId || !command || models.length === 0) {
        return withdraw(Process);
    }
    return config.write(Process, UPDATE, {
        provider: providerSpec(origin, workspaceId, models),
        identity: { type: "command", name: "S’more", command },
    });
}

// Takes the S’more provider away.
function withdraw(Process) {
    return config.write(Process, UPDATE, { provider: null, identity: null });
}

module.exports = { PROVIDER_ID, offer, withdraw };
