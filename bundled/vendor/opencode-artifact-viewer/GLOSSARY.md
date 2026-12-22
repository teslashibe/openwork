# OpenCode Artifacts

A TUI artifact browsing and review plugin for OpenCode v2 sessions.

## Language

**Artifact**:
A durable deliverable (document, diagram, HTML page, or scratch file) published to a **Session** or **Project** and listed through OpenCode's artifacts API.
_Avoid_: Output, attachment, file

**Artifact Group**:
A named collection of **Artifacts** sharing the same provider or category (for example, primary deliverables vs. scratch files), rendered as a collapsible branch in the artifact tree.
_Avoid_: Folder, bucket, namespace

**Artifact Entry**:
One file inside an **Artifact**'s file map. A single-file **Artifact** has one **Artifact Entry**; a multi-file **Artifact** has a tree of **Artifact Entries**.
_Avoid_: Subfile, blob, item

**Artifact Sidebar**:
The compact, foldable **Artifact** tree mounted in OpenCode's right sidebar alongside other session widgets; hidden when no **Artifacts** exist in the active **Session Scope**.
_Avoid_: Drawer, left nav

**Viewer Panel**:
The fullscreen reading surface that displays the selected **Artifact Entry** alongside a collapsible **Artifact** tree on the right, and hosts review actions.
_Avoid_: Modal, popup, tab

**External Reviewer**:
An optional external tool (such as `plannotator`, `$EDITOR`, or a browser) invoked on a **Viewer Panel** selection to inspect or annotate an **Artifact** and optionally return **Review Feedback**.
_Avoid_: Hook, bridge, launcher

**Review Feedback**:
Structured annotations or change requests returned by an **External Reviewer** and routed back to the active **Session**.
_Avoid_: Diff, reply, comment dump

**Session Scope**:
The active filter shared by the **Artifact Sidebar** and **Viewer Panel**: either **Current Session** (the root session of the active tab, including subagents) or **All Project Artifacts**.
_Avoid_: Workspace filter, global mode
