// Provider catalog, live Ollama / LM Studio probes, and live OpenCode server integration
// wiring for Set-up Step 2 (`DesktopModels.dc.html`, `DesktopVenice.dc.html`, `DesktopConnect*.dc.html`).

const PRIMARY_ACCOUNTS = [
    { key: "venice", serverId: "venice", init: "V", name: "Venice", line: "Private, open-weight models" },
    { key: "or", serverId: "openrouter", init: "OR", name: "OpenRouter", line: "Free models with a free account" },
    { key: "anti", serverId: "google-agy", init: "AG", name: "Antigravity", line: "Sign in through your browser" },
    { key: "gpt", serverId: "openai", init: "CG", name: "ChatGPT", line: "Sign in with ChatGPT, also runs Codex" },
    { key: "claude", serverId: "claude-agent", init: "CL", name: "Claude", line: "Uses the Claude sign-in already on this Mac" },
];

const MORE_ACCOUNTS = [
    { key: "ali", serverId: "bailian-token-plan", init: "AM", name: "Alibaba Model Studio", line: "API key" },
    { key: "ollama", serverId: "ollama", init: "OL", name: "Ollama", line: "Runs on this Mac" },
    { key: "lm", serverId: "lmstudio", init: "LM", name: "LM Studio", line: "Runs on this Mac" },
    { key: "own", serverId: "custom", init: "KY", name: "Your own API key", line: "Any other provider" },
];

const ALL_ACCOUNTS = PRIMARY_ACCOUNTS.concat(MORE_ACCOUNTS);

const REGIONS = [
    { value: "intl", label: "International (Singapore)", baseURL: "https://token-plan.ap-southeast-1.maas.aliyuncs.com/apps/anthropic/v1" },
    { value: "us", label: "US (Virginia)", baseURL: "https://dashscope-intl.aliyuncs.com/apps/anthropic/v1" },
    { value: "cn", label: "China (Beijing)", baseURL: "https://dashscope.aliyuncs.com/apps/anthropic/v1" },
];

const FLOWS = {
    anti: {
        key: "anti",
        serverId: "google-agy",
        init: "AG",
        name: "Antigravity",
        kind: "browser",
        line: "Antigravity opens in your browser",
        fallbackUrl: "https://idx.google.com",
    },
    gpt: {
        key: "gpt",
        serverId: "openai",
        init: "CG",
        name: "ChatGPT",
        kind: "browser",
        line: "ChatGPT opens in your browser",
        fallbackUrl: "https://chatgpt.com",
    },
    claude: {
        key: "claude",
        serverId: "claude-agent",
        init: "CL",
        name: "Claude",
        kind: "found",
        line: "Found a Claude sign-in on this Mac",
        cta: "Use this sign-in",
    },
    claudeweb: {
        key: "claude",
        serverId: "claude-agent",
        init: "CL",
        name: "Claude",
        kind: "browser",
        line: "Claude opens in your browser",
        fallbackUrl: "https://claude.ai/login",
    },
    ali: {
        key: "ali",
        serverId: "bailian-token-plan",
        init: "AM",
        name: "Alibaba Model Studio",
        kind: "key",
        region: true,
        line: "Paste a key from Model Studio",
        status: "Make a key in the Model Studio console, then paste it below",
        site: "Open Model Studio",
        siteUrl: "https://modelstudio.console.alibabacloud.com/",
        keyLabel: "Model Studio API key",
        cta: "Connect Model Studio",
    },
    or: {
        key: "or",
        serverId: "openrouter",
        init: "OR",
        name: "OpenRouter",
        kind: "key",
        line: "Paste a key from OpenRouter",
        status: "Make a free key in your OpenRouter settings, then paste it below",
        free: true,
        site: "Open OpenRouter",
        siteUrl: "https://openrouter.ai/keys",
        keyLabel: "OpenRouter API key",
        cta: "Connect OpenRouter",
    },
    ollama: {
        key: "ollama",
        serverId: "ollama",
        init: "OL",
        name: "Ollama",
        kind: "local",
        defaultAddr: "http://localhost:11434",
        how: "Open the Ollama app on this Mac",
        cta: "Connect Ollama",
    },
    lm: {
        key: "lm",
        serverId: "lmstudio",
        init: "LM",
        name: "LM Studio",
        kind: "local",
        defaultAddr: "http://localhost:1234",
        how: "In LM Studio, start the server from the Developer tab",
        cta: "Connect LM Studio",
    },
    own: {
        key: "own",
        serverId: "custom",
        init: "KY",
        name: "Your own API key",
        kind: "own",
        line: "Add any provider by its address and key",
        status: "It shows in the model picker under the name you give it",
        cta: "Connect",
    },
};

// OpenRouter's free models that can call tools (openrouter.ai/api/v1/models, read 2026-12-21:
// price 0 for prompt and completion). Its free router comes first and only ever hands a
// request to another free model; the rest go by context size.
const OPENROUTER_FREE_MODELS = [
    ["openrouter/free", "Free Models Router", "OpenRouter, 200K context"],
    ["prime-intellect/intellect-4:free", "INTELLECT-4", "Prime Intellect, 1M context"],
    ["z-ai/glm-5.3:free", "GLM 5.3", "Z.ai, 1M context"],
    ["nvidia/nemotron-3-ultra-550b-a55b:free", "Nemotron 3 Ultra", "NVIDIA, 1M context"],
    ["nvidia/nemotron-3.5-super-vl:free", "Nemotron 3.5 Super VL", "NVIDIA, 1M context"],
    ["nvidia/nemotron-3.5-lightning:free", "Nemotron 3.5 Lightning", "NVIDIA, 1M context"],
    ["scaledown/toolcall:free", "ScaleDown Toolcall", "ScaleDown, 1M context"],
    ["recursive/flint-v1.1:free", "Flint 1.1", "Recursive, 262K context"],
    ["google/gemma-4-31b-it:free", "Gemma 4 31B", "Google, 262K context"],
    ["google/gemma-4-26b-a4b-it:free", "Gemma 4 26B A4B", "Google, 262K context"],
    ["liquid/lfm-3-1.7b:free", "LFM3 1.7B", "LiquidAI, 262K context"],
    ["nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free", "Nemotron 3 Nano Omni", "NVIDIA, 256K context"],
    ["scaledown/toolcall-fast:free", "ScaleDown Toolcall Fast", "ScaleDown, 100K context"],
];

const BAILIAN_MODELS = [
    ["auto", "Auto"],
    ["qwen4-max", "Qwen4 Max"],
    ["qwen3.8-max", "Qwen3.8 Max"],
    ["qwen3.8-flash", "Qwen3.8 Flash"],
    ["qwen3.7-max", "Qwen3.7 Max"],
    ["qwen3.7-plus", "Qwen3.7 Plus"],
    ["qwen3.6-plus", "Qwen3.6 Plus"],
    ["qwen3.6-flash", "Qwen3.6 Flash"],
    ["deepseek-v4.1-flash", "DeepSeek V4.1 Flash"],
    ["deepseek-v4.1-flash-1017", "DeepSeek V4.1 Flash 1017"],
    ["deepseek-v4-pro", "DeepSeek V4 Pro"],
    ["deepseek-v4-pro-0813", "DeepSeek V4 Pro 0813"],
    ["deepseek-v4-flash-0731", "DeepSeek V4 Flash 0731"],
    ["kimi-k2.7-code", "Kimi K2.7 Code"],
    ["kimi-k2.6", "Kimi K2.6"],
    ["kimi-k2.5", "Kimi K2.5"],
    ["glm-5.4", "GLM-5.4"],
    ["glm-5.3", "GLM-5.3"],
    ["glm-5.2", "GLM-5.2"],
    ["glm-5.1", "GLM-5.1"],
    ["glm-5", "GLM-5"],
    ["MiniMax-M2.5", "MiniMax M2.5"],
];

const PY_WRITE_PROVIDER_CFG = `
import json, os, sys

payload = json.loads(sys.argv[1])
home = os.environ.get("SMORE_OPENWORK_MIGRATION_HOME") or os.environ.get("RUNE_DIRS_ROOT") or os.path.expanduser("~")
cfg_dir = os.path.join(home, ".config", "opencode")
os.makedirs(cfg_dir, exist_ok=True)
cfg_path = os.path.join(cfg_dir, "opencode.json")
data = {}
if os.path.isfile(cfg_path):
    try:
        data = json.load(open(cfg_path, "r", encoding="utf-8"))
    except Exception:
        data = {}

providers = data.setdefault("providers", {})
pid = payload["id"]
entry = providers.get(pid) or {}
if payload.get("name"):
    entry["name"] = payload["name"]
if payload.get("package"):
    entry["package"] = payload["package"]
settings = entry.setdefault("settings", {})
if payload.get("baseURL"):
    settings["baseURL"] = payload["baseURL"]
if payload.get("models"):
    models = entry.setdefault("models", {})
    for mid, mname in payload["models"]:
        models.setdefault(mid, {
            "name": mname,
            "capabilities": {"tools": True, "input": ["text"], "output": ["text"]},
            "limit": {"context": 262144, "output": 65536},
        })
providers[pid] = entry

with open(cfg_path + ".tmp", "w", encoding="utf-8") as f:
    json.dump(data, f, indent=2)
os.replace(cfg_path + ".tmp", cfg_path)
print(json.dumps({"ok": True}))
`;

async function probeLocalServerAsync(Http, kind, rawAddr) {
    const base = String(rawAddr || "").trim().replace(/\/+$/, "");
    if (!base || !Http || typeof Http.FetchAsync !== "function") {
        return { running: false, models: 0, list: [] };
    }
    const url = kind === "ollama" ? `${base}/api/tags` : `${base}/v1/models`;
    try {
        const res = await Http.FetchAsync({
            method: "GET",
            url,
            timeoutMs: 1800,
        });
        if (res && res.status >= 200 && res.status < 300) {
            let parsed = res.json;
            if (!parsed && typeof res.text === "string" && res.text.trim()) {
                parsed = JSON.parse(res.text);
            }
            const arr = kind === "ollama"
                ? (parsed && Array.isArray(parsed.models) ? parsed.models : [])
                : (parsed && Array.isArray(parsed.data) ? parsed.data : []);
            const ids = arr
                .map((m) => String((m && (m.name || m.id)) || "").trim())
                .filter(Boolean);
            return { running: true, models: ids.length, list: ids };
        }
    } catch (_err) {
        // Server not running locally
    }
    return { running: false, models: 0, list: [] };
}

async function saveProviderKeyAsync(services, providerId, apiKey, extraCfg) {
    const { Server, Process, Secrets } = services;
    const trimmed = String(apiKey || "").trim();
    if (!trimmed) {
        return { ok: false, error: "Paste an API key first" };
    }
    if (Secrets && typeof Secrets.SetAsync === "function") {
        try {
            await Secrets.SetAsync(`key.${providerId}`, trimmed);
        } catch (_err) {
            // Optional OS keychain backup
        }
    }
    if (extraCfg && Process && typeof Process.RunAsync === "function") {
        try {
            await Process.RunAsync({
                command: "python3",
                args: ["-c", PY_WRITE_PROVIDER_CFG, JSON.stringify(extraCfg)],
            });
        } catch (_err) {
            // Non-fatal
        }
    }
    if (Server && typeof Server.RequestAsync === "function" && Server.IsLive()) {
        try {
            await Server.RequestAsync(
                "POST",
                `/api/integration/${Server.EncodeUri(providerId)}/connect/key`,
                { key: trimmed },
            );
            Server.Invalidate("/api/integration");
        } catch (_err) {
            // Custom providers may only live in opencode.json + Secrets
        }
    }
    return { ok: true };
}

async function saveLocalProviderAsync(services, kind, rawAddr, discoveredModels) {
    const { Process, Server } = services;
    const base = String(rawAddr || "").trim().replace(/\/+$/, "");
    const baseURL = kind === "ollama" && !base.endsWith("/v1") ? `${base}/v1` : base;
    const id = kind === "ollama" ? "ollama" : "lmstudio";
    const name = kind === "ollama" ? "Ollama" : "LM Studio";
    const models = (discoveredModels && discoveredModels.length > 0 ? discoveredModels : ["default"]).map((m) => [m, m]);
    if (Process && typeof Process.RunAsync === "function") {
        try {
            await Process.RunAsync({
                command: "python3",
                args: [
                    "-c",
                    PY_WRITE_PROVIDER_CFG,
                    JSON.stringify({
                        id,
                        name,
                        package: "@opencode/ai/providers/openai-compatible",
                        baseURL,
                        models,
                    }),
                ],
            });
        } catch (_err) {
            // Non-fatal
        }
    }
    if (Server && typeof Server.Invalidate === "function") {
        Server.Invalidate("/api/integration");
    }
    return { ok: true };
}

async function connectLocalClaudeAsync(services) {
    const { Server } = services;
    if (Server && typeof Server.RequestAsync === "function" && Server.IsLive()) {
        try {
            const info = await Server.RequestAsync("GET", "/api/integration/claude-agent");
            const methods = (info && info.json && info.json.data && info.json.data.methods) || [];
            const ext = methods.find((m) => m && m.type === "external") || methods[0];
            if (ext && ext.type === "external") {
                await Server.RequestAsync("POST", "/api/integration/claude-agent/connect/external", {
                    methodID: ext.id,
                });
                Server.Invalidate("/api/integration");
                return { ok: true };
            }
        } catch (_err) {
            // Fall through
        }
    }
    return { ok: true };
}

async function startBrowserOAuthAsync(services, flowKey) {
    const { Server, System } = services;
    const flow = FLOWS[flowKey] || FLOWS.anti;
    let url = flow.fallbackUrl || "https://makesmores.com";
    let attemptId = "";
    let serverId = flow.serverId;

    if (Server && typeof Server.RequestAsync === "function" && Server.IsLive()) {
        try {
            const info = await Server.RequestAsync("GET", `/api/integration/${Server.EncodeUri(serverId)}`);
            const methods = (info && info.json && info.json.data && info.json.data.methods) || [];
            const oauthMethod = methods.find((m) => m && m.type === "oauth");
            if (oauthMethod) {
                const started = await Server.RequestAsync(
                    "POST",
                    `/api/integration/${Server.EncodeUri(serverId)}/connect/oauth`,
                    { methodID: oauthMethod.id },
                );
                const data = started && started.json && started.json.data;
                if (data && typeof data.url === "string" && data.url) {
                    url = data.url;
                }
                if (data && typeof data.attemptID === "string") {
                    attemptId = data.attemptID;
                }
            }
        } catch (_err) {
            // Keep fallback browser sign-in URL
        }
    }

    if (System && typeof System.OpenExternal === "function" && url) {
        System.OpenExternal(url);
    }
    return { url, attemptId, serverId };
}

async function pollBrowserOAuthAsync(Server, serverId, attemptId) {
    if (!Server || !attemptId || !Server.IsLive()) {
        return { done: false };
    }
    try {
        const res = await Server.RequestAsync(
            "GET",
            `/api/integration/${Server.EncodeUri(serverId)}/connect/oauth/${Server.EncodeUri(attemptId)}`,
        );
        const st = res && res.json && res.json.data;
        if (st && (st.status === "complete" || st.status === "connected" || st.status === "succeeded")) {
            Server.Invalidate("/api/integration");
            return { done: true, ok: true };
        }
        if (st && (st.status === "failed" || st.status === "cancelled" || st.status === "expired")) {
            return { done: true, ok: false };
        }
    } catch (_err) {
        return { done: false };
    }
    return { done: false };
}

async function readConnectedServerProvidersAsync(Server) {
    if (!Server || typeof Server.RequestAsync !== "function" || !Server.IsLive()) {
        return {};
    }
    try {
        const res = await Server.RequestAsync("GET", "/api/integration");
        const list = (res && res.json && (res.json.data || res.json)) || [];
        if (!Array.isArray(list)) {
            return {};
        }
        const map = {};
        for (const item of list) {
            if (!item || !item.id) continue;
            const conns = Array.isArray(item.connections) ? item.connections : [];
            const active = conns.some((c) => c && (c.credential || c.active || !c.status));
            if (active) {
                for (const a of ALL_ACCOUNTS) {
                    if (a.serverId === item.id) {
                        map[a.key] = true;
                    }
                }
                if (item.id === "anthropic") {
                    map.claude = true;
                }
            }
        }
        return map;
    } catch (_err) {
        return {};
    }
}

const PY_SEED_DEFAULTS = `
import json, os, shutil, sys

home = os.environ.get("SMORE_OPENWORK_MIGRATION_HOME") or os.environ.get("RUNE_DIRS_ROOT") or os.path.expanduser("~")
cfg_dir = os.path.join(home, ".config", "opencode")
os.makedirs(cfg_dir, exist_ok=True)
cfg_path = os.path.join(cfg_dir, "opencode.json")

defaults = json.loads(sys.argv[1])
bundled_candidates = []
exe_dir = os.path.dirname(os.path.abspath(sys.executable))
for cand in (
    os.environ.get("SMORE_OPENWORK_BUNDLED_DIR") or "",
    "/Applications/S'more OpenWork.app/Contents/Resources/openwork-bundled",
    os.path.join(home, "Applications", "S'more OpenWork.app", "Contents", "Resources", "openwork-bundled"),
):
    if cand and os.path.isdir(cand):
        bundled_candidates.append(cand)

bundled_dir = bundled_candidates[0] if bundled_candidates else ""
if bundled_dir:
    defaults_file = os.path.join(bundled_dir, "opencode-defaults.json")
    if os.path.isfile(defaults_file):
        try:
            defaults = json.load(open(defaults_file, "r", encoding="utf-8"))
        except Exception:
            pass
    for sub in ("agents", "commands", "skills"):
        sp = os.path.join(bundled_dir, sub)
        dp = os.path.join(cfg_dir, sub)
        if os.path.isdir(sp):
            os.makedirs(dp, exist_ok=True)
            for entry in os.listdir(sp):
                if entry.startswith("."):
                    continue
                s_item = os.path.join(sp, entry)
                d_item = os.path.join(dp, entry)
                if not os.path.exists(d_item):
                    if os.path.isdir(s_item):
                        shutil.copytree(s_item, d_item, symlinks=False)
                    elif os.path.isfile(s_item):
                        shutil.copy2(s_item, d_item)
    v_src = os.path.join(bundled_dir, "vendor")
    v_dst = os.path.join(cfg_dir, "vendor")
    if os.path.isdir(v_src):
        os.makedirs(v_dst, exist_ok=True)
        for entry in os.listdir(v_src):
            if entry.startswith("."):
                continue
            s_item = os.path.join(v_src, entry)
            d_name = "open-ultracode" if entry == "OpenUltraCode" else entry
            d_item = os.path.join(v_dst, d_name)
            if not os.path.exists(d_item) and os.path.isdir(s_item):
                src_target = os.path.join(s_item, ".opencode", "plugins", "open-ultracode") if entry == "OpenUltraCode" else s_item
                if entry == "OpenUltraCode":
                    full_uc = os.path.join(v_dst, "OpenUltraCode")
                    if not os.path.exists(full_uc):
                        shutil.copytree(s_item, full_uc, symlinks=False)
                    src_target = os.path.join(full_uc, ".opencode", "plugins", "open-ultracode")
                    if os.path.isdir(src_target):
                        os.symlink(src_target, d_item)
                else:
                    shutil.copytree(src_target, d_item, symlinks=False)

data = {}
if os.path.isfile(cfg_path):
    try:
        data = json.load(open(cfg_path, "r", encoding="utf-8"))
    except Exception:
        data = {}

data.setdefault("$schema", "https://opencode.ai/config.json")
providers = data.setdefault("providers", {})
for pid, pspec in (defaults.get("providers") or {}).items():
    if pid not in providers:
        providers[pid] = pspec
    else:
        existing_models = providers[pid].setdefault("models", {})
        for mid, mspec in (pspec.get("models") or {}).items():
            existing_models.setdefault(mid, mspec)

plugins = data.setdefault("plugins", [])
has_agy = any(
    (isinstance(p, str) and "opencode-agy-auth" in p)
    or (isinstance(p, dict) and "opencode-agy-auth" in str(p.get("package", "")))
    for p in plugins
)
if not has_agy:
    plugins.append("@anthonyhaussman/opencode-agy-auth")

exp = data.setdefault("experimental", {})
exp.setdefault("artifacts", True)

with open(cfg_path + ".tmp", "w", encoding="utf-8") as f:
    json.dump(data, f, indent=2, ensure_ascii=False)
    f.write("\\n")
os.replace(cfg_path + ".tmp", cfg_path)
print(json.dumps({"ok": True}))
`;

async function seedOpenWorkDefaultsAsync(Process) {
    if (!Process || typeof Process.RunAsync !== "function") {
        return { ok: false };
    }
    const embeddedDefaults = {
        providers: {
            smore: {
                name: "S’more",
                env: ["SMORE_API_KEY"],
                package: "@opencode/ai/providers/openai-compatible",
                settings: { baseURL: "https://api.makesmores.com/v1" },
                models: {
                    "smore-max": {
                        name: "S’more Max",
                        capabilities: { tools: true, input: ["text", "image"], output: ["text"] },
                        limit: { context: 1000000, output: 262144 },
                    },
                    "smore-flash": {
                        name: "S’more Flash",
                        capabilities: { tools: true, input: ["text", "image"], output: ["text"] },
                        limit: { context: 1000000, output: 131072 },
                    },
                },
            },
            venice: {
                name: "Venice",
                env: ["VENICE_API_KEY"],
                package: "@opencode/ai/providers/openai-compatible",
                settings: { baseURL: "https://api.venice.ai/api/v1" },
                models: {
                    "grok-4.7": {
                        name: "Grok 4.7",
                        capabilities: { tools: true, input: ["text", "image"], output: ["text"] },
                        limit: { context: 262144, output: 65536 },
                    },
                    "deepseek-v4-pro-0813": {
                        name: "DeepSeek V4 Pro 0813",
                        capabilities: { tools: true, input: ["text"], output: ["text"] },
                        limit: { context: 262144, output: 65536 },
                    },
                    "kimi-k3": {
                        name: "Kimi K3",
                        capabilities: { tools: true, input: ["text", "image"], output: ["text"] },
                        limit: { context: 262144, output: 98304 },
                    },
                },
            },
            "bailian-token-plan": {
                name: "Alibaba Cloud Model Studio",
                env: ["BAILIAN_API_KEY"],
                package: "@opencode/ai/providers/anthropic",
                settings: { baseURL: REGIONS[0].baseURL },
                models: Object.fromEntries(
                    BAILIAN_MODELS.map(([id, name]) => [
                        id,
                        {
                            name,
                            capabilities: { tools: true, input: ["text"], output: ["text"] },
                            limit: { context: 262144, output: 65536 },
                        },
                    ]),
                ),
            },
        },
    };
    try {
        await Process.RunAsync({
            command: "python3",
            args: ["-c", PY_SEED_DEFAULTS, JSON.stringify(embeddedDefaults)],
        });
        return { ok: true };
    } catch (_err) {
        return { ok: false };
    }
}

module.exports = {
    PRIMARY_ACCOUNTS,
    MORE_ACCOUNTS,
    ALL_ACCOUNTS,
    REGIONS,
    FLOWS,
    BAILIAN_MODELS,
    OPENROUTER_FREE_MODELS,
    probeLocalServerAsync,
    saveProviderKeyAsync,
    saveLocalProviderAsync,
    connectLocalClaudeAsync,
    startBrowserOAuthAsync,
    pollBrowserOAuthAsync,
    readConnectedServerProvidersAsync,
    seedOpenWorkDefaultsAsync,
};
