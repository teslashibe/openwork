//! Desktop `Process` service adapter over `opencode_plugin_runtime::process::service`.

use std::rc::Rc;

use super::{Data, HostCtx, JsResult, JsVal, Val};
use crate::plugin_host::cx;
use crate::plugin_host::plugin::Half;
use crate::plugin_host::vm::Vmx;

/// Installs the desktop process resolver once so plugin child processes resolve bare `"opencode"`
/// through `servers::sidecar` (bundled/staged CLI + service env) and inherit the user's Unix
/// login-shell environment on GUI launches.
#[cfg(not(target_arch = "wasm32"))]
pub fn init_resolver() {
    opencode_plugin_runtime::process::set_resolver(resolve_program);
}

#[cfg(target_arch = "wasm32")]
pub fn init_resolver() {}

#[cfg(not(target_arch = "wasm32"))]
fn resolve_program(program: &str) -> Option<opencode_plugin_runtime::process::Resolved> {
    #[cfg(windows)]
    if matches!(program, "openwork-memory" | "openwork-python") {
        let root = std::env::current_exe().expect("installed executable").parent().expect("application directory").to_owned();
        let mut args = vec!["-X".into(), "utf8".into(), "-B".into()];
        if program == "openwork-memory" {
            args.push("-I".into());
            args.push(root.join("openwork-bundled/openwork-memory/manage.py").to_string_lossy().into_owned());
        }
        return Some(opencode_plugin_runtime::process::Resolved {
            program: root.join("python/python.exe").to_string_lossy().into_owned(),
            prefix_args: args,
            base_env: None,
        });
    }
    #[cfg(not(windows))]
    if program == "openwork-python" {
        let base_env: Option<Vec<(String, String)>> = crate::servers::sidecar::login_env().map(|env| env.into_iter().collect());
        // A Linux package has no fixed place on disk (an AppImage mounts somewhere new on every
        // start), so the scripts are told where this build's files and executable are.
        #[cfg(target_os = "linux")]
        let base_env = linux_env(base_env);
        return Some(opencode_plugin_runtime::process::Resolved {
            program: "python3".into(),
            prefix_args: Vec::new(),
            base_env,
        });
    }
    // Resolve the helper beside this executable, including when the app was moved.
    // Never search PATH for the helper or take its location from a project.
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    if program == "openwork-memory" {
        #[cfg(target_os = "macos")]
        let bundled = std::env::current_exe().ok().and_then(|exe| Some(exe.parent()?.parent()?.join("Resources/openwork-bundled")));
        #[cfg(target_os = "linux")]
        let bundled = linux_bundled();
        let script = bundled.map(|dir| dir.join("openwork-memory/manage.py")).unwrap_or_default();
        return Some(opencode_plugin_runtime::process::Resolved {
            program: "python3".into(),
            prefix_args: vec!["-I".into(), script.to_string_lossy().into_owned()],
            base_env: crate::servers::sidecar::login_env().map(|env| env.into_iter().collect()),
        });
    }
    if is_bare_opencode(program) {
        let (command, env) = crate::servers::sidecar::resolve_cli_command();
        let (resolved_program, prefix_args) = match command {
            Some(mut argv) if !argv.is_empty() => {
                let first = argv.remove(0);
                (first, argv)
            }
            _ => (program.to_owned(), Vec::new()),
        };
        return Some(opencode_plugin_runtime::process::Resolved {
            program: resolved_program,
            prefix_args,
            base_env: Some(env.into_iter().collect()),
        });
    }
    #[cfg(windows)]
    if let Some(resolved) = resolve_wsl(program).or_else(|| resolve_ssh(program)) {
        return Some(opencode_plugin_runtime::process::Resolved {
            program: resolved,
            prefix_args: Vec::new(),
            base_env: None,
        });
    }
    let env = crate::servers::sidecar::login_env()?;
    Some(opencode_plugin_runtime::process::Resolved {
        program: program.to_owned(),
        prefix_args: Vec::new(),
        base_env: Some(env.into_iter().collect()),
    })
}

/// The Linux package's copy of Camp's agents, skills and memory tool: `share/<executable name>/
/// openwork-bundled` beside `bin`, where the bundled CLI also is (`sidecar::cli`).
#[cfg(target_os = "linux")]
fn linux_bundled() -> Option<std::path::PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?.parent()?.join("share").join(exe.file_stem()?).join("openwork-bundled");
    dir.is_dir().then_some(dir)
}

/// `base_env` (or this process's own environment when there is none) with the two things a
/// Camp script cannot find by itself on Linux: the bundled files, and the command that starts
/// this app again. For an AppImage that is the AppImage file, since the mounted executable is
/// gone once the app quits.
#[cfg(target_os = "linux")]
fn linux_env(base_env: Option<Vec<(String, String)>>) -> Option<Vec<(String, String)>> {
    let app = std::env::var_os("APPIMAGE")
        .map(std::path::PathBuf::from)
        .filter(|path| path.is_file())
        .or_else(|| std::env::current_exe().ok());
    let set = [
        ("SMORE_OPENWORK_BUNDLED_DIR", linux_bundled()),
        ("SMORE_OPENWORK_APP", app),
    ];
    if set.iter().all(|(_, path)| path.is_none()) {
        return base_env;
    }
    let mut env = base_env.unwrap_or_else(|| {
        std::env::vars_os().filter_map(|(key, value)| Some((key.into_string().ok()?, value.into_string().ok()?))).collect()
    });
    for (key, path) in set {
        let Some(path) = path else { continue };
        env.retain(|(name, _)| name != key);
        env.push((key.to_owned(), path.to_string_lossy().into_owned()));
    }
    Some(env)
}

#[cfg(windows)]
fn resolve_wsl(program: &str) -> Option<String> {
    if !(program.eq_ignore_ascii_case("wsl.exe") || program.eq_ignore_ascii_case("wsl")) {
        return None;
    }
    let root = std::env::var_os("SystemRoot").or_else(|| std::env::var_os("windir"))?;
    let candidate = std::path::PathBuf::from(root).join("System32").join("wsl.exe");
    candidate.is_file().then(|| candidate.to_string_lossy().into_owned())
}

#[cfg(windows)]
fn resolve_ssh(program: &str) -> Option<String> {
    if !(program.eq_ignore_ascii_case("ssh.exe") || program.eq_ignore_ascii_case("ssh")) {
        return None;
    }
    let root = std::env::var_os("SystemRoot").or_else(|| std::env::var_os("windir"))?;
    let candidate = std::path::PathBuf::from(root)
        .join("System32")
        .join("OpenSSH")
        .join("ssh.exe");
    candidate.is_file().then(|| candidate.to_string_lossy().into_owned())
}

#[cfg(not(target_arch = "wasm32"))]
fn is_bare_opencode(program: &str) -> bool {
    #[cfg(windows)]
    {
        program.eq_ignore_ascii_case("opencode") || program.eq_ignore_ascii_case("opencode.exe")
    }
    #[cfg(not(windows))]
    {
        program == "opencode"
    }
}

pub fn build(ctx: &mut HostCtx<'_>, vmx: &Rc<Vmx>, obj: Val) -> JsResult<()> {
    init_resolver();
    let v_vm = vmx.clone();
    opencode_plugin_runtime::process::service::build(
        ctx,
        obj,
        super::spec_half(vmx.half.kind),
        vmx.half.procs.clone(),
        move || v_vm.vm.get(),
        vmx.script_signal.clone(),
        || cx::with_app(|app| app.plugins.waker.clone()).flatten(),
    )
}

pub fn drain(half: &Half, vm: u64) -> Vec<(JsVal, Data)> {
    half.procs.drain(vm)
}

pub fn drain_bounded(half: &Half, vm: u64, limit: Option<usize>) -> (Vec<(JsVal, Data)>, bool) {
    half.procs.drain_bounded(vm, limit)
}

pub fn reap(half: &Half, keep_vm: Option<u64>) {
    half.procs.reap(keep_vm);
}
