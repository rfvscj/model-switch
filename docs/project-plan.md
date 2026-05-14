# model-switch Project Plan

## Goal

`model-switch` is a local AI gateway for coding agents. It should let the user configure several upstream providers and models, expose one stable local endpoint, and switch the active backend without manually editing Codex, Claude Code, OpenClaw, or similar tools.

Primary use cases:

1. Configure multiple providers and models in one place.
2. Expose local OpenAI-compatible and Anthropic-compatible endpoints.
3. One-command setup for agent tools, with automatic backup of current configs.
4. One-command restore to return each tool to its previous config.
5. Switch agent defaults with `model-switch <model-name>`.
6. Restore original official/default configs with `model-switch restore`.
7. Install as a system command and uninstall cleanly.

## Feasibility

### Provider/model forwarding

Feasible.

Most useful providers can be normalized behind one of these wire protocols:

- OpenAI Chat Completions: `/v1/chat/completions`
- OpenAI Responses: `/v1/responses`
- Anthropic Messages: `/v1/messages`

The project should support both OpenAI-compatible and Anthropic-compatible inbound APIs because different agent tools expect different request/response shapes. Treating everything as OpenAI-compatible would work for some clients but would be brittle for Claude Code.

Upstream providers should be modeled as adapters:

- OpenAI-compatible upstreams: OpenAI API, DeepSeek OpenAI mode, OpenRouter, vLLM, Ollama, company gateways.
- Anthropic-compatible upstreams: Anthropic API, DeepSeek Anthropic mode, Claude-compatible company gateways.
- Bridge adapters: Anthropic inbound to OpenAI upstream, OpenAI inbound to Anthropic upstream, where feature loss is acceptable.

### Codex setup/restore

Feasible.

Codex uses `~/.codex/config.toml` and supports config overrides from CLI. The local config already contains standard model and profile fields. A setup adapter can insert a local provider profile pointing at the gateway, then restore the previous file from a timestamped backup.

For this project, Codex's default/original state is expected to be the official ChatGPT-authenticated Codex setup. `model-switch` should not implement or manage ChatGPT auth. It only switches Codex away from that baseline when the user chooses a configured model, and restores the original config with `model-switch restore`.

Recommended target:

- Configure a `model-switch` provider in `~/.codex/config.toml`.
- Use `wire_api = "chat"` for OpenAI Chat Completions upstreams and `wire_api = "responses"` only when the upstream supports Responses.
- Keep user project trust, plugins, status line, and unrelated settings unchanged.
- Do atomic file writes and timestamped backups.
- Treat the first captured Codex config as the restore baseline unless the user explicitly refreshes it.

### Claude Code setup/restore

Feasible.

Claude Code supports environment-driven provider configuration through settings. The local machine already uses `~/.claude/settings.json` with `env` keys for a custom provider. A setup adapter can replace only the relevant env keys and preserve unrelated settings.

Recommended target:

- Set `ANTHROPIC_BASE_URL` to the local gateway's Anthropic-compatible endpoint.
- Set `ANTHROPIC_AUTH_TOKEN` or `ANTHROPIC_API_KEY` to a local gateway token.
- Set `ANTHROPIC_MODEL`, default sonnet/opus/haiku model aliases, and subagent model to local model aliases.
- Restore the original file from backup.
- Treat the first captured Claude config as the restore baseline unless the user explicitly refreshes it.

Important: config inspection and backup tooling must redact secrets in logs. User config files can contain API keys and personal tokens.

### OpenClaw setup/restore

Likely feasible, but needs a small discovery spike.

OpenClaw appears to support local API or embedded Codex-style harness integrations, but the exact config path and preferred protocol need to be confirmed before implementation. The adapter should be plugin-based so OpenClaw support can be added without coupling it to Codex/Claude logic.

### ChatGPT Plus / ChatGPT auth

Out of scope for project implementation.

Codex can use ChatGPT authentication through its own official login flow. `model-switch` should preserve that behavior as the restore baseline instead of trying to act as a ChatGPT-auth upstream provider.

This keeps the project simpler and safer:

- No ChatGPT session token scraping.
- No private ChatGPT web/backend API coupling.
- No generic relay from ChatGPT account auth to other tools.
- Codex can be restored to official behavior with `model-switch restore`.

## Switching Model

The user-facing model should be intentionally simple:

```text
model-switch v4-pro
model-switch v4-flash
model-switch dap-default
model-switch restore
```

Behavior:

- `model-switch <model-name>` validates that the model exists in `~/.model-switch/config.json`.
- It ensures the local gateway is installed/configured.
- It backs up current Codex and Claude configs if no baseline exists.
- It rewrites Codex and Claude defaults to point at the selected local model alias.
- It records the active model in `~/.model-switch/state.json`.
- `model-switch restore` restores Codex and Claude configs from the baseline.

This is feasible. The important design constraint is that the restore baseline must mean "the user's original working config", not "a hardcoded official template". That avoids breaking custom official or company configs.

There should also be explicit lower-level commands for maintenance:

```text
model-switch setup codex --model v4-flash
model-switch setup claude --model v4-flash
model-switch restore codex
model-switch restore claude
model-switch baseline refresh
```

`baseline refresh` should be guarded because it overwrites the baseline used for restore.

## Product Shape

### CLI

Initial commands:

```text
model-switch <model-name>
model-switch restore
model-switch serve
model-switch status
model-switch provider list
model-switch provider add
model-switch model list
model-switch setup codex
model-switch setup claude
model-switch restore codex
model-switch restore claude
model-switch install
model-switch uninstall
model-switch doctor
```

Optional later commands:

```text
model-switch ui
model-switch setup openclaw
model-switch restore openclaw
model-switch baseline refresh
model-switch route test <alias>
model-switch logs tail
```

### Config

Suggested config path:

```text
~/.model-switch/config.json
```

Suggested structure:

```json
{
  "server": {
    "host": "127.0.0.1",
    "port": 4318,
    "token": ""
  },
  "models": {
    "v4-pro": {
      "description": "DeepSeek V4 Pro",
      "codex": {
        "base_url": "https://api.deepseek.com/v1",
        "api_key_env": "DEEPSEEK_API_KEY",
        "model": "deepseek-v4-pro",
        "protocol": "openai-chat"
      },
      "claude": {
        "base_url": "https://api.deepseek.com/anthropic",
        "api_key_env": "DEEPSEEK_API_KEY",
        "model": "deepseek-v4-pro",
        "protocol": "anthropic"
      }
    },
    "v4-flash": {
      "description": "DeepSeek V4 Flash",
      "codex": {
        "base_url": "https://api.deepseek.com/v1",
        "api_key_env": "DEEPSEEK_API_KEY",
        "model": "deepseek-v4-flash",
        "protocol": "openai-chat"
      },
      "claude": {
        "base_url": "https://api.deepseek.com/anthropic",
        "api_key_env": "DEEPSEEK_API_KEY",
        "model": "deepseek-v4-flash",
        "protocol": "anthropic"
      }
    },
    "dap-default": {
      "description": "DAP OpenAI-compatible chat endpoint",
      "codex": {
        "base_url": "http://itokens.sourcefind.cn:10087/v1/chat/completions",
        "api_key_env": "DAP_API_KEY",
        "model": "replace-with-dap-model",
        "protocol": "openai-chat"
      },
      "claude": {
        "base_url": "http://itokens.sourcefind.cn:10087/v1/chat/completions",
        "api_key_env": "DAP_API_KEY",
        "model": "replace-with-dap-model",
        "protocol": "openai-chat"
      }
    }
  }
}
```

Design rule: secrets should be referenced by environment variables or OS keychain where practical. If stored in config, they must be encrypted or clearly marked as local-only sensitive data.

### State and backups

Suggested state path:

```text
~/.model-switch/state.json
```

Suggested backup layout:

```text
~/.model-switch/backups/baseline/codex/config.toml
~/.model-switch/backups/baseline/claude/settings.json
~/.model-switch/backups/history/<timestamp>/...
```

Rules:

- The restore baseline backup is created before the first successful switch.
- History backups are created before every later rewrite.
- Restore should be byte-for-byte for files that existed at backup time.
- If a file did not exist originally, restore should remove only the file created by `model-switch`, not unrelated directories.
- All backup manifests should include path, timestamp, file hash, and tool name.

### Install and uninstall

System installation is feasible.

Recommended installation modes:

- Development: run from repo with package scripts.
- User install: install a `model-switch` executable shim into a user-writable bin directory such as `~/.local/bin` or `~/bin`.
- Service install: optionally create a user-level launch agent/systemd user service later so the gateway starts automatically.

`model-switch install` should:

- Build or link the executable.
- Ensure the install target is on `PATH`, or print the exact shell config change needed.
- Create `~/.model-switch/` if missing.
- Create a default config template if missing.
- Never modify Codex or Claude configs unless the user also runs a switch/setup command.

`model-switch uninstall` should:

- Stop the running gateway if it was installed as a managed user service.
- Remove the installed executable/shim.
- Remove managed service files created by this project.
- Leave `~/.model-switch/config.json`, backups, and logs by default.
- Support `model-switch uninstall --purge` to remove project data after confirmation.
- Never delete Codex/Claude configs. If currently switched, it should first run the same restore logic as `model-switch restore` or refuse with a clear message unless `--force` is used.

## Architecture

Core modules:

- `gateway`: HTTP server, auth, request logging, streaming transport.
- `protocols/openai`: OpenAI Chat Completions and Responses inbound/outbound types.
- `protocols/anthropic`: Anthropic Messages inbound/outbound types.
- `providers`: upstream adapters and retry/error mapping.
- `routing`: active model selection, aliases, failover rules.
- `config`: schema, validation, migrations.
- `agent_setup`: config adapters for Codex, Claude, OpenClaw.
- `backup`: timestamped backups, manifests, restore, diff preview.
- `installer`: user-level install, service management, clean uninstall.
- `doctor`: connectivity checks, model smoke tests, config validation.

Current MVP implementation stack:

- Node.js ESM, zero third-party runtime dependencies.
- A single CLI entrypoint at `bin/model-switch.mjs`.
- JSON config for reliable dependency-free parsing.

A Rust or Go rewrite is only worth considering after the behavior stabilizes and a single-binary distribution becomes more important.

## MVP Scope

Build the smallest useful version:

1. Local HTTP server exposing:
   - `GET /health`
   - `GET /v1/models`
   - `POST /v1/chat/completions`
   - `POST /v1/messages`
2. One active route at a time.
3. OpenAI-compatible upstream adapter.
4. Anthropic-compatible inbound bridge to OpenAI-compatible upstream.
5. CLI command to switch active route.
6. Codex setup/restore adapter.
7. Claude setup/restore adapter.
8. Secret redaction in all logs and command output.
9. `model-switch <model-name>` updates Codex/Claude defaults to the selected model.
10. `model-switch restore` restores captured original configs.
11. User-level install and clean uninstall.
12. `doctor` command that validates config and runs a tiny non-streaming model call.

Defer:

- UI.
- Multi-user remote deployment.
- Cost accounting.
- Complex routing policies.
- Full Responses API feature parity.
- ChatGPT-auth forwarding.

## Key Risks

1. Protocol mismatch: tool calling, reasoning fields, prompt cache controls, and streaming events differ across providers.
2. Agent-specific assumptions: Codex and Claude Code may require model names, headers, or response fields that generic providers do not support.
3. Config churn: agent config file formats can change.
4. Secrets exposure: setup tools will read files that may contain API tokens.
5. Install/uninstall mistakes: deleting user data or leaving a switched config behind would be painful.

Mitigations:

- Start with explicit protocol compatibility tests.
- Keep setup adapters narrow and reversible.
- Maintain config backups with manifests.
- Redact keys by default.
- Keep ChatGPT auth out of this project and treat Codex's official setup as the restore baseline.
- Make uninstall conservative and require confirmation for data purge.

## Milestones

### Milestone 0: Discovery

- Confirm Codex provider config with current installed CLI.
- Confirm Claude Code env behavior with current installed CLI.
- Locate OpenClaw config format and preferred protocol.
- Confirm Node.js is available in target environments.

Deliverable: compatibility matrix in docs.

### Milestone 1: Gateway MVP

- Create project scaffold.
- Implement config loader.
- Implement local server.
- Implement OpenAI Chat Completions inbound to OpenAI-compatible upstream.
- Implement `/health`, `/v1/models`, and basic logging.

Deliverable: one local OpenAI-compatible endpoint that can call DeepSeek/DAP API.

### Milestone 2: Agent Setup

- Implement `setup codex` and `restore codex`.
- Implement `setup claude` and `restore claude`.
- Implement `model-switch <model-name>`.
- Implement `model-switch restore`.
- Add backups and dry-run diff preview.
- Add `doctor`.

Deliverable: one-command model switching and restore.

### Milestone 3: Anthropic Compatibility

- Implement Anthropic Messages inbound endpoint.
- Map Claude Code message requests to selected upstream.
- Support streaming enough for Claude Code.
- Add smoke tests using local CLI calls where possible.

Deliverable: Claude Code can use the gateway as its provider.

### Milestone 4: Better Routing

- Add model aliases and active route switching.
- Add fallback route on provider error/rate limit.
- Add per-agent default aliases.
- Add lightweight usage logs.

Deliverable: practical day-to-day model switching.

### Milestone 5: OpenClaw and UI

- Add OpenClaw adapter after config discovery.
- Add small local web UI or terminal UI.
- Add import/export of provider profiles.

Deliverable: broader agent support and easier operation.

## Initial Acceptance Tests

1. `model-switch serve` starts on `127.0.0.1`.
2. `curl /health` returns healthy status.
3. OpenAI-compatible chat request returns a model response.
4. Claude-style Messages request returns a model response.
5. `model-switch cheap-coder` changes Codex and Claude defaults to the local gateway model.
6. `model-switch restore` restores Codex and Claude to their captured original configs.
7. `model-switch setup codex --dry-run` shows only intended config edits.
8. `model-switch setup claude --dry-run` redacts all secrets.
9. `model-switch restore codex` restores byte-for-byte from backup.
10. `model-switch restore claude` restores byte-for-byte from backup.
11. `model-switch install` installs a runnable command without touching agent configs.
12. `model-switch uninstall` removes installed artifacts and leaves user data intact.
13. `model-switch uninstall --purge` removes project data only after confirmation and never deletes Codex/Claude configs.
