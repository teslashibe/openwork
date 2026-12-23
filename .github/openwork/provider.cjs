// Run the packaged CLI against a loopback-only provider in an empty profile.
const fs = require("node:fs")
const path = require("node:path")
const { createServer } = require("node:http")
const { once } = require("node:events")
const { execFile, execFileSync } = require("node:child_process")
const { promisify } = require("node:util")
const providers = require("./providers.js")

const [cli, python, helper, output] = process.argv.slice(2)
const home = path.join(output, "profile")
fs.mkdirSync(home)
const first = path.join(home, "First")
const second = path.join(home, "Second")
fs.mkdirSync(first)
fs.mkdirSync(second)
const env = {
  PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec,
  TEMP: home, TMP: home, TMPDIR: home, HOME: home, USERPROFILE: home,
  XDG_CONFIG_HOME: path.join(home, ".config"), XDG_DATA_HOME: path.join(home, "data"),
  XDG_CACHE_HOME: path.join(home, "cache"), XDG_STATE_HOME: path.join(home, "state"),
  APPDATA: path.join(home, "roaming"), LOCALAPPDATA: path.join(home, "local"),
  OPENCODE_CONFIG_DIR: path.join(home, ".config", "opencode"),
  OPENCODE_TEST_HOME: home, OPENCODE_DB: path.join(home, "review.db"),
  OPENCODE_DISABLE_AUTOUPDATE: "1", OPENCODE_DISABLE_MODELS_FETCH: "1",
  OPENCODE_DISABLE_PROJECT_CONFIG: "1", OPENCODE_DISABLE_FILEWATCHER: "1",
  RUNE_DIRS_ROOT: home,
}
const run = (args, input) => execFileSync(python, ["-X", "utf8", "-B", ...args],
  { env, input, cwd: first, encoding: "utf8", timeout: 20000 })
const runtime = { RunAsync: async request => ({ ok: true, stdout: run(request.args, request.stdin) }) }
const memory = input => JSON.parse(run(["-I", helper], JSON.stringify(input)))
const note = "Keep the project glossary in the field guide"
const model = "openwork-local-review"
const reply = "OpenWork received the local reply"
const requests = []
const routes = []
const server = createServer(async (req, res) => {
  routes.push(req.url.split("?")[0])
  const json = value => {
    res.writeHead(200, { "Content-Type": "application/json" })
    res.end(JSON.stringify(value))
  }
  if (req.url === "/api/tags") return json({ models: [{ name: model, model, digest: "local", details: { family: "llama" } }] })
  if (req.url === "/api/show") return json({ capabilities: ["completion", "tools"], model_info: { "llama.context_length": 32768 } })
  if (req.url === "/v1/models") return json({ data: [{ id: model, object: "model" }] })
  if (req.url !== "/v1/chat/completions" || req.method !== "POST") {
    res.writeHead(404)
    return res.end()
  }
  let body = ""
  for await (const chunk of req) body += chunk.toString()
  const data = JSON.parse(body)
  if (body.includes("OpenWork local check")) requests.push({ selected: data.model === model, recall: body.includes(note) })
  const common = { id: "chatcmpl-local", created: Math.floor(Date.now()/1000), model }
  const message = { role: "assistant", content: reply }
  if (!data.stream) return json({ ...common, object: "chat.completion", choices: [{ index: 0, message, finish_reason: "stop" }] })
  res.writeHead(200, { "Content-Type": "text/event-stream" })
  for (const choice of [{ delta: message, finish_reason: null }, { delta: {}, finish_reason: "stop" }]) {
    const chunk = { ...common, object: "chat.completion.chunk", choices: [{ index: 0, ...choice }] }
    res.write(`data: ${JSON.stringify(chunk)}\n\n`)
  }
  res.end("data: [DONE]\n\n")
})

async function review() {
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const url = `http://127.0.0.1:${server.address().port}`
  const http = { FetchAsync: async request => {
    const response = await fetch(request.url)
    return { status: response.status, json: await response.json() }
  } }
  const probe = await providers.probeLocalServerAsync(http, "ollama", url)
  const saved = await providers.saveLocalProviderAsync({ Process: runtime }, "ollama", url, probe.list)
  if (!probe.running || !saved.ok) throw Error("Could not connect to the disposable local provider")
  const savedNote = memory({ action: "save", version: memory({ action: "list" }).version,
    text: note, enabled: true, share: false, folder: first })
  if (!savedNote.ok) throw Error(savedNote.error)
  const records = []
  for (const [phase, cwd] of [["enabled", first], ["other", second], ["paused", first]]) {
    if (phase === "paused" && !memory({ action: "pause", version: savedNote.version }).ok) throw Error("Could not pause")
    const args = ["run", "--standalone", "--model", `ollama/${model}`, "--title", "Local review",
      "--format", "json", "OpenWork local check"]
    const pending = promisify(execFile)(cli, args, { cwd, env, timeout: 60000, maxBuffer: 1048576 })
    pending.child.stdin.end()
    const response = await pending
    records.push({ phase, reply: response.stdout.includes(reply), calls: requests.splice(0) })
  }
  fs.writeFileSync(path.join(output, "provider.json"), JSON.stringify(records, null, 2))
}
review().catch(error => {
  console.error("Local provider run failed:", error.code || error.message)
  console.error({ killed: error.killed, signal: error.signal, routes: routes.slice(-12), requests })
  console.error(error.stdout?.slice(-900), error.stderr?.slice(-600))
  process.exitCode = 1
}).finally(() => server.close())
