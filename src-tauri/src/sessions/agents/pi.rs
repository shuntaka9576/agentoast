use agentoast_shared::{db, models::AgentStatus};

use super::AgentDetectionResult;

struct PiPaneContentInfo {
    has_dialog: bool, // ExtensionSelector / TrustSelector / ExtensionInput / ExtensionEditor
    is_running: bool, // Braille spinner ("⠋ Working...", "── ⠋ Working... ──") or cancel-hint loader
}

pub(super) fn detect_pi_status(
    db_conn: &Option<db::Connection>,
    pane_id: &str,
    content: Option<&str>,
) -> AgentDetectionResult {
    let info = check_pi_pane_content(pane_id, content);

    log::debug!(
        "detect_pi_status({}): dialog={} running={}",
        pane_id,
        info.has_dialog,
        info.is_running
    );

    let (status, waiting_reason) = if info.has_dialog {
        (AgentStatus::Waiting, Some("respond".to_string()))
    } else if info.is_running {
        (AgentStatus::Running, None)
    } else {
        let has_recent_notif = db_conn.as_ref().is_some_and(|conn| {
            matches!(
                db::get_latest_notification_by_pane(conn, pane_id),
                Ok(Some(_))
            )
        });
        if has_recent_notif {
            (AgentStatus::Waiting, None)
        } else {
            (AgentStatus::Idle, None)
        }
    };

    AgentDetectionResult {
        status,
        waiting_reason,
        agent_modes: Vec::new(),
        team_role: None,
        team_name: None,
    }
}

fn check_pi_pane_content(pane_id: &str, content: Option<&str>) -> PiPaneContentInfo {
    let default = PiPaneContentInfo {
        has_dialog: false,
        is_running: false,
    };

    let content = match content {
        Some(c) => c,
        None => {
            log::debug!("check_pi_pane_content({}): no content available", pane_id);
            return default;
        }
    };

    // Scan bottom ~15 non-empty lines (active editor / status / dialog region).
    let last_lines: Vec<&str> = content
        .lines()
        .rev()
        .filter(|line| !line.trim().is_empty())
        .take(15)
        .collect();

    if last_lines.is_empty() {
        return default;
    }

    log::debug!(
        "check_pi_pane_content({}): last lines (bottom→up, first 5): {:?}",
        pane_id,
        &last_lines[..last_lines.len().min(5)]
    );

    let mut has_dialog = false;
    let mut is_running = false;

    for (idx, line) in last_lines.iter().enumerate() {
        let trimmed = line.trim();

        if !has_dialog && is_pi_dialog_hint(trimmed) {
            log::debug!(
                "check_pi_pane_content({}): dialog hint detected: {:?}",
                pane_id,
                trimmed
            );
            has_dialog = true;
        }

        // Status indicator sits right above the editor box or embedded in its
        // top border (within bottom ~10 non-empty lines).
        if idx < 10 && !is_running && is_pi_running_line(trimmed) {
            log::debug!(
                "check_pi_pane_content({}): running detected: {:?}",
                pane_id,
                trimmed
            );
            is_running = true;
        }
    }

    PiPaneContentInfo {
        has_dialog,
        is_running,
    }
}

/// Built-in Pi interactive dialog footers (`pi-coding-agent`):
/// - ExtensionSelectorComponent: "↑↓ navigate  enter select  escape/ctrl+c cancel"
/// - TrustSelectorComponent:     "↑↓ navigate  enter save  escape/ctrl+c cancel"
/// - ExtensionInputComponent:    "enter submit  escape/ctrl+c cancel"
/// - ExtensionEditorComponent:   "enter submit  shift+enter/ctrl+j newline  escape/ctrl+c cancel  ..."
fn is_pi_dialog_hint(line: &str) -> bool {
    let has_cancel = line.contains("cancel")
        && (line.contains("escape") || line.contains("esc ") || line.contains("ctrl+c"));
    if !has_cancel {
        return false;
    }
    (line.contains("\u{2191}\u{2193} navigate")
        && (line.contains("select") || line.contains("save")))
        || line.contains("enter submit")
}

/// Pi running indicator (`Loader` / `StatusIndicator` / `CustomEditor::renderTopBorder`):
/// - Standard loader: "⠋ Working..."
/// - Embedded in top border: "── ⠋ Working... ──────────────────────"
/// - Built-in cancel loaders: "Retrying (1/3) in 4s... (escape to cancel)",
///   "Compacting context... (escape to cancel)",
///   "Auto-compacting... (escape to cancel)",
///   "Summarizing branch... (escape to cancel)"
fn is_pi_running_line(line: &str) -> bool {
    if is_braille_spinner_text(line) {
        return true;
    }
    // Embedded working status inside editor top border: "── ⠋ Working... ────"
    if line.starts_with("\u{2500}\u{2500}") {
        let inner = line.trim_start_matches('\u{2500}').trim_start();
        if is_braille_spinner_text(inner) {
            return true;
        }
    }
    // Non-spinner fallback for built-in loaders (e.g. when extension sets frames: [])
    (line.contains("(escape to cancel)") || line.contains("(esc to cancel)"))
        && (line.contains("Retrying (")
            || line.contains("Compacting context")
            || line.contains("Auto-compacting")
            || line.contains("Summarizing branch"))
}

fn is_braille_spinner_text(s: &str) -> bool {
    let mut chars = s.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    if !('\u{2800}'..='\u{28FF}').contains(&first) {
        return false;
    }
    let rest = chars.as_str();
    rest.starts_with(char::is_whitespace) && !rest.trim().is_empty()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn idle_default_and_vim_mode_footer() {
        let content = "\
 ▀▀█  v1.9.1
 █▀ █ escape interrupt · ctrl+c/ctrl+d clear/exit · / commands · ! bash · ctrl+o more
 Press ctrl+o to show full startup help.

 unknown | think:off | dir dotfiles | ⎇ main *1 | ◫ 0/0 (0.0%) AC
─────────────────────────────────────────────────────────────────────

───────────────────────────────────────────────────────────── INSERT";

        let r = detect_pi_status(&None, "%51", Some(content));
        assert_eq!(r.status, AgentStatus::Idle);
        assert_eq!(r.waiting_reason, None);
    }

    #[test]
    fn running_standard_loader() {
        let content = "\
⠋ Working...
─────────────────────────────────────────────────────────────────────

─────────────────────────────────────────────────────────────────────
~/repos/agentoast (main)                                claude-sonnet";

        let r = detect_pi_status(&None, "%51", Some(content));
        assert_eq!(r.status, AgentStatus::Running);
        assert_eq!(r.waiting_reason, None);
    }

    #[test]
    fn running_embedded_in_top_border() {
        let content = "\
── ⠙ Working... ─────────────────────────────────────────────────────

───────────────────────────────────────────────────────────── NORMAL";

        let r = detect_pi_status(&None, "%51", Some(content));
        assert_eq!(r.status, AgentStatus::Running);
        assert_eq!(r.waiting_reason, None);
    }

    #[test]
    fn running_compacting_without_spinner_frames() {
        let content = "\
Auto-compacting... (escape to cancel)
─────────────────────────────────────────────────────────────────────

─────────────────────────────────────────────────────────────────────";

        let r = detect_pi_status(&None, "%51", Some(content));
        assert_eq!(r.status, AgentStatus::Running);
    }

    #[test]
    fn waiting_extension_selector_dialog() {
        let content = "\
─────────────────────────────────────────────────────────────────────

Allow rm -rf?

→ Yes
  No

↑↓ navigate  enter select  escape/ctrl+c cancel

─────────────────────────────────────────────────────────────────────";

        let r = detect_pi_status(&None, "%51", Some(content));
        assert_eq!(r.status, AgentStatus::Waiting);
        assert_eq!(r.waiting_reason.as_deref(), Some("respond"));
    }

    #[test]
    fn waiting_trust_selector_dialog() {
        let content = "\
─────────────────────────────────────────────────────────────────────

Project trust
/Users/me/repo

→ ✓ Trust project
  Keep untrusted

↑↓ navigate  enter save  escape/ctrl+c cancel

─────────────────────────────────────────────────────────────────────";

        let r = detect_pi_status(&None, "%51", Some(content));
        assert_eq!(r.status, AgentStatus::Waiting);
        assert_eq!(r.waiting_reason.as_deref(), Some("respond"));
    }

    #[test]
    fn waiting_extension_input_dialog() {
        let content = "\
─────────────────────────────────────────────────────────────────────

Enter API key

>

enter submit  escape/ctrl+c cancel

─────────────────────────────────────────────────────────────────────";

        let r = detect_pi_status(&None, "%51", Some(content));
        assert_eq!(r.status, AgentStatus::Waiting);
        assert_eq!(r.waiting_reason.as_deref(), Some("respond"));
    }

    #[test]
    fn idle_with_db_notification_becomes_waiting() {
        let dir = tempfile::tempdir().unwrap();
        let conn = db::open(&dir.path().join("test.db")).unwrap();
        db::insert_notification(
            &conn,
            &db::NotificationInput {
                badge: "Stop",
                body: "Done",
                badge_color: "green",
                icon: &agentoast_shared::models::IconType::Pi,
                metadata: &std::collections::HashMap::new(),
                repo: "dotfiles",
                tmux_pane: "%51",
                terminal_bundle_id: "",
                force_focus: false,
            },
        )
        .unwrap();

        let content = "\
─────────────────────────────────────────────────────────────────────

───────────────────────────────────────────────────────────── NORMAL";

        let r = detect_pi_status(&Some(conn), "%51", Some(content));
        assert_eq!(r.status, AgentStatus::Waiting);
        assert_eq!(r.waiting_reason, None);
    }
}
