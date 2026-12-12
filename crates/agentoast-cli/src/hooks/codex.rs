use std::io::Read;

use agentoast_shared::{config, models::IconType};
use serde::Deserialize;

use super::{
    collect_git_metadata, emit_result, insert_notification, truncate_body, HookContext, HookResult,
    NotificationPayload,
};

/// Prompt prefixes used by Codex's internal background thread-title generator.
/// Used to ignore spurious legacy `agent-turn-complete` notifications
/// (openai/codex#43384).
const TITLE_GEN_PROMPT_PREFIXES: &[&str] = &[
    "Generate a concise, single-line task title",
    "Generate a concise UI title",
];

/// Payload passed as the last CLI argument by Codex's legacy `config.toml` `notify` hook.
#[derive(Deserialize)]
struct CodexNotifyData {
    #[serde(rename = "type")]
    event_type: String,
    cwd: Option<String>,
    #[serde(rename = "input-messages", default)]
    input_messages: Vec<serde_json::Value>,
    #[serde(rename = "last-assistant-message")]
    last_assistant_message: Option<String>,
}

/// Payload passed on stdin by Codex's `hooks.json` lifecycle hooks (`Stop`, `PermissionRequest`, etc.).
#[derive(Deserialize)]
struct CodexStdinHookData {
    #[serde(default = "default_stop_event")]
    hook_event_name: String,
    cwd: Option<String>,
    last_assistant_message: Option<String>,
    tool_name: Option<String>,
    tool_input: Option<serde_json::Value>,
}

fn default_stop_event() -> String {
    "Stop".to_string()
}

/// Detect spurious `agent-turn-complete` notifications emitted by Codex's
/// background thread-title generation thread (openai/codex#43384).
///
/// Codex disables `hooks.json` hooks for temporary structured requests, but
/// leaves the legacy `config.toml` `notify` command active, emitting payloads
/// whose `last-assistant-message` is `{"title":"..."}`.
fn is_background_title_generation(data: &CodexNotifyData) -> bool {
    let has_title_gen_prompt = data.input_messages.iter().any(|msg| {
        msg.as_str().is_some_and(|s| {
            let trimmed = s.trim_start();
            TITLE_GEN_PROMPT_PREFIXES
                .iter()
                .any(|prefix| trimmed.starts_with(prefix))
        })
    });
    if has_title_gen_prompt {
        return true;
    }

    if let Some(msg) = data.last_assistant_message.as_deref() {
        if is_title_only_json(msg) {
            return true;
        }
    }

    false
}

/// Return true if `msg` is a JSON object whose sole entry is `"title": "<string>"`.
fn is_title_only_json(msg: &str) -> bool {
    let trimmed = msg.trim();
    if !trimmed.starts_with('{') || !trimmed.ends_with('}') {
        return false;
    }
    match serde_json::from_str::<serde_json::Value>(trimmed) {
        Ok(serde_json::Value::Object(map)) => {
            map.len() == 1 && map.get("title").is_some_and(|v| v.is_string())
        }
        _ => false,
    }
}

/// Format a concise notification body for `PermissionRequest` events.
fn format_permission_body(
    tool_name: Option<&str>,
    tool_input: Option<&serde_json::Value>,
) -> String {
    let command = tool_input
        .and_then(|v| v.get("command"))
        .and_then(|c| c.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());

    match (tool_name.filter(|s| !s.is_empty()), command) {
        (Some(tool), Some(cmd)) => truncate_body(&format!("{}: {}", tool, cmd)),
        (Some(tool), None) => truncate_body(tool),
        (None, Some(cmd)) => truncate_body(cmd),
        (None, None) => String::new(),
    }
}

/// Handle Codex legacy `notify` hook payload (passed as a CLI argument).
pub fn run_notify(json_arg: &str) -> Result<(), String> {
    let data: CodexNotifyData =
        serde_json::from_str(json_arg).map_err(|e| format!("Failed to parse JSON: {}", e))?;

    let hook_config = config::load_config().notification.agents.codex;

    if !hook_config.events.iter().any(|e| e == &data.event_type) {
        return Ok(());
    }

    if is_background_title_generation(&data) {
        return Ok(());
    }

    let badge = "Stop";
    let badge_color = "green";
    let body = if hook_config.include_body {
        data.last_assistant_message
            .as_deref()
            .filter(|s| !s.is_empty())
            .map(truncate_body)
            .unwrap_or_default()
    } else {
        String::new()
    };
    let force_focus = hook_config
        .focus_events
        .iter()
        .any(|e| e == &data.event_type);

    let (repo_name, metadata) = collect_git_metadata(data.cwd.as_deref());
    let ctx = HookContext::from_env();

    insert_notification(
        &ctx,
        &NotificationPayload {
            badge,
            body: &body,
            badge_color,
            icon: &IconType::Codex,
            metadata: &metadata,
            repo_name: &repo_name,
            force_focus,
        },
    )
}

/// Handle Codex `hooks.json` lifecycle hook payload (read from stdin).
pub fn run_stdin_with_input(input: &str) -> Result<(), String> {
    let data: CodexStdinHookData =
        serde_json::from_str(input).map_err(|e| format!("Failed to parse JSON: {}", e))?;

    let hook_config = config::load_config().notification.agents.codex;

    if !hook_config
        .events
        .iter()
        .any(|e| e == &data.hook_event_name)
    {
        return Ok(());
    }

    let force_focus = hook_config
        .focus_events
        .iter()
        .any(|e| e == &data.hook_event_name);

    let (badge, badge_color, body) = match data.hook_event_name.as_str() {
        "Stop" => {
            let body = if hook_config.include_body {
                data.last_assistant_message
                    .as_deref()
                    .filter(|s| !s.is_empty())
                    .map(truncate_body)
                    .unwrap_or_default()
            } else {
                String::new()
            };
            ("Stop", "green", body)
        }
        "PermissionRequest" => {
            let body = if hook_config.include_body {
                format_permission_body(data.tool_name.as_deref(), data.tool_input.as_ref())
            } else {
                String::new()
            };
            ("Permission", "blue", body)
        }
        _ => ("Notification", "blue", String::new()),
    };

    let (repo_name, metadata) = collect_git_metadata(data.cwd.as_deref());
    let ctx = HookContext::from_env();

    insert_notification(
        &ctx,
        &NotificationPayload {
            badge,
            body: &body,
            badge_color,
            icon: &IconType::Codex,
            metadata: &metadata,
            repo_name: &repo_name,
            force_focus,
        },
    )
}

pub fn run_stdin() -> Result<(), String> {
    let mut input = String::new();
    std::io::stdin()
        .read_to_string(&mut input)
        .map_err(|e| format!("Failed to read stdin: {}", e))?;
    run_stdin_with_input(&input)
}

/// Dispatch Codex hook handling based on invocation style:
/// - `Some(json)`: legacy `config.toml` `notify` command (prints `HookResult` JSON).
/// - `None`: `hooks.json` command receiving JSON on stdin. Prints `{}` so Codex
///   strict schema validation passes without blocking `Stop` or overriding
///   `PermissionRequest`; errors are logged to stderr.
pub fn handle(json: Option<&str>) {
    match json {
        Some(json_arg) => {
            let result = match run_notify(json_arg) {
                Ok(()) => HookResult {
                    success: true,
                    error: None,
                },
                Err(e) => HookResult {
                    success: false,
                    error: Some(e),
                },
            };
            emit_result(result);
        }
        None => {
            if let Err(e) = run_stdin() {
                eprintln!("agentoast hook codex: {}", e);
            }
            println!("{{}}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_title_only_json() {
        assert!(is_title_only_json(r#"{"title":"テストする"}"#));
        assert!(is_title_only_json(r#"  { "title" : "Fix login bug" }  "#));
        assert!(!is_title_only_json("Task completed successfully"));
        assert!(!is_title_only_json(
            r#"Here is the JSON: {"title":"テストする"}"#
        ));
        assert!(!is_title_only_json(r#"{"title":"a","body":"b"}"#));
        assert!(!is_title_only_json(r#"{"title":123}"#));
        assert!(!is_title_only_json(r#"{}"#));
    }

    #[test]
    fn formats_permission_body() {
        let input = serde_json::json!({ "command": "cargo test" });
        assert_eq!(
            format_permission_body(Some("Bash"), Some(&input)),
            "Bash: cargo test"
        );
        assert_eq!(
            format_permission_body(Some("apply_patch"), None),
            "apply_patch"
        );
        assert_eq!(format_permission_body(None, Some(&input)), "cargo test");
        assert_eq!(format_permission_body(None, None), "");
    }
}
