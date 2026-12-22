import ui from "@opencode/ui"
import type { Target } from "./selection"

type Attachment = {
  uri: string; name: string; path: string; folder: boolean; image?: ImageId; id: number
}

// Encode each component, including literal #, % and ? characters. A Windows
// drive letter belongs in the path, not in the URL's authority.
function fileUri(server: ServerService, path: string) {
  const drive = /^[a-zA-Z]:[\\/]/.test(path)
  const absolute = drive ? path.slice(2).replace(/\\/g, "/") : path
  if (!absolute.startsWith("/") || absolute.startsWith("//")) return null
  const encoded = absolute.split("/").map((part) => server.EncodeUri(part)).join("/")
  return `file://${drive ? "/" + path.slice(0, 2) : ""}${encoded}`
}

export default function createAttachments(ctx: WindowContext, refresh: ScriptSignal) {
  const Servers = ctx.GetService("Servers")
  const Server = ctx.GetService("Server")
  const Sessions = ctx.GetService("Sessions")
  const Dialog = ctx.GetService("Dialog")
  const Workspace = ctx.GetService("Workspace")
  const Images = ctx.GetService("Images")
  const Toast = ctx.GetService("Toast")
  const Menu = ctx.GetService("Menu")
  const files: Record<string, Attachment[]> = {}
  const picking: Record<string, boolean> = {}
  let serial = 0

  function local(target: Target) {
    return Servers.Endpoint(target.server)?.sameMachine ?? (target.server === "local")
  }

  function add(target: Target, paths: string[], folder: boolean, fromWorkspace = false) {
    if (!target.active() || !paths.length) return
    if (!fromWorkspace && !local(target)) {
      Toast.Error("Can’t attach a local path to a remote session", "Use + to search the remote workspace.")
      return
    }
    const root = Sessions.Routed()?.directory
    const list = files[target.owner] ?? []
    for (const path of paths) {
      const uri = fileUri(Server, path)
      if (!uri) {
        Toast.Error("Unsupported file path", path)
        continue
      }
      if (list.some((f) => f.uri === uri)) continue
      const name = path.split(/[/\\]/).filter(Boolean).pop() || path
      const file: Attachment = { name, uri, path, folder, id: ++serial }
      if (!folder && root && local(target) && path.startsWith(`${root}/`) && /\.(png|jpe?g|gif|webp)$/i.test(name)) {
        file.image = Images.LoadWorkspace(path.slice(root.length + 1), { maxSize: 192 }) ?? undefined
      }
      list.push(file)
    }
    if (list.length) files[target.owner] = list
    refresh.Fire()
  }

  function remove(owner: string, sent: Attachment[]) {
    const remaining: Attachment[] = []
    for (const file of files[owner] ?? []) {
      if (!sent.includes(file)) remaining.push(file)
      else if (file.image != null) Images.Release(file.image)
    }
    if (remaining.length) files[owner] = remaining
    else delete files[owner]
    refresh.Fire()
  }

  function carry(owner: string, next: string) {
    if (files[owner]) files[next] = files[owner]
    delete files[owner]
  }

  async function search(target: Target) {
    const query = await Dialog.PromptAsync({
      title: "Search workspace", body: target.directory, placeholder: "File or folder name", confirmLabel: "Search",
    })
    if (query == null || !target.active()) return
    const result = await Server.RequestAsync("GET", `/api/fs/find?query=${Server.EncodeUri(query)}&limit=80`, undefined, {
      server: target.server, directory: target.directory,
    })
    if (!target.active()) return
    const entries: { path: string; type: string }[] = result.json?.data ?? []
    if (!result.ok || !entries.length) {
      Toast.Error(result.ok ? "No matching files or folders" : "Couldn’t search workspace", result.error)
      return
    }
    const path = await Dialog.SelectAsync({
      title: "Attach from workspace", placeholder: "Filter results…",
      options: entries.map((item) => ({ value: item.path, label: item.path, description: item.type })),
    })
    const entry = entries.find((item) => item.path === path)
    if (!path || !entry || path.split(/[/\\]/).includes("..")) return
    const full = `${target.directory.replace(/[/\\]$/, "")}/${path}`
    add(target, [full], entry.type === "directory", true)
  }

  async function pick(target: Target, agent: string, chooseAgent: () => Promise<void>, direct = false) {
    const owner = target.owner
    if (picking[owner] || !target.active()) return
    picking[owner] = true
    try {
      const items: MenuEntry[] = []
      if (local(target)) {
        items.push({ id: "files", title: "Attach files", keys: "mod+u" }, { id: "folder", title: "Attach folder" })
      }
      items.push({ id: "workspace", title: "Search workspace…" }, { kind: "separator" },
        { id: "agent", title: "Choose agent", detail: agent })
      const action = direct ? items[0].id : await Menu.OpenAsync({
        anchorKey: `add-${target.slot}`, label: "Add", side: "top", minWidth: 180, items,
      })
      if (!target.active()) return
      if (action === "files") {
        const paths = await Workspace.PickFileAsync({ title: "Attach files", multiple: true })
        if (paths) add(target, paths, false)
      } else if (action === "folder") {
        const path = await Workspace.PickDirectoryAsync({ title: "Attach folder" })
        if (path) add(target, [path], true)
      } else if (action === "workspace") await search(target)
      else if (action === "agent") await chooseAgent()
    } catch (error) {
      Toast.Error("Couldn’t add attachment", String(error))
    } finally {
      delete picking[owner]
      refresh.Fire()
    }
  }

  function fileCard(name: string, folder: boolean) {
    const ext = name.includes(".") ? name.split(".").pop()?.toUpperCase() : ""
    const subtitle = folder ? "Folder" : ext ? `${ext} file` : "File"
    return ui.row({
      w: 160, minW: 0, shrink: true, pad: 8, gap: 6, radius: 6, fill: "surface-2",
      border: "border-weak", align: "center", help: name,
    }, [
      ui.icon(folder ? "folder" : `file:${name}`, { size: 16, color: "icon-weak" }),
      ui.col({ minW: 0, shrink: true }, [
        ui.text(name, { size: 11, weight: "medium", lineHeight: 14, truncate: true, color: "text-chrome" }),
        ui.text(subtitle, { size: 11, lineHeight: 14, truncate: true, color: "text-muted" }),
      ]),
    ])
  }

  function tray(target: Target) {
    const { owner, slot } = target
    const list = files[owner] ?? []
    if (!list.length) return null
    return ui.row({
      key: `attachments-${slot}`, scrollX: true, minW: 0, w: "full", gap: 8, pad: 8, align: "center",
    }, list.map((file) => {
      const image = file.image != null && Images.State(file.image).status !== "failed" ? file.image : undefined
      const card = image != null
        ? ui.image({ image, w: 78, h: 52, fit: "cover", radius: 6, placeholder: "surface-2", label: file.name })
        : fileCard(file.name, file.folder)
      return ui.box({ key: `attachment-${file.id}`, hoverGroup: true, help: file.path }, [
        card,
        ui.box({
          key: `remove-${file.id}`, pin: { right: -4, top: -4 }, w: 16, h: 16, radius: 8,
          center: true, fill: "surface-inverse", role: "button", label: `Remove ${file.name}`, revealOnHover: true,
          onPress: () => remove(owner, [file]),
        }, [ui.icon("xmark-small", { size: 12, color: "bg-base" })]),
      ])
    }))
  }

  return {
    pick, tray, remove, carry, fileCard,
    drop: (target: Target, paths: string[]) => add(target, paths, false),
    has: (owner: string) => !!files[owner]?.length || !!picking[owner],
    snapshot: (owner: string) => files[owner]?.slice() ?? [],
    version: (owner: string) => (files[owner] ?? []).map((f) =>
      `${f.id}:${f.image != null ? Images.State(f.image).status : ""}`).join(","),
  }
}
