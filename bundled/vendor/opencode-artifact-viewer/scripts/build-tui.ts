import { execFileSync } from "node:child_process"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { createSolidTransformPlugin } from "@opentui/solid/bun-plugin"

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))

export interface BuildInfo {
  readonly version: string
  readonly commit: string
  readonly dirty: boolean
  readonly builtAt: string
}

function gitOutput(rootDir: string, args: readonly string[]): string | undefined {
  try {
    const out = execFileSync("git", args, {
      cwd: rootDir,
      encoding: "utf8",
      env: { ...process.env, TZ: "UTC0" },
      stdio: ["ignore", "pipe", "ignore"],
    }).trim()
    return out.length > 0 ? out : undefined
  } catch {
    return undefined
  }
}

/** Format an npm prerelease dev build version (`<pkgVersion>-<YYYYMMDD>.<sha>`). */
export function formatDevVersion(pkgVersion: string, date: string, sha: string): string | undefined {
  if (!/^\d{8}$/.test(date) || sha.length === 0) return undefined
  return `${pkgVersion}-${date}.${sha}`
}

/** Resolve release (`<ver>` when exact `v<ver>` tag matches) vs dev (`<ver>-<YYYYMMDD>.<sha>`) version. */
export function resolveVersion(
  pkgVersion: string,
  exactTag?: string,
  commitDate?: string,
  shortSha?: string,
): string {
  if (exactTag && exactTag.replace(/^v/, "") === pkgVersion) {
    return pkgVersion
  }
  if (commitDate && shortSha) {
    return formatDevVersion(pkgVersion, commitDate, shortSha) ?? pkgVersion
  }
  return pkgVersion
}

/** Resolve build metadata from `package.json`, local git state, and CI tag env vars. */
export function resolveBuildInfo(rootDir = ROOT, env: NodeJS.ProcessEnv = process.env): BuildInfo {
  const pkg = JSON.parse(readFileSync(join(rootDir, "package.json"), "utf8")) as { version: string }
  const pkgVersion = pkg.version
  const envTag = env.GITHUB_REF_TYPE === "tag" ? env.GITHUB_REF_NAME?.trim() || undefined : undefined
  const exactTag = gitOutput(rootDir, ["describe", "--exact-match", "--tags", "--match", "v[0-9]*"]) ?? envTag
  const commit = gitOutput(rootDir, ["rev-parse", "--short", "HEAD"]) ?? "unknown"
  const dirty = (gitOutput(rootDir, ["status", "--porcelain"]) ?? "") !== ""
  const commitDate =
    exactTag && exactTag.replace(/^v/, "") === pkgVersion
      ? undefined
      : gitOutput(rootDir, ["show", "-s", "--format=%cd", "--date=format-local:%Y%m%d", "HEAD"])

  const version = resolveVersion(pkgVersion, exactTag, commitDate, commit === "unknown" ? undefined : commit)
  return {
    version,
    commit,
    dirty,
    builtAt: new Date().toISOString(),
  }
}

/**
 * Build config for the published `./tui` entry.
 *
 * `packages: "external"` keeps `solid-js` and `@opentui/solid` external so
 * OpenCode's host runtime shares one reactive Solid instance with the plugin.
 */
export function buildOptions(
  entry = "./index.tsx",
  version = resolveBuildInfo().version,
): Parameters<typeof Bun.build>[0] {
  return {
    entrypoints: [entry],
    outdir: "./dist",
    naming: "tui.js",
    target: "bun",
    format: "esm",
    packages: "external",
    define: {
      __PLUGIN_VERSION__: JSON.stringify(version),
    },
    plugins: [createSolidTransformPlugin()],
  }
}

export async function buildTui(
  overrides: Partial<Parameters<typeof Bun.build>[0]> = {},
): Promise<Awaited<ReturnType<typeof Bun.build>> & { buildInfo: BuildInfo }> {
  const buildInfo = resolveBuildInfo()
  const result = await Bun.build({ ...buildOptions("./index.tsx", buildInfo.version), ...overrides })
  if (!result.success) {
    for (const log of result.logs) console.error(log)
    throw new AggregateError(result.logs, "TUI build failed")
  }
  mkdirSync(join(ROOT, "dist"), { recursive: true })
  writeFileSync(join(ROOT, "dist", "build-info.json"), `${JSON.stringify(buildInfo, null, 2)}\n`)
  return Object.assign(result, { buildInfo })
}

if (import.meta.main) {
  const result = await buildTui()
  for (const output of result.outputs) {
    console.log(`${output.path} ${(output.size / 1024).toFixed(1)} KiB (${result.buildInfo.version})`)
  }
}
