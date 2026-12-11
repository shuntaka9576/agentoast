use agentoast_shared::{config, models::IconType};
use serde::Deserialize;

use super::{
    collect_git_metadata, emit_result, insert_notification, truncate_body, HookContext, HookResult,
    NotificationPayload,
};

#[derive(Deserialize)]
struct PiHookData {
    #[serde(rename = "type")]
    event_type: String,
    cwd: Option<String>,
    body: Option<String>,
}

pub fn run(json_arg: &str) -> Result<(), String> {
    let data: PiHookData =
        serde_json::from_str(json_arg).map_err(|e| format!("Failed to parse JSON: {}", e))?;

    let hook_config = config::load_config().notification.agents.pi;

    if !hook_config.events.iter().any(|e| e == &data.event_type) {
        return Ok(());
    }

    let (badge, badge_color) = match data.event_type.as_str() {
        "agent_settled" => ("Stop", "green"),
        "agent_error" => ("Error", "red"),
        "ui_prompt_start" => ("Notification", "blue"),
        _ => ("Notification", "gray"),
    };

    let body = if hook_config.include_body {
        data.body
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
            icon: &IconType::Pi,
            metadata: &metadata,
            repo_name: &repo_name,
            force_focus,
        },
    )
}

pub fn handle(json: &str) {
    let result = match run(json) {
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
