<div align="center">
  <img src="src-tauri/icons/128x128.png" width="96" alt="agentoast icon" />
  <h1>agentoast</h1>
  <p>
    <img alt="macOS" src="https://img.shields.io/badge/macOS-000?logo=apple&logoColor=white" />
  </p>
</div>

![main](docs/assets/main.gif)

A macOS menu bar app for tmux users. Get a toast notification whenever an AI coding agent (Antigravity CLI, Claude Code, Codex, Copilot CLI, opencode, Pi) finishes or needs your input — click it to jump right back to the tmux pane it came from.

You kick off a long-running agent task, switch over to a browser or another window, and completely miss the moment it wraps up or asks for permission. agentoast makes sure you never miss it.

Add a [hook](#integration) to your agent's config. All notifications are grouped by repository in the menu bar — clicking one takes you straight to its tmux pane.

<img src="docs/assets/menubar.png" width="400" alt="menubar" />

A toast pops up whenever an agent completes or needs attention — click it to jump right back to the tmux pane.

![toast](docs/assets/toast.gif)

<img src="docs/assets/toast.png" width="400" alt="toast" />

## Provider integrations

agentoast is designed to respect each provider's terms of service.

- Usage tracking relies exclusively on documented features of [official CLIs](#codex-and-antigravity-usage).
- Agent status is determined locally by [parsing tmux pane output](src-tauri/src/sessions/agents/).

## Requirements

| Command | Purpose                               | Required |
| ------- | ------------------------------------- | -------- |
| `tmux`  | Session/pane management, agent status | Yes      |

Repository and branch info is read directly from `.git` metadata, and the process tree is read via native macOS APIs — neither the `git` binary nor `ps` is required.

agentoast auto-detects the tmux binary path by searching well-known locations (Homebrew, system, Nix). If the Sessions panel is empty, see the [`[system]` config](#system-binary-paths) to set the path manually.

## Installation

```bash
brew install --cask shuntaka9576/tap/agentoast
xattr -cr /Applications/Agentoast.app
```

This installs the menu bar app and the `agentoast` CLI in one step.

> **Note:** The app is ad-hoc signed rather than notarized with an Apple Developer ID, so macOS Gatekeeper blocks it on first launch. Run the `xattr -cr` command above to remove the quarantine attribute after installing or upgrading.

Or download the DMG from [Releases](https://github.com/shuntaka9576/agentoast/releases) and run `xattr -cr /Applications/Agentoast.app`.

To upgrade:

```bash
brew upgrade --cask shuntaka9576/tap/agentoast
xattr -cr /Applications/Agentoast.app
```

To uninstall:

```bash
brew uninstall --cask shuntaka9576/tap/agentoast
```

## Usage

### Works With

| Agent                                                    | Hook Config                            | Events                              | Status Detection                       | Usage                                                                                                           |
| -------------------------------------------------------- | -------------------------------------- | ----------------------------------- | -------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| [Antigravity CLI](https://antigravity.google/)           | `~/.gemini/config/hooks.json`          | Stop, Error                         | Running / Idle / Waiting               | Supported. `agy usage --json` (v1.5.22+) or `agy -p '/usage' --output-format json` (v1.5.18–1.5.21)             |
| [Claude Code](https://github.com/anthropics/claude-code) | `~/.claude/settings.json`              | Stop, Permission, Auth, Elicitation | Running / Idle / Waiting / Agent Teams | Unsupported. No standalone quota command in the [CLI reference](https://code.claude.com/docs/en/cli-reference). |
| [Codex](https://github.com/openai/codex)                 | `~/.codex/hooks.json`                  | Stop, Permission                    | Running / Idle / Waiting               | Supported. `codex app-server` via `account/rateLimits/read` (JSON-RPC over stdio)                               |
| [Copilot CLI](https://github.com/github/copilot-cli)     | `.github/hooks/*.json`                 | Agent Stop, Error                   | Running / Idle / Waiting               | —                                                                                                               |
| [opencode](https://github.com/anomalyco/opencode)        | Plugin (`~/.config/opencode/plugins/`) | Session Idle, Error, Permission     | Running / Idle / Waiting               | —                                                                                                               |
| [Pi](https://pi.dev/)                                    | Extension (`~/.pi/agent/extensions/`)  | Settled, Error, UI Prompt           | Running / Idle / Waiting               | —                                                                                                               |
| 🚧 [Kiro CLI](https://github.com/aws/kiro-cli)           | —                                      | —                                   | —                                      | —                                                                                                               |

Press `u` in the panel to see [quota usage and reset times](#codex-and-antigravity-usage) for supported agents.

All agents utilize the built-in CLI (`agentoast hook <agent>`). See the [Integration](#integration) section for setup details. If you'd like to see support for other agents, please feel free to [open an issue](https://github.com/shuntaka9576/agentoast/issues).

### Config

Opens `~/.config/agentoast/config.toml` in your editor, creating a default one if it doesn't exist yet.

```bash
agentoast config
```

Editor resolution priority is `config.toml` `editor` field → `$EDITOR` → `vim`

For the most common options (toast duration, global shortcut, editor), you can also right-click the menu bar icon and choose **Settings…** to open a GUI editor. Changes are written back to `config.toml`; most take effect after a restart, and a banner with a **Quit & Relaunch** button is shown when needed.

```toml
# agentoast configuration

# Editor to open when running `agentoast config`
# Falls back to $EDITOR environment variable, then vim
# editor = "vim"

# Toast popup notification
[toast]
# Display duration in milliseconds (default: 4000)
# duration_ms = 4000

# Keep toast visible until clicked (default: false)
# persistent = false

# Notification settings
[notification]
# Mute all notifications (default: false)
# muted = false

# Show only panes matching the active filter (default: false)
# filter_notified_only = false

# Agent statuses included when filter is active (notifications are always included)
# Valid values: "waiting", "running", "idle"
# filter_statuses = ["waiting", "running"]

# Show tmux panes without an AI coding agent (default: false)
# show_non_agent_panes = false

# Antigravity CLI agent settings
[notification.agents.antigravity]
# Events that trigger notifications
# Available: Stop
# events = ["Stop"]

# Events that auto-focus the terminal (default: none)
# focus_events = []

# Include error message as notification body (default: true, truncated to 200 chars)
# include_body = true

# Claude Code agent settings
[notification.agents.claude_code]
# Events that trigger notifications
# Available: Stop, permission_prompt, idle_prompt, auth_success, elicitation_dialog, TeammateIdle, TaskCompleted
# idle_prompt, TeammateIdle, TaskCompleted are excluded by default
# events = ["Stop", "permission_prompt", "auth_success", "elicitation_dialog"]

# Events that auto-focus the terminal (default: none)
# These events set force_focus=true, causing silent terminal focus without toast (when not muted)
# focus_events = []

# Include last-assistant-message as notification body (default: true, truncated to 200 chars)
# include_body = true

# Codex agent settings
[notification.agents.codex]
# Events that trigger notifications
# Available: Stop, PermissionRequest (hooks.json), agent-turn-complete (legacy notify)
# events = ["Stop", "PermissionRequest", "agent-turn-complete"]

# Events that auto-focus the terminal (default: none)
# focus_events = []

# Include last assistant message / tool info as notification body (default: true, truncated to 200 chars)
# include_body = true

# OpenCode agent settings
[notification.agents.opencode]
# Events that trigger notifications
# Available: session.status (idle only), session.error, permission.asked
# events = ["session.status", "session.error", "permission.asked"]

# Events that auto-focus the terminal (default: none)
# focus_events = []

# Copilot CLI agent settings
[notification.agents.copilot_cli]
# Events that trigger notifications
# Available: agentStop, subagentStop, errorOccurred
# events = ["agentStop"]

# Events that auto-focus the terminal (default: none)
# focus_events = []

# Include error message as notification body (default: true, truncated to 200 chars)
# include_body = true

# Pi coding agent settings
[notification.agents.pi]
# Events that trigger notifications
# Available: agent_settled, agent_error, ui_prompt_start
# events = ["agent_settled", "agent_error", "ui_prompt_start"]

# Events that auto-focus the terminal (default: none)
# focus_events = []

# Include error/prompt title as notification body (default: true, truncated to 200 chars)
# include_body = true

# Keyboard shortcuts
[keybinding]
# Shortcut to toggle the notification panel (default: super+ctrl+n)
# Format: modifier+key (modifiers: ctrl, shift, alt/option, super/cmd)
# Set to "" to disable
# toggle_panel = "super+ctrl+n"

# System settings
# Override the auto-detected tmux binary path (useful when auto-detection fails)
# [system]
# tmux = "/custom/path/to/tmux"
```

#### System Binary Paths

agentoast auto-detects `tmux` by searching in this order.

1. **Well-known paths** — Homebrew (Apple Silicon / Intel), system (`/usr/bin`)
2. **Nix paths** — Home Manager (`/etc/profiles/per-user/$USER/bin/`), single-user (`/nix/var/nix/profiles/default/bin/`)
3. **`$PATH` fallback** — scans `$PATH` entries (mise, asdf, etc.)

> **Note:** The `$PATH` fallback only works when the app is launched from a terminal. Finder / Dock / Spotlight launches do not inherit the shell `$PATH`.

If auto-detection fails (Sessions panel is empty), override the path in `config.toml`.

```toml
[system]
tmux = "/your/custom/path/to/tmux"
```

### Keyboard Shortcuts

Panel shortcuts (press `?` in the panel to see this list).

| Key                 | Action                            |
| ------------------- | --------------------------------- |
| `j` / `k`           | Next / Previous                   |
| `Enter`             | Open / Fold                       |
| `d`                 | Delete notif                      |
| `D`                 | Delete all notifs                 |
| `C` / `E`           | Collapse all / Expand all         |
| `F`                 | Toggle filter                     |
| `u`                 | Toggle usage                      |
| `Tab` / `Shift+Tab` | Jump to next / prev notified pane |
| `Esc`               | Close                             |
| `?`                 | Help                              |

The global shortcut to toggle the panel is `Cmd+Ctrl+N` (configurable in `config.toml`).

### Codex and Antigravity usage

The footer shows the highest percentage used across each provider's model groups for each window (`5h` and `7d` when available). Press `u` or click the footer to see usage by group, a countdown to each reset, and the local reset time (24-hour clock). Hover over a meter to see the percentage left. Press `u` or `Esc` to return.

Filled segments show usage. When the reset time is known, a vertical line marks how much of the window had elapsed at the last check. If usage is ahead of that mark, the meter turns amber and estimates when you'll reach the limit at the same average pace. Red means 100% used. The estimate uses a single reading and assumes a fixed 5-hour or 7-day window.

The footer caches readings in memory for up to five minutes or until the next reset. Opening the usage view requests fresh readings. While the view is open, it refreshes each provider every minute and checks sooner when a reset or estimated limit is due. Automatic refresh stops when you leave the view or hide the panel.

```bash
agentoast usage          # Both providers
agentoast usage codex    # Codex only
agentoast usage agy      # Antigravity only
agentoast usage --json   # Array of provider reports, with UTC reset times
```

Sign in through each CLI you want to use. Quota checks use that CLI's existing login.

- **Codex** uses [Codex App Server](https://developers.openai.com/codex/app-server/) over standard input and output. It calls `account/rateLimits/read` to retrieve quota usage and reset times.
- **Antigravity** uses [`agy usage --json`](https://antigravity.google/docs/cli/commands/usage/) on v1.5.22 and later. On v1.5.18–1.5.21 it runs `agy -p '/usage' --output-format json`. Gemini API key logins do not provide these quotas.

The panel and CLI show the percentage used. For compatibility, `--json` reports the percentage left in `remainingPercent`. A missing reset time is `null` in JSON. If one provider fails, the other provider's results remain available. The command exits with status 1 when no requested provider returns a quota.

### Notification

#### Integration

Ready-to-use integration scripts are provided for each agent. All agents use built-in CLI subcommands (`agentoast hook antigravity` / `agentoast hook claude` / `agentoast hook codex` / `agentoast hook copilot` / `agentoast hook opencode` / `agentoast hook pi`). opencode and Pi use their plugin/extension systems to receive events, then delegate to the CLI subcommand. See [`examples/notify/`](examples/notify/) for source code.

##### Antigravity CLI

`~/.gemini/config/hooks.json` (global) or `.agents/hooks.json` (per-repo):

```json
{
  "agentoast": {
    "Stop": [
      {
        "type": "command",
        "command": "agentoast hook antigravity",
        "timeout": 10
      }
    ]
  }
}
```

The CLI reads the hook payload from stdin, ignores `USER_CANCELED` terminations, writes to the notification database, and prints `{}` on stdout to allow the loop to stop cleanly.

Supported events

| Event            | Notification |
| ---------------- | ------------ |
| `Stop` (normal)  | Stop (green) |
| `Stop` (`ERROR`) | Error (red)  |

##### Claude Code

`~/.claude/settings.json`

```json
{
  "hooks": {
    "Stop": [
      {
        "matcher": "",
        "hooks": [
          {
            "type": "command",
            "command": "agentoast hook claude"
          }
        ]
      }
    ],
    "Notification": [
      {
        "matcher": "",
        "hooks": [
          {
            "type": "command",
            "command": "agentoast hook claude"
          }
        ]
      }
    ]
  }
}
```

No Deno dependency required. The CLI reads hook data from stdin and writes directly to the notification database. See [`examples/notify/claude.ts`](examples/notify/claude.ts) for a Deno-based alternative.

##### Codex

Recommended (`~/.codex/hooks.json`):

```json
{
  "hooks": {
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "agentoast hook codex"
          }
        ]
      }
    ],
    "PermissionRequest": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "agentoast hook codex"
          }
        ]
      }
    ]
  }
}
```

Ensure hooks are enabled in `~/.codex/config.toml`:

```toml
[features]
hooks = true
```

The CLI reads hook data from stdin, writes to the notification database, and prints `{}` on stdout so Codex never blocks the agent loop.

Supported events

| Event                               | Notification      |
| ----------------------------------- | ----------------- |
| `Stop`                              | Stop (green)      |
| `PermissionRequest`                 | Permission (blue) |
| `agent-turn-complete` (legacy only) | Stop (green)      |

Legacy `notify` in `~/.codex/config.toml` is also still supported (no Deno dependency required; see [`examples/notify/codex.ts`](examples/notify/codex.ts) for a Deno-based alternative). Spurious `agent-turn-complete` notifications emitted by Codex's background thread-title generator are filtered out automatically:

```toml
notify = ["agentoast", "hook", "codex"]
```

##### opencode

Drop the plugin file into `~/.config/opencode/plugins/` and it gets picked up automatically. The plugin forwards all events to `agentoast hook opencode`. Event filtering and notification mapping are configured in `config.toml` `[notification.agents.opencode]`.

```bash
mkdir -p ~/.config/opencode/plugins
cp examples/notify/opencode.ts ~/.config/opencode/plugins/
```

> **Note**: Earlier versions of `examples/notify/opencode.ts` included development-time debug logging that wrote every opencode event to `/tmp/opencode-notify-debug.log`, growing without bound. If you installed the plugin before this was fixed, re-copy the plugin and remove the stale log:
>
> ```bash
> cp examples/notify/opencode.ts ~/.config/opencode/plugins/
> rm -f /tmp/opencode-notify-debug.log
> ```

Supported events

| Event                   | Notification      |
| ----------------------- | ----------------- |
| `session.status` (idle) | Stop (green)      |
| `session.error`         | Error (red)       |
| `permission.asked`      | Permission (blue) |

##### Copilot CLI

`~/.copilot/config.json` (global) or `.github/hooks/*.json` (per-repo):

```json
{
  "hooks": {
    "agentStop": [
      {
        "type": "command",
        "bash": "agentoast hook copilot --event agentStop",
        "timeoutSec": 10
      }
    ],
    "errorOccurred": [
      {
        "type": "command",
        "bash": "agentoast hook copilot --event errorOccurred",
        "timeoutSec": 10
      }
    ]
  }
}
```

Unlike other agents, Copilot CLI configures separate hook entries per event. The `--event` flag tells agentoast which event triggered the hook. The notification body is extracted from the session transcript (`events.jsonl`).

Supported events

| Event           | Notification |
| --------------- | ------------ |
| `agentStop`     | Stop (green) |
| `subagentStop`  | Stop (green) |
| `errorOccurred` | Error (red)  |

##### Pi

Drop the extension file into `~/.pi/agent/extensions/` and Pi loads it automatically. The extension listens for `agent_settled` and `ui_prompt_start` events and forwards them to `agentoast hook pi`. Event filtering is configured in `config.toml` `[notification.agents.pi]`.

```bash
mkdir -p ~/.pi/agent/extensions
cp examples/notify/pi.ts ~/.pi/agent/extensions/agentoast.ts
```

Supported events

| Event             | Notification        |
| ----------------- | ------------------- |
| `agent_settled`   | Stop (green)        |
| `agent_error`     | Error (red)         |
| `ui_prompt_start` | Notification (blue) |

#### Send Notification

```bash
agentoast send \
  --badge "Stop" \
  --body "Task Completed" \
  --badge-color green \
  --icon claude-code \
  --repo my-repo \
  --tmux-pane %0 \
  --meta branch=main
```

| Option          | Short | Required | Default     | Description                                                                                                                                                                 |
| --------------- | ----- | -------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--badge`       | `-B`  | No       | `""`        | Badge text displayed on notification card                                                                                                                                   |
| `--body`        | `-b`  | No       | `""`        | Notification body text                                                                                                                                                      |
| `--badge-color` | `-c`  | No       | `gray`      | Badge color (`green`, `blue`, `red`, `gray`)                                                                                                                                |
| `--icon`        | `-i`  | No       | `agentoast` | Icon preset (`agentoast` / `antigravity` / `claude-code` / `codex` / `copilot-cli` / `opencode` / `pi`)                                                                     |
| `--repo`        | `-r`  | No       | auto        | Repository name for grouping notifications. Auto-detected from git remote or directory name if omitted                                                                      |
| `--tmux-pane`   | `-t`  | No       | `""`        | tmux pane ID. Used for focus-on-click and batch dismiss (e.g. `%0`)                                                                                                         |
| `--bundle-id`   | —     | No       | auto        | Terminal bundle ID for focus-on-click (e.g. `com.github.wez.wezterm`). Auto-detected from `__CFBundleIdentifier` env var if not specified                                   |
| `--focus`       | `-f`  | No       | `false`     | Focus terminal automatically when notification is sent. A toast is shown with "Focused: no history" label, but the notification does not appear in the notification history |
| `--meta`        | `-m`  | No       | -           | Display metadata as key=value pairs (can be specified multiple times). Shown on notification cards                                                                          |

Clicking a notification dismisses it and brings you back to the terminal. With `--tmux-pane`, all notifications sharing the same `--tmux-pane` are dismissed at once. Sending a new notification with the same `--tmux-pane` replaces the previous one, so only the latest notification per pane is kept.

When a terminal is focused and the notification's originating tmux pane is the active pane, notifications are automatically suppressed — since you're already looking at it.

For a quick test, you can fire off notifications straight from the CLI.

Claude Code

```bash
agentoast send \
  --badge "Stop" \
  --badge-color green \
  --icon claude-code \
  --repo your-repo \
  --tmux-pane %0 \
  --meta branch=your-branch
```

Codex (OpenAI)

```bash
agentoast send \
  --badge "Notification" \
  --badge-color blue \
  --icon codex \
  --repo your-repo \
  --meta branch=your-branch
```

opencode

```bash
agentoast send \
  --badge "Stop" \
  --badge-color green \
  --icon opencode \
  --repo your-repo \
  --tmux-pane %0 \
  --meta branch=your-branch
```

### Cross-Agent Messaging (Experimental)

> **Experimental**: API and skill packaging may change without notice.

`agentoast send-keys` injects a message straight into another agent's prompt running in a different tmux pane, addressed only by its pane id (e.g. `%72`).

```bash
agentoast send-keys --pane %72 "Please review the diff on this branch"
```

How it works:

- **Detection.** The target pane's process tree must contain one of the names in `AGENT_PROCESSES` (`crates/agentoast-shared/src/agent_detect.rs`). Panes that look like a plain shell are refused — sending into a shell would just execute the message as a command. To support a new agent, add its binary name to that list.
- **Reply address.** `$TMUX_PANE` (or `--from`) is appended as a single-line hint so the receiver can reply with `agentoast send-keys --pane <you> "..."`.
- **Detection-only probe.** `agentoast detect-agent --pane %NN` reports `agent` / `no-agent` without sending anything. The bundled skill uses it as a precondition.

Run `agentoast send-keys --help` for the full flag list. To let an agent drive this on its own (delegate, hand off, or reply), install the bundled [`agentoast-send`](skills/agentoast-send/SKILL.md) skill with [apm](https://github.com/danielmeppiel/apm).

```bash
apm install shuntaka9576/agentoast -t claude
```

### Tips

Set up a shell alias for command completion notifications. With `--tmux-pane`, clicking the notification jumps back to the pane.

```bash
alias an='agentoast send --badge Done --badge-color green --tmux-pane "$TMUX_PANE"'
```

```bash
sleep 10; an -b "body"
```
