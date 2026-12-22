#!/usr/bin/env node
const { readFileSync } = require("node:fs")
const { join } = require("node:path")
const ts = require("typescript")

const root = join(__dirname, "..")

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

const { systemLocale } = loadTs(join(root, "src", "system-locale.ts"))

const previous = {
  LC_ALL: process.env.LC_ALL,
  LC_MESSAGES: process.env.LC_MESSAGES,
  LANG: process.env.LANG,
  LANGUAGE: process.env.LANGUAGE,
}

function set(value) {
  delete process.env.LC_ALL
  delete process.env.LC_MESSAGES
  delete process.env.LANGUAGE
  if (value === undefined) delete process.env.LANG
  else process.env.LANG = value
}

function restore() {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
}

let failures = 0

function test(name, fn) {
  try {
    fn()
    console.log(`ok - ${name}`)
  } catch (error) {
    console.error(`FAIL - ${name}: ${error.message}`)
    failures++
  }
}

test("systemLocale normalizes LANG", () => {
  set("id_ID.UTF-8")
  if (systemLocale() !== "id-ID") throw new Error(systemLocale())
})

test("systemLocale handles a language list", () => {
  set("fr_FR.UTF-8:fr")
  if (systemLocale() !== "fr-FR") throw new Error(systemLocale())
})

test("systemLocale prefers LC_ALL", () => {
  set("en_US.UTF-8")
  process.env.LC_ALL = "ru_RU.UTF-8"
  if (systemLocale() !== "ru-RU") throw new Error(systemLocale())
})

test("systemLocale ignores C and POSIX", () => {
  set("C.UTF-8")
  const value = systemLocale()
  if (value === "C" || value === "POSIX") throw new Error(value)
})

restore()
if (failures > 0) process.exit(1)
