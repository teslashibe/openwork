#!/usr/bin/env node
const { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } = require("node:fs")
const { join } = require("node:path")
const { tmpdir } = require("node:os")
const ts = require("typescript")

const root = join(__dirname, "..")

// The fake ffmpeg below is a POSIX shell script, so this test only runs on
// POSIX hosts (Linux, macOS, WSL). Native Windows cannot spawn the script.
if (process.platform === "win32") {
  console.log("ok - windows dictation POSIX fake ffmpeg tests skipped on native Windows")
  process.exit(0)
}

const fakeDir = join(tmpdir(), "fake-ffmpeg-windows")
const fake = join(fakeDir, "ffmpeg")

mkdirSync(fakeDir, { recursive: true })
writeFileSync(
  fake,
  `#!/bin/sh
case "$*" in
  *-list_devices*)
    echo '[dshow @ 000] "Micrófono (Realtek)" (audio)' >&2
    echo '[dshow @ 000]   Alternative name "@device_cm_{000}"' >&2
    exit 1
    ;;
esac
for arg; do out="$arg"; done
head -c 2048 /dev/zero > "$out"
while read line; do
  [ "$line" = "q" ] && break
done
exit 0
`,
  "utf8",
)
chmodSync(fake, 0o755)
process.env.PATH = `${fakeDir}:${process.env.PATH}`

function loadTs(file) {
  const source = readFileSync(file, "utf8")
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText
  const module = { exports: {} }
  new Function("exports", "module", "require", output)(module.exports, module, require)
  return module.exports
}

const { listWindowsMicrophones, startWindowsRecording } = loadTs(
  join(root, "src", "tui", "windows", "dictation.ts"),
)

let failures = 0

function test(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => console.log(`ok - ${name}`))
    .catch((error) => {
      console.error(`FAIL - ${name}: ${error.message}`)
      failures++
    })
}

async function run() {
  await test("lists DirectShow audio devices", async () => {
    const devices = await listWindowsMicrophones(fake)
    if (devices.length !== 1) throw new Error(`devices ${JSON.stringify(devices)}`)
    if (devices[0] !== "Micrófono (Realtek)") throw new Error(`device ${devices[0]}`)
  })

  await test("records and stops through ffmpeg stdin", async () => {
    const recording = await startWindowsRecording({ maxSeconds: 5, device: "Micrófono (Realtek)", ffmpeg: fake })
    const result = await recording.stop()
    if (result.mime !== "audio/wav") throw new Error(`mime ${result.mime}`)
    if (Buffer.from(result.audio, "base64").length < 1024) throw new Error("audio too short")
  })

  await test("cancel removes the recording", async () => {
    const recording = await startWindowsRecording({ maxSeconds: 5, device: "Micrófono (Realtek)", ffmpeg: fake })
    recording.cancel()
  })

  rmSync(fakeDir, { recursive: true, force: true })
  if (failures > 0) process.exit(1)
}

run()
