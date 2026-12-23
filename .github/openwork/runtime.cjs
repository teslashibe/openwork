// Exercise the release's Python helpers and record only non-sensitive results.
const fs = require("node:fs")
const path = require("node:path")
const { pathToFileURL } = require("node:url")
const { createHash, randomBytes, randomUUID } = require("node:crypto")
const { execFileSync, spawn, spawnSync } = require("node:child_process")
const { once } = require("node:events")
const browser = require("./browser_auth.js")
const providers = require("./providers.js")
const auth = require("./auth.js")
const gateway = require("./gateway.js")
const migration = require("./migration.js")
const root = process.argv[2]
const out = process.argv[3]
const home = process.env.RUNE_DIRS_ROOT
if (!home || process.env.SMORE_OPENWORK_MIGRATION_HOME || process.env.SMORE_OPENWORK_IMPORT_DEST) throw Error("Expected an isolated profile")
const cfg = path.join(home, ".config", "opencode")
const python = path.join(root, "python", "python.exe")
const args = ["-X", "utf8", "-B"]
const write = (file, value) => fs.writeFileSync(path.join(out, file), JSON.stringify(value, null, 2))
const run = (argv, input) => execFileSync(python, [...args, ...argv], { input, encoding: "utf8", timeout: 30000 })
const runtime = { RunAsync: async request => ({ ok: true, stdout: run(request.args, request.stdin) }) }

async function callback() {
  // Use the app's exact listener and event handling. No browser or S’more account is needed.
  const code = randomBytes(32).toString("base64url")
  const phases = []
  let child
  let first
  let last
  const started = new Promise(resolve => { first = resolve })
  const exchanged = new Promise(resolve => { last = resolve })
  const cancel = browser.listen({
    Spawn(request) {
      child = spawn(python, [...args, ...request.args], { stdio: ["ignore", "pipe", "inherit"], timeout: 30000 })
      return {
        Output: { Connect(fn) { child.stdout.on("data", text => fn("stdout", text.toString())) } },
        Exited: { Connect(fn) { child.on("close", fn) } },
        Running: () => child.exitCode === null,
        Kill: () => child.kill(),
      }
    },
  }, event => {
    phases.push(event.phase)
    if (event.phase === "waiting") first(event.result)
    else last(event.result)
    if (event.phase === "failed") first(null)
  })
  const closed = once(child, "close")
  try {
    const start = await started
    if (!start || !Number.isInteger(start.port)) throw Error("Listener unavailable")
    const origin = `http://127.0.0.1:${start.port}`
    const url = `${origin}/openwork`
    const page = await fetch(url)
    const clearsFragment = (await page.text()).includes("history.replaceState")
    const outcomes = []
    for (const [source, state] of [["https://example.invalid", start.state], [origin, "wrong"], [origin, start.state]]) {
      const response = await fetch(url, { method: "POST", headers: { Origin: source }, body: new URLSearchParams({ code, state }) })
      await response.text()
      outcomes.push(response.status)
    }
    const result = await exchanged
    return { get: page.status, cache: page.headers.get("cache-control"), clearsFragment, outcomes, phases,
      matched: !!result && result.code === code && result.state === start.state &&
        createHash("sha256").update(result.verifier).digest("base64url") === start.challenge,
      exit: (await closed)[0] }
  } finally {
    cancel()
  }
}

async function settings() {
  const file = path.join(cfg, "opencode.jsonc")
  fs.mkdirSync(cfg, { recursive: true })
  const original = '{\n  // leave this line\n  "providers": {"home": {"name":"René",},},\n  "model": "home/existing",\n}\n'
  fs.writeFileSync(file, original, { flag: "wx" })
  const seed = await providers.seedOpenWorkDefaultsAsync(runtime)
  const unchanged = fs.readFileSync(file, "utf8") === original
  const local = await providers.saveLocalProviderAsync({ Process: runtime }, "ollama", "http://localhost:11434", ["review-model"])
  const command = auth.create({ App: { Platform: "windows" } }).sharedCommand(`device-${randomUUID()}`)
  const offered = await gateway.offer(runtime, "https://example.invalid", "local-review",
    [{ id: "sample", name: "Sample", creditsIn: 1, creditsOut: 1, creditsCached: 0 }], command)
  const withGateway = fs.readFileSync(file, "utf8")
  const app = path.join(root, "opencode-desktop.exe")
  const absolute = withGateway.includes(JSON.stringify(app)) && withGateway.includes(JSON.stringify(command[1]))
  const isolated = spawnSync(app, command.slice(1), { timeout: 15000 })
  const removed = await gateway.withdraw(runtime)
  const remaining = fs.readFileSync(file, "utf8")
  return { seed, unchanged, local, offered, absolute, isolatedExit: isolated.status, isolatedBytes: isolated.stdout?.length,
    removed, retained: ["// leave this line", "René", "home/existing", "review-model"].every(x => remaining.includes(x)),
    gatewayGone: !remaining.includes('"smore"') && !remaining.includes("example.invalid") }
}

async function record() {
  write("callback.json", await callback())
  write("settings.json", await settings())
  const codex = path.join(home, ".codex")
  fs.mkdirSync(codex)
  fs.writeFileSync(path.join(codex, "AGENTS.md"), "Keep notes short")
  const archive = await migration.importMacToolsAsync(runtime, { ins: true }, ["cx"])
  write("archive.json", archive)
  const selected = path.join(home, "Project A")
  const other = path.join(home, "Project B")
  fs.mkdirSync(selected)
  fs.mkdirSync(other)
  const helper = path.join(root, "openwork-bundled", "openwork-memory", "manage.py")
  const memory = request => JSON.parse(run(["-I", helper], JSON.stringify(request)))
  const note = "Keep comments short"
  let saved = memory({ action: "list" })
  const rows = []
  for (const [enabled, share] of [[false, false], [false, true], [true, false], [true, true]]) {
    saved = memory({ action: "save", id: saved.notes[0]?.id, version: saved.version, folder: selected, text: note, enabled, share })
    if (!saved.ok) throw Error(saved.error)
    const plugin = await import(pathToFileURL(path.join(path.dirname(saved.mcp), "index.ts")).href)
    const row = { enabled, share }
    for (const directory of [selected, other]) {
      const event = { system: [] }
      await plugin.default.setup({ location: { directory }, session: { hook: async (_, read) => read(event) } })
      const request = { jsonrpc: "2.0", method: "tools/call", id: 1, params: { name: "openwork_memories" } }
      const response = JSON.parse(run(["-I", saved.mcp, directory], JSON.stringify(request) + "\n"))
      row[path.basename(directory)] = { context: event.system.some(block => block.text.includes(note)),
        mcp: JSON.parse(response.result.content[0].text).includes(note) }
    }
    rows.push(row)
    write("memory.json", rows)
  }
  write("paths.json", [path.join(cfg, "opencode.jsonc"), path.join(cfg, ".openwork-memory.json"),
    archive.dest, path.join(archive.dest, "instructions", "codex-AGENTS.md")])
}
record().catch(error => { console.error(error.message); process.exitCode = 1 })
