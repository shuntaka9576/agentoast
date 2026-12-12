use std::collections::HashMap;
use std::str::FromStr;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub enum IconType {
    Agentoast,
    Antigravity,
    ClaudeCode,
    Codex,
    CopilotCli,
    OpenCode,
    Pi,
}

impl IconType {
    pub fn as_str(&self) -> &'static str {
        match self {
            IconType::Agentoast => "agentoast",
            IconType::Antigravity => "antigravity",
            IconType::ClaudeCode => "claude-code",
            IconType::Codex => "codex",
            IconType::CopilotCli => "copilot-cli",
            IconType::OpenCode => "opencode",
            IconType::Pi => "pi",
        }
    }
}

impl FromStr for IconType {
    type Err = String;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s {
            "agentoast" => Ok(IconType::Agentoast),
            "antigravity" => Ok(IconType::Antigravity),
            "claude-code" => Ok(IconType::ClaudeCode),
            "codex" => Ok(IconType::Codex),
            "copilot-cli" => Ok(IconType::CopilotCli),
            "opencode" => Ok(IconType::OpenCode),
            "pi" => Ok(IconType::Pi),
            _ => Err(format!("Invalid icon: {}", s)),
        }
    }
}

impl std::fmt::Display for IconType {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.as_str())
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "lowercase")]
pub enum AgentStatus {
    Running,
    Idle,
    Waiting,
}

impl AgentStatus {
    /// The canonical lowercase string used in config.toml and IPC payloads.
    /// Must stay in lockstep with `#[serde(rename_all = "lowercase")]` above.
    pub fn as_str(self) -> &'static str {
        match self {
            AgentStatus::Running => "running",
            AgentStatus::Idle => "idle",
            AgentStatus::Waiting => "waiting",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Notification {
    pub id: i64,
    pub badge: String,
    pub body: String,
    pub badge_color: String,
    pub icon: String,
    pub metadata: HashMap<String, String>,
    pub repo: String,
    pub tmux_pane: String,
    pub terminal_bundle_id: String,
    pub force_focus: bool,
    pub is_read: bool,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TmuxPane {
    pub pane_id: String,
    pub pane_pid: u32,
    pub session_name: String,
    pub window_name: String,
    pub current_path: String,
    pub is_active: bool,
    pub agent_type: Option<String>,
    pub agent_status: Option<AgentStatus>,
    pub waiting_reason: Option<String>,
    pub agent_modes: Vec<String>,
    pub team_role: Option<String>, // "lead" or "teammate" (Agent Teams)
    pub team_name: Option<String>, // "@agent-alpha" (teammate only)
    pub git_repo_root: Option<String>,
    pub git_branch: Option<String>,
    pub current_command: Option<String>, // tmux #{pane_current_command}
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TmuxPaneGroup {
    pub repo_name: String,
    pub current_path: String,
    pub git_branch: Option<String>,
    pub panes: Vec<TmuxPane>,
}
