//! Exercise the public CLI protocols without running installed agents or signing in.
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::process::Command;

fn usage_command(codex: &str, agy: &str) -> (tempfile::TempDir, Command) {
    let dir = tempfile::tempdir().unwrap();
    for (name, script) in [("codex", codex), ("agy", agy)] {
        let path = dir.path().join(name);
        fs::write(&path, format!("#!/bin/sh\nset -eu\n{script}\n")).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o700)).unwrap();
    }
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_agentoast"));
    cmd.env("HOME", dir.path())
        .env("PATH", dir.path())
        .arg("usage");
    (dir, cmd)
}

#[test]
fn codex_handles_notifications_and_returns_results_when_agy_is_unsupported() {
    let (dir, mut cmd) = usage_command(
        r#"
        test "$*" = "app-server --listen stdio://"
        read -r init
        case "$init" in *'"initialize"'*) ;; *) exit 1 ;; esac
        echo '{"id":1,"result":{}}'
        read -r ready
        test "$ready" = '{"method":"initialized"}'
        read -r request
        case "$request" in *'"account/rateLimits/read"'*) ;; *) exit 1 ;; esac
        echo '{"method":"account/updated"}'
        echo '{"id":2,"result":{"rateLimits":{"primary":{"usedPercent":21}}}}'
        "#,
        r#"
        if [ "$*" != "--version" ]; then echo unexpected > unexpected; exit 1; fi
        echo 1.5.17
        "#,
    );
    let text = cmd.output().unwrap();
    assert!(text.status.success());
    assert!(String::from_utf8_lossy(&text.stdout).contains("21% used"));

    let output = cmd.arg("--json").output().unwrap();
    assert!(output.status.success());
    let reports: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(reports[0]["limits"][0]["remainingPercent"], 79);
    assert!(reports[1]["error"].is_string());
    assert!(!dir.path().join("unexpected").exists());
}

#[test]
fn agy_only_uses_the_dedicated_command_and_surfaces_failure() {
    let (dir, mut cmd) = usage_command(
        "echo unexpected > unexpected",
        r#"
        if [ "$*" = "--version" ]; then echo 1.5.22; exit; fi
        echo "$*" > args
        echo 'private diagnostics' >&2
        exit 1
        "#,
    );
    let output = cmd.args(["agy", "--json"]).output().unwrap();
    assert_eq!(output.status.code(), Some(1));
    assert!(!dir.path().join("unexpected").exists());
    assert_eq!(
        fs::read_to_string(dir.path().join("args")).unwrap().trim(),
        "usage --json"
    );
    let reports: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(reports.as_array().unwrap().len(), 1);
    assert_eq!(reports[0]["provider"], "agy");
    assert!(reports[0]["error"].is_string());
    assert!(!String::from_utf8_lossy(&output.stderr).contains("private diagnostics"));
}
