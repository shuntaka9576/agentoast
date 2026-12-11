//! In-process replacement for `/bin/ps -eo pid,ppid,comm`.
//!
//! The session poller needs the full pid → (ppid, command) table every cycle
//! to find agent processes under each tmux pane. Spawning `ps` costs a
//! fork+exec per cycle; sysinfo reads the same data straight from
//! `sysctl(KERN_PROC_ALL)` + `proc_pidpath` (no privileges needed for
//! same-user processes — which is all the agent panes are).
//!
//! `Process::exe()` yields the resolved executable path, where `ps comm`
//! showed the exec-time argv path. Both forms satisfy `detect_agent`: the
//! basename match covers symlink invocations (`claude`) and the
//! `/claude/versions/` substring match covers resolved install paths.

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

use agentoast_shared::agent_detect::ProcessTree;
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

/// Script runtimes whose `exe()` resolves to the runtime binary (e.g. `node`)
/// even when the script overrides `process.title` / `argv[0]` (e.g. `pi`).
/// We refresh `cmd` only for these few PIDs so we don't pay an extra `argv`
/// syscall for every process on the system.
const SCRIPT_RUNTIMES: &[&str] = &["node", "bun", "deno"];

/// Reused across cycles so the process map isn't reallocated every 2s.
static SYSTEM: OnceLock<Option<Mutex<System>>> = OnceLock::new();

pub(crate) fn build_process_tree() -> ProcessTree {
    let Some(system) = SYSTEM.get_or_init(|| match System::new() {
        Ok(sys) => Some(Mutex::new(sys)),
        Err(e) => {
            log::warn!(
                "process_tree: sysinfo System::new() failed ({}), falling back to /bin/ps",
                e
            );
            None
        }
    }) else {
        return agentoast_shared::agent_detect::build_process_tree();
    };
    let mut sys = match system.lock() {
        Ok(g) => g,
        Err(e) => e.into_inner(),
    };
    sys.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing().with_exe(UpdateKind::Always),
    );

    let runtime_pids: Vec<Pid> = sys
        .processes()
        .iter()
        .filter_map(|(&pid, process)| {
            let exe_basename = process
                .exe()
                .and_then(|p| p.file_name())
                .and_then(|s| s.to_str())?;
            SCRIPT_RUNTIMES.contains(&exe_basename).then_some(pid)
        })
        .collect();
    if !runtime_pids.is_empty() {
        sys.refresh_processes_specifics(
            ProcessesToUpdate::Some(&runtime_pids),
            false,
            ProcessRefreshKind::nothing().with_cmd(UpdateKind::Always),
        );
    }

    let mut children: HashMap<u32, Vec<u32>> = HashMap::new();
    let mut commands: HashMap<u32, String> = HashMap::new();
    let mut alt_commands: HashMap<u32, String> = HashMap::new();
    for (pid, process) in sys.processes() {
        let comm = process
            .exe()
            .map(|p| p.to_string_lossy().into_owned())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| process.name().to_string_lossy().into_owned());
        if comm.is_empty() {
            continue;
        }
        let pid_u32 = pid.as_u32();
        let ppid = process.parent().map(|p| p.as_u32()).unwrap_or(0);
        children.entry(ppid).or_default().push(pid_u32);

        if let Some(argv0) = process.cmd().first() {
            let trimmed = argv0.to_string_lossy().trim().to_string();
            if !trimmed.is_empty() && trimmed != comm {
                alt_commands.insert(pid_u32, trimmed);
            }
        }
        commands.insert(pid_u32, comm);
    }

    if commands.is_empty() {
        // Defensive fallback: an empty table would make every pane look
        // agent-less, so fall back to the ps-based scan rather than lie.
        log::warn!("process_tree: sysinfo returned no processes, falling back to /bin/ps");
        return agentoast_shared::agent_detect::build_process_tree();
    }

    ProcessTree::from_maps_with_alt(children, commands, alt_commands)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sees_own_process_with_parent() {
        let tree = build_process_tree();
        // The test binary itself must be present under its parent.
        let me = std::process::id();
        let parent = std::os::unix::process::parent_id();
        assert!(tree.process_count() > 10);
        let children = tree.children_of(parent);
        assert!(
            children.contains(&me),
            "own pid {} not found under parent {}",
            me,
            parent
        );
    }
}
