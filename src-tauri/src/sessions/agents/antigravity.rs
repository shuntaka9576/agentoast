use agentoast_shared::{db, models::AgentStatus};

use super::{is_numbered_option, AgentDetectionResult};

/// Antigravity CLI mode detection patterns: (substring in status bar, label for frontend).
/// Footer examples (Antigravity CLI v1.5.18):
///   "? for shortcuts                        auto · Gemini 4 Neon · high"
///   "? for shortcuts                        plan · Gemini 4 Neon · high"
///   "? for shortcuts                accept-edits · Gemini 4 Neon · high"
///   "? for shortcuts                               Gemini 4 Neon · high" (default: no label)
const ANTIGRAVITY_MODE_PATTERNS: &[(&str, &str)] = &[
    ("auto \u{00B7} ", "auto"),
    ("plan \u{00B7} ", "plan"),
    ("accept-edits \u{00B7} ", "accept-edits"),
];

struct AntigravityPaneContentInfo {
    has_dialog: bool,            // Permission approval or ask_question dialog
    has_spinner: bool, // Braille spinner line ("⡿  Generating...", "⣻  Running command... 1s")
    has_esc_cancel_footer: bool, // Bottom-left "esc to cancel" (also shown during dialogs!)
    has_running_task: bool, // Background command below the input box
    has_shortcuts_footer: bool, // Bottom-left "? for shortcuts" (prompt available)
    at_prompt: bool,   // Prompt box ">" detected
    agent_modes: Vec<String>, // "auto", "plan", "accept-edits"
}

pub(super) fn detect_antigravity_status(
    db_conn: &Option<db::Connection>,
    pane_id: &str,
    content: Option<&str>,
) -> AgentDetectionResult {
    let info = check_antigravity_pane_content(pane_id, content);

    log::debug!(
        "detect_antigravity_status({}): dialog={} spinner={} esc_cancel={} running_task={} shortcuts={} prompt={} modes={:?}",
        pane_id,
        info.has_dialog,
        info.has_spinner,
        info.has_esc_cancel_footer,
        info.has_running_task,
        info.has_shortcuts_footer,
        info.at_prompt,
        info.agent_modes
    );

    // Priority order:
    // 1. Waiting dialog (permission / ask_question) — MUST come before `esc to cancel`
    //    because Antigravity keeps "esc to cancel" in the bottom-left footer while
    //    a permission or question dialog is open.
    // 2. Running (Braille spinner, `esc to cancel` footer, or background task).
    // 3. Idle / notification-based Waiting at the prompt (`? for shortcuts` or `>`).
    // 4. Fallback to Idle when no signal is present (startup splash, redraw).
    let (status, waiting_reason) = if info.has_dialog {
        (AgentStatus::Waiting, Some("respond".to_string()))
    } else if info.has_spinner || info.has_esc_cancel_footer || info.has_running_task {
        (AgentStatus::Running, None)
    } else if info.has_shortcuts_footer || info.at_prompt {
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
    } else {
        (AgentStatus::Idle, None)
    };

    AgentDetectionResult {
        status,
        waiting_reason,
        agent_modes: info.agent_modes,
        team_role: None,
        team_name: None,
    }
}

fn check_antigravity_pane_content(
    pane_id: &str,
    content: Option<&str>,
) -> AntigravityPaneContentInfo {
    let default = AntigravityPaneContentInfo {
        has_dialog: false,
        has_spinner: false,
        has_esc_cancel_footer: false,
        has_running_task: false,
        has_shortcuts_footer: false,
        at_prompt: false,
        agent_modes: Vec::new(),
    };

    let content = match content {
        Some(c) => c,
        None => {
            log::debug!(
                "check_antigravity_pane_content({}): no content available",
                pane_id
            );
            return default;
        }
    };

    let all_lines: Vec<&str> = content.lines().collect();

    // Last 25 non-empty lines (bottom → up) for active TUI scanning.
    let last_lines: Vec<&str> = all_lines
        .iter()
        .rev()
        .filter(|line| !line.trim().is_empty())
        .take(25)
        .copied()
        .collect();

    if last_lines.is_empty() {
        return default;
    }

    log::debug!(
        "check_antigravity_pane_content({}): last lines (bottom→up, first 5): {:?}",
        pane_id,
        &last_lines[..last_lines.len().min(5)]
    );

    // Footer region: bottom ~5 non-empty lines (handles line wrap on narrow panes).
    let footer_area = &last_lines[..last_lines.len().min(5)];
    let mut has_shortcuts_footer = false;
    let mut has_esc_cancel_footer = false;
    let mut agent_modes: Vec<String> = Vec::new();

    for line in footer_area {
        let trimmed = line.trim();
        if trimmed.starts_with("? for shortcuts") {
            has_shortcuts_footer = true;
        }
        if trimmed.starts_with("esc to cancel") {
            has_esc_cancel_footer = true;
        }
        for &(pattern, label) in ANTIGRAVITY_MODE_PATTERNS {
            if !agent_modes.iter().any(|m| m == label) && trimmed.contains(pattern) {
                agent_modes.push(label.to_string());
            }
        }
    }

    // Background tasks leave "? for shortcuts" visible. Only inspect task rows
    // below the prompt so a previous command in the conversation cannot match.
    let has_running_task = footer_area
        .iter()
        .map(|line| line.trim())
        .take_while(|line| !line.starts_with('>'))
        .any(|line| line.starts_with("● [") && line.contains("] ") && line.ends_with(" running"));

    // Only scan for dialogs and active spinners when the shortcuts footer
    // ("? for shortcuts") is absent; otherwise stale scrollback text above the
    // prompt box could false-positive.
    let mut has_dialog = false;
    let mut has_spinner = false;

    if !has_shortcuts_footer {
        let nav_area = &last_lines[..last_lines.len().min(6)];
        let has_navigate_hint = nav_area
            .iter()
            .any(|line| is_antigravity_dialog_hint(line.trim()));

        let mut has_permission_header = false;
        let mut has_selection_cursor = false;
        let mut numbered_option_count: usize = 0;

        for (idx, line) in last_lines.iter().enumerate() {
            let trimmed = line.trim();
            if !has_permission_header && trimmed.contains("Requesting permission for:") {
                has_permission_header = true;
            }
            if is_antigravity_selection_cursor(trimmed) {
                has_selection_cursor = true;
                numbered_option_count += 1;
            } else if is_numbered_option(trimmed) {
                numbered_option_count += 1;
            }
            // Braille spinner sits just above the input box (within bottom ~12 lines).
            if idx < 12 && !has_spinner && is_braille_spinner_line(trimmed) {
                has_spinner = true;
            }
        }

        let has_selection_dialog = has_selection_cursor && numbered_option_count >= 2;
        has_dialog = has_navigate_hint || has_permission_header || has_selection_dialog;
    }

    let at_prompt = has_shortcuts_footer || is_antigravity_prompt_line(&all_lines);

    AntigravityPaneContentInfo {
        has_dialog,
        has_spinner,
        has_esc_cancel_footer,
        has_running_task,
        has_shortcuts_footer,
        at_prompt,
        agent_modes,
    }
}

/// Dialog navigation hint shown at the bottom of Antigravity permission and question dialogs:
/// - Permission: "↑/↓ Navigate · tab Amend · ctrl+g edit/expand command"
/// - Question:   "↑/↓ Navigate · enter Select · esc Skip"
fn is_antigravity_dialog_hint(line: &str) -> bool {
    line.contains("\u{2191}/\u{2193} Navigate")
}

/// Braille spinner line rendered during thinking / generation / tool execution:
/// - "⡿  Generating..."
/// - "⣻  Running command... 1s"
fn is_braille_spinner_line(line: &str) -> bool {
    let mut chars = line.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    if !('\u{2800}'..='\u{28FF}').contains(&first) {
        return false;
    }
    let rest = chars.as_str();
    rest.starts_with(char::is_whitespace) && !rest.trim().is_empty()
}

/// Check if a line is a selection cursor on a numbered option (e.g. "> 1. Yes, run command").
fn is_antigravity_selection_cursor(line: &str) -> bool {
    let trimmed = line.trim();
    let Some(rest) = trimmed.strip_prefix('>') else {
        return false;
    };
    is_numbered_option(rest.trim_start())
}

/// Check if the bottom area contains an Antigravity `>` prompt line (not a `> N.` cursor).
fn is_antigravity_prompt_line(lines: &[&str]) -> bool {
    const MAX_UNKNOWN_LINES: usize = 3;
    let mut unknown_count = 0;

    for line in lines.iter().rev() {
        let trimmed = line.trim();
        if trimmed.is_empty() || is_separator_line(trimmed) {
            continue;
        }
        if trimmed.starts_with("? for shortcuts") || trimmed.starts_with("esc to cancel") {
            continue;
        }
        if trimmed == ">" || trimmed.starts_with("> ") {
            if is_antigravity_selection_cursor(trimmed) {
                return false;
            }
            return true;
        }
        unknown_count += 1;
        if unknown_count >= MAX_UNKNOWN_LINES {
            return false;
        }
    }
    false
}

fn is_separator_line(line: &str) -> bool {
    !line.is_empty() && line.chars().all(|c| ('\u{2500}'..='\u{257F}').contains(&c))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn idle_auto_mode_with_startup_banner() {
        let content = "\
      ▄▀▀▄        Antigravity CLI 1.5.18
     ▀▀▀▀▀▀       user@example.com (Google AI Pro)
    ▀▀▀▀▀▀▀▀      Gemini 4 Neon (High)
   ▄▀▀    ▀▀▄     ~/repos/agentoast
  ▄▀▀      ▀▀▄

 ┃ Auto is now the default agent mode
 ┃ Press Shift+Tab to switch agent modes, or change Agent Mode in /config.
 ┃ esc to dismiss
────────────────────────────────────────────────────────────────────────
> Auto mode: edits & safe commands auto-approved (shift+tab to cycle)
────────────────────────────────────────────────────────────────────────
? for shortcuts                             auto · Gemini 4 Neon · high";

        let r = detect_antigravity_status(&None, "%54", Some(content));
        assert_eq!(r.status, AgentStatus::Idle);
        assert_eq!(r.waiting_reason, None);
        assert_eq!(r.agent_modes, vec!["auto"]);
    }

    #[test]
    fn idle_plan_mode() {
        let content = "\
────────────────────────────────────────────────────────────────────────
> Plan mode: research & plan only (shift+tab to cycle)
────────────────────────────────────────────────────────────────────────
? for shortcuts                             plan · Gemini 4 Neon · high";

        let r = detect_antigravity_status(&None, "%54", Some(content));
        assert_eq!(r.status, AgentStatus::Idle);
        assert_eq!(r.agent_modes, vec!["plan"]);
    }

    #[test]
    fn idle_accept_edits_mode() {
        let content = "\
────────────────────────────────────────────────────────────────────────
> Accept-edits mode: file edits auto-approved (shift+tab to cycle)
────────────────────────────────────────────────────────────────────────
? for shortcuts                     accept-edits · Gemini 4 Neon · high";

        let r = detect_antigravity_status(&None, "%54", Some(content));
        assert_eq!(r.status, AgentStatus::Idle);
        assert_eq!(r.agent_modes, vec!["accept-edits"]);
    }

    #[test]
    fn idle_default_mode_has_no_mode_label() {
        let content = "\
────────────────────────────────────────────────────────────────────────
>
────────────────────────────────────────────────────────────────────────
? for shortcuts                                    Gemini 4 Neon · high";

        let r = detect_antigravity_status(&None, "%54", Some(content));
        assert_eq!(r.status, AgentStatus::Idle);
        assert!(r.agent_modes.is_empty());
    }

    #[test]
    fn running_generating_spinner() {
        let content = "\
────────────────────────────────────────────────────────────
> Run `sleep 4 && echo hello` with run_command.
⡿  Generating...
────────────────────────────────────────────────────────────────────────
>
────────────────────────────────────────────────────────────────────────
esc to cancel                       accept-edits · Gemini 4 Neon · high";

        let r = detect_antigravity_status(&None, "%54", Some(content));
        assert_eq!(r.status, AgentStatus::Running);
        assert_eq!(r.waiting_reason, None);
        assert_eq!(r.agent_modes, vec!["accept-edits"]);
    }

    #[test]
    fn running_command_spinner() {
        let content = "\
● Running (sleep 4 && echo hello) (ctrl+o to expand)
⣻  Running command... 1s
────────────────────────────────────────────────────────────────────────
>
────────────────────────────────────────────────────────────────────────
esc to cancel                       accept-edits · Gemini 4 Neon · high";

        let r = detect_antigravity_status(&None, "%54", Some(content));
        assert_eq!(r.status, AgentStatus::Running);
        assert_eq!(r.waiting_reason, None);
    }

    #[test]
    fn running_background_task_with_shortcuts_footer() {
        let content = "\
○ Running (gh run watch 49030877968 --exit-...) (ctrl+o to expand)

─────────────────────────────────────────────────────────────────────
>
─────────────────────────────────────────────────────────────────────
  ● [06:52:26] gh run watch 49030877968 --exit-status --in... running
─────────────────────────────────────────────────────────────────────
? for shortcuts      auto · Gemini 4 Neon · high · 1 task(s) · /tasks";

        let r = detect_antigravity_status(&None, "%29", Some(content));
        assert_eq!(r.status, AgentStatus::Running);
        assert_eq!(r.waiting_reason, None);
        assert_eq!(r.agent_modes, vec!["auto"]);
    }

    #[test]
    fn completed_background_task_is_idle_despite_task_count() {
        let content = "\
─────────────────────────────────────────────────────────────────────
>
─────────────────────────────────────────────────────────────────────
  ● [06:52:26] gh run watch 49030877968 completed
─────────────────────────────────────────────────────────────────────
? for shortcuts      auto · Gemini 4 Neon · high · 1 task(s) · /tasks";

        let r = detect_antigravity_status(&None, "%29", Some(content));
        assert_eq!(r.status, AgentStatus::Idle);
    }

    #[test]
    fn stale_running_task_above_prompt_is_idle() {
        let content = "\
  ● [06:52:26] gh run watch 49030877968 running
─────────────────────────────────────────────────────────────────────
>
─────────────────────────────────────────────────────────────────────
? for shortcuts                             auto · Gemini 4 Neon · high";

        let r = detect_antigravity_status(&None, "%29", Some(content));
        assert_eq!(r.status, AgentStatus::Idle);
    }

    #[test]
    fn waiting_permission_dialog_beats_esc_to_cancel() {
        let content = "\
Command
────────────────────────────────────────────────────────────────────────

Requesting permission for:
   sleep 4 && echo hello

Run this command?
> 1. Yes, run command
  2. Yes, and always allow in this conversation for commands that start with 'sleep'
  3. Yes, and always allow for commands that start with 'sleep' (Persist to settings.json)
  4. No, cancel

  ↑/↓ Navigate · tab Amend · ctrl+g edit/expand command
esc to cancel                       accept-edits · Gemini 4 Neon · high";

        let r = detect_antigravity_status(&None, "%54", Some(content));
        assert_eq!(r.status, AgentStatus::Waiting);
        assert_eq!(r.waiting_reason.as_deref(), Some("respond"));
        assert_eq!(r.agent_modes, vec!["accept-edits"]);
    }

    #[test]
    fn waiting_ask_question_dialog_beats_esc_to_cancel() {
        let content = "\
Question
────────────────────────────────────────────────────────────────────────

Question 1/1: Which beverage do you prefer?

> 1. (Recommended) Coffee
  2. Tea
  3. Write-in...

  ↑/↓ Navigate · enter Select · esc Skip
esc to cancel                       accept-edits · Gemini 4 Neon · high";

        let r = detect_antigravity_status(&None, "%54", Some(content));
        assert_eq!(r.status, AgentStatus::Waiting);
        assert_eq!(r.waiting_reason.as_deref(), Some("respond"));
    }

    #[test]
    fn stale_dialog_text_in_scrollback_does_not_override_idle_prompt() {
        let content = "\
Requesting permission for:
   echo old
> 1. Yes, run command
  2. No, cancel
  ↑/↓ Navigate · tab Amend

Done!
────────────────────────────────────────────────────────────────────────
>
────────────────────────────────────────────────────────────────────────
? for shortcuts                             auto · Gemini 4 Neon · high";

        let r = detect_antigravity_status(&None, "%54", Some(content));
        assert_eq!(r.status, AgentStatus::Idle);
        assert_eq!(r.waiting_reason, None);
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
                icon: &agentoast_shared::models::IconType::Antigravity,
                metadata: &std::collections::HashMap::new(),
                repo: "agentoast",
                tmux_pane: "%54",
                terminal_bundle_id: "",
                force_focus: false,
            },
        )
        .unwrap();

        let content = "\
────────────────────────────────────────────────────────────────────────
>
────────────────────────────────────────────────────────────────────────
? for shortcuts                             auto · Gemini 4 Neon · high";

        let r = detect_antigravity_status(&Some(conn), "%54", Some(content));
        assert_eq!(r.status, AgentStatus::Waiting);
        assert_eq!(r.waiting_reason, None);
    }
}
