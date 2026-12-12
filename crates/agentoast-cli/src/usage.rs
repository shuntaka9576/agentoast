//! On-demand quotas through the public CLIs. Authentication stays with each CLI.
use std::env;
use std::io;
use std::path::PathBuf;
use std::process::Stdio;
use std::time::{Duration, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::time::timeout;

#[derive(Clone, Copy, Debug, clap::ValueEnum, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    Codex,
    Agy,
}

#[derive(Serialize)]
pub struct Usage {
    provider: Provider,
    limits: Vec<Limit>,
    error: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Limit {
    group: String,
    window: String,
    remaining_percent: u8,
    resets_at: Option<String>,
}

impl Provider {
    fn name(self) -> &'static str {
        match self {
            Self::Codex => "codex",
            Self::Agy => "agy",
        }
    }

    pub async fn fetch(self) -> Usage {
        let result = timeout(Duration::from_secs(20), async {
            match self {
                Self::Codex => codex().await,
                Self::Agy => agy().await,
            }
        })
        .await;
        let error = match result {
            Ok(Ok(limits)) if !limits.is_empty() => {
                return Usage {
                    provider: self,
                    limits,
                    error: None,
                }
            }
            Ok(Ok(_)) => "No percentage quotas available for this account.".into(),
            Ok(Err(e)) if e.kind() == io::ErrorKind::NotFound => format!(
                "{} not found. Check your installation and PATH.",
                self.name()
            ),
            Ok(Err(e)) => e.to_string(),
            Err(_) => "Quota check timed out.".into(),
        };
        Usage {
            provider: self,
            limits: vec![],
            error: Some(error),
        }
    }
}

// Finder-launched apps don't inherit the shell PATH. Include common install
// locations for the CLIs and their interpreters without sourcing shell scripts.
fn command(provider: Provider) -> Command {
    let mut cmd = Command::new(provider.name());
    let mut dirs: Vec<_> = env::split_paths(&env::var_os("PATH").unwrap_or_default())
        .filter(|dir| dir.is_absolute())
        .collect();
    if let Some(home) = env::var_os("HOME").map(PathBuf::from) {
        cmd.current_dir(&home);
        dirs.extend([
            home.join(".local/bin"),
            home.join(".local/share/mise/shims"),
            home.join(".bun/bin"),
        ]);
    }
    dirs.extend([
        PathBuf::from("/opt/homebrew/bin"),
        PathBuf::from("/usr/local/bin"),
    ]);
    if let Ok(path) = env::join_paths(dirs) {
        cmd.env("PATH", path);
    }
    cmd.kill_on_drop(true)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    cmd
}

// https://developers.openai.com/codex/app-server/ — stdio JSON-RPC.
// Wait for initialization and ignore unrelated server notifications.
async fn codex() -> io::Result<Vec<Limit>> {
    let mut child = command(Provider::Codex)
        .args(["app-server", "--listen", "stdio://"])
        .stdin(Stdio::piped())
        .spawn()?;
    let mut stdin = child.stdin.take().unwrap();
    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
    let init = json!({"id": 1, "method": "initialize", "params": {
        "clientInfo": {"name": "agentoast", "version": env!("CARGO_PKG_VERSION")}
    }});
    stdin.write_all(format!("{init}\n").as_bytes()).await?;
    let mut expected = 1;
    while let Some(line) = lines.next_line().await? {
        let msg: Value = serde_json::from_str(&line)?;
        if msg["id"] != expected {
            continue;
        }
        if msg["result"].is_null() {
            return Err(io::Error::other(
                "Codex quota unavailable. Check your ChatGPT login in codex.",
            ));
        }
        if expected == 1 {
            stdin.write_all(b"{\"method\":\"initialized\"}\n{\"id\":2,\"method\":\"account/rateLimits/read\"}\n").await?;
            expected = 2;
        } else {
            drop(stdin);
            let _ = timeout(Duration::from_millis(500), child.wait()).await;
            return Ok(codex_limits(&msg["result"]));
        }
    }
    Err(io::Error::other(
        "Codex app-server closed without returning quotas.",
    ))
}

fn codex_limits(result: &Value) -> Vec<Limit> {
    let mut limits = vec![];
    let mut add = |id: &str, bucket: &Value| {
        let group = bucket["limitName"].as_str().unwrap_or(id);
        for key in ["primary", "secondary"] {
            let row = &bucket[key];
            let Some(used) = row["usedPercent"].as_u64() else {
                continue;
            };
            let window = match row["windowDurationMins"].as_u64() {
                Some(10080) => "Weekly".into(),
                Some(n) if n > 0 && n % 60 == 0 => format!("{}h", n / 60),
                Some(n) => format!("{n}m"),
                None => key.into(),
            };
            let resets_at = row["resetsAt"]
                .as_u64()
                .filter(|s| (1..=253402300799).contains(s))
                .map(|s| {
                    humantime::format_rfc3339_seconds(UNIX_EPOCH + Duration::from_secs(s))
                        .to_string()
                });
            limits.push(Limit {
                group: group.into(),
                window,
                remaining_percent: 100u64.saturating_sub(used) as u8,
                resets_at,
            });
        }
    };
    if let Some(map) = result["rateLimitsByLimitId"]
        .as_object()
        .filter(|m| !m.is_empty())
    {
        for (id, bucket) in map {
            add(id, bucket);
        }
    } else {
        let bucket = &result["rateLimits"];
        add(bucket["limitId"].as_str().unwrap_or("codex"), bucket);
    }
    limits
}

// https://antigravity.google/docs/cli/commands/usage/
// Never pass /usage as a prompt to old versions without headless slash commands.
fn agy_args(version: &str) -> io::Result<&'static [&'static str]> {
    use semver::Version;
    let version = Version::parse(version.trim().trim_start_matches('v'))
        .map_err(|_| io::Error::other("Could not determine agy version."))?;
    if version >= Version::new(1, 5, 22) {
        Ok(&["usage", "--json"])
    } else if version >= Version::new(1, 5, 18) {
        Ok(&["-p", "/usage", "--output-format", "json"])
    } else {
        Err(io::Error::other("Update agy to 1.5.18 or later."))
    }
}

async fn agy() -> io::Result<Vec<Limit>> {
    let version = command(Provider::Agy).arg("--version").output().await?;
    let args = agy_args(&String::from_utf8_lossy(&version.stdout))?;
    let output = command(Provider::Agy).args(args).output().await?;
    if !output.status.success() {
        return Err(io::Error::other(
            "Antigravity quota unavailable. Check your Google login in agy.",
        ));
    }
    let response: Value = serde_json::from_slice(&output.stdout)?;
    agy_limits(&response)
}

fn agy_limits(response: &Value) -> io::Result<Vec<Limit>> {
    let command = &response["command"];
    if command["name"] != "usage" || response["status"] != "SUCCESS" {
        return Err(io::Error::other("Expected an agy /usage response."));
    }
    let mut limits = vec![];
    for group in command["data"]["groups"].as_array().into_iter().flatten() {
        for row in group["buckets"].as_array().into_iter().flatten() {
            let Some(fraction) = row["remaining_fraction"].as_f64() else {
                continue;
            };
            let window = match row["window"].as_str() {
                Some("weekly") => "Weekly",
                Some(w) => w,
                None => continue,
            };
            // An unused quota may have the Unix epoch as a placeholder.
            let resets_at = row["reset_time"]
                .as_str()
                .and_then(|s| humantime::parse_rfc3339(s).ok())
                .filter(|date| *date > UNIX_EPOCH)
                .map(|date| humantime::format_rfc3339_seconds(date).to_string());
            limits.push(Limit {
                group: group["name"].as_str().unwrap_or("Antigravity").into(),
                window: window.into(),
                remaining_percent: (fraction.clamp(0.0, 1.0) * 100.0).round() as u8,
                resets_at,
            });
        }
    }
    Ok(limits)
}

pub(super) fn run(provider: Option<Provider>, json: bool) -> io::Result<()> {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?;
    let reports = runtime.block_on(async {
        if let Some(provider) = provider {
            return Ok::<_, io::Error>(vec![provider.fetch().await]);
        }
        let codex = tokio::spawn(Provider::Codex.fetch());
        let agy = Provider::Agy.fetch().await;
        Ok(vec![codex.await?, agy])
    })?;
    if json {
        println!("{}", serde_json::to_string(&reports)?);
    } else {
        for report in &reports {
            let name = report.provider.name();
            if let Some(error) = &report.error {
                eprintln!("{name}: {error}");
            }
            for row in &report.limits {
                let group = if row.group == name {
                    name.to_owned()
                } else {
                    format!("{name} / {}", row.group)
                };
                print!(
                    "{group:<28} {:<9} {:>3}% used",
                    row.window,
                    100 - row.remaining_percent
                );
                if let Some(reset) = &row.resets_at {
                    print!("  resets {reset}");
                }
                println!();
            }
        }
    }
    if reports.iter().all(|r| r.limits.is_empty()) {
        return Err(io::Error::other("No quotas available."));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codex_prefers_multi_bucket_limits_without_duplicating_the_default() {
        let result = json!({
            "rateLimits": {"primary": {"usedPercent": 25}},
            "rateLimitsByLimitId": {
                "codex": {
                    "primary": {"usedPercent": 25, "windowDurationMins": 300, "resetsAt": 1730947200},
                    "secondary": {"usedPercent": 100, "windowDurationMins": 10080}
                },
                "other": {"limitName":"Other", "primary":{"usedPercent":0, "windowDurationMins":15}}
            }
        });
        let limits = codex_limits(&result);
        assert_eq!(limits.len(), 3);
        assert_eq!(limits[0].window, "5h");
        assert_eq!(limits[0].remaining_percent, 75);
        assert_eq!(limits[0].resets_at.as_deref(), Some("2024-11-07T02:40:00Z"));
        assert_eq!(limits[1].window, "Weekly");
        assert_eq!(limits[1].remaining_percent, 0);
        assert_eq!(limits[2].group, "Other");
        assert_eq!(limits[2].window, "15m");
        assert_eq!(limits[2].remaining_percent, 100);
    }

    #[test]
    fn codex_accepts_only_a_weekly_window_and_ignores_missing_data() {
        let result = json!({"rateLimits": {
            "primary": {"usedPercent": 3, "windowDurationMins": 10080},
            "secondary": null
        }});
        let limits = codex_limits(&result);
        assert_eq!(limits.len(), 1);
        assert_eq!(limits[0].remaining_percent, 97);
        assert_eq!(limits[0].window, "Weekly");
        assert!(limits[0].resets_at.is_none());
        assert!(codex_limits(&json!({})).is_empty());
    }

    #[test]
    fn agy_uses_only_supported_quota_commands() {
        assert!(agy_args("1.5.17").is_err());
        assert!(agy_args("unknown").is_err());
        assert_eq!(
            agy_args("1.5.18\n").unwrap(),
            ["-p", "/usage", "--output-format", "json"]
        );
        assert_eq!(agy_args("v1.5.22").unwrap(), ["usage", "--json"]);
        assert!(agy_limits(&json!({"status":"SUCCESS","response":"model output"})).is_err());
    }

    #[test]
    fn agy_shows_remaining_fraction_and_skips_placeholder_resets() {
        let response = json!({"status":"SUCCESS","command":{"name":"usage","data":{"groups":[
            {"name":"Gemini Models", "buckets":[
                {"window":"weekly", "remaining_fraction":0.651, "reset_time":"2026-12-14T19:55:42Z"},
                {"window":"5h", "remaining_fraction":0.0}
            ]},
            {"name":"Other", "buckets":[
                {"window":"5h", "remaining_fraction":1, "reset_time":"1970-01-01T00:00:00Z"},
                {"window":"weekly"}
            ]}
        ]}}});
        let limits = agy_limits(&response).unwrap();
        assert_eq!(limits.len(), 3);
        assert_eq!(limits[0].remaining_percent, 65);
        assert_eq!(limits[0].resets_at.as_deref(), Some("2026-12-14T19:55:42Z"));
        assert_eq!(limits[1].remaining_percent, 0);
        assert_eq!(limits[2].group, "Other");
        assert_eq!(limits[2].remaining_percent, 100);
        assert!(limits[2].resets_at.is_none());
    }
}
