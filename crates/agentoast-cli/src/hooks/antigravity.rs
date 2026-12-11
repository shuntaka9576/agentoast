use std::io::Read;

use agentoast_shared::{config, models::IconType};
use serde::Deserialize;

use super::{
    collect_git_metadata, insert_notification, truncate_body, HookContext, NotificationPayload,
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AntigravityHookData {
    #[serde(default = "default_stop_event")]
    hook_event_name: String,
    cwd: Option<String>,
    termination_reason: Option<String>,
    error: Option<String>,
}

fn default_stop_event() -> String {
    "Stop".to_string()
}

pub fn run_with_input(input: &str) -> Result<(), String> {
    let data: AntigravityHookData =
        serde_json::from_str(input).map_err(|e| format!("Failed to parse JSON: {}", e))?;

    let hook_config = config::load_config().notification.agents.antigravity;

    if !hook_config
        .events
        .iter()
        .any(|e| e == &data.hook_event_name)
    {
        return Ok(());
    }

    // Do not notify when the user manually cancelled the run (e.g. Esc).
    if data.termination_reason.as_deref() == Some("USER_CANCELED") {
        return Ok(());
    }

    let force_focus = hook_config
        .focus_events
        .iter()
        .any(|e| e == &data.hook_event_name);

    let (badge, badge_color, body) = match data.termination_reason.as_deref() {
        Some("ERROR") => {
            let body = if hook_config.include_body {
                data.error
                    .as_deref()
                    .filter(|s| !s.is_empty())
                    .map(truncate_body)
                    .unwrap_or_default()
            } else {
                String::new()
            };
            ("Error", "red", body)
        }
        _ => ("Stop", "green", String::new()),
    };

    let (repo_name, metadata) = collect_git_metadata(data.cwd.as_deref());
    let ctx = HookContext::from_env();

    insert_notification(
        &ctx,
        &NotificationPayload {
            badge,
            body: &body,
            badge_color,
            icon: &IconType::Antigravity,
            metadata: &metadata,
            repo_name: &repo_name,
            force_focus,
        },
    )
}

pub fn run() -> Result<(), String> {
    let mut input = String::new();
    std::io::stdin()
        .read_to_string(&mut input)
        .map_err(|e| format!("Failed to read stdin: {}", e))?;
    run_with_input(&input)
}

/// Antigravity CLI expects a valid JSON object matching the event's JSON
/// schema on stdout (`{}` allows `Stop` to proceed without blocking). Errors
/// are logged to stderr so a notification failure never blocks the agent loop.
pub fn handle() {
    if let Err(e) = run() {
        eprintln!("agentoast hook antigravity: {}", e);
    }
    println!("{{}}");
}
