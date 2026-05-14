# model-switch

Local AI model gateway and config switcher for coding agents.

The goal is to run one local endpoint for tools such as Codex, Claude Code, and OpenClaw, then switch the real upstream provider/model from this project instead of editing each tool's config manually.

## Current MVP

This repository currently ships a zero-dependency Node.js CLI:

```bash
node bin/model-switch.mjs doctor
node bin/model-switch.mjs v4-flash
node bin/model-switch.mjs serve
node bin/model-switch.mjs restore
```

Or install a user-level command:

```bash
node bin/model-switch.mjs install
model-switch v4-pro
model-switch v4-flash
model-switch dap-default
model-switch serve
model-switch restore
```

The first run creates `~/.model-switch/config.json`. Edit that file to add your real providers and model aliases.

This is an MVP for local use. Real upstream calls require you to configure the relevant API key environment variables and replace any placeholder model names in `~/.model-switch/config.json`.

## What It Does

- `model-switch <model-name>` backs up current Codex/Claude configs, then points them at the local gateway.
- `model-switch restore` restores the original captured configs.
- `model-switch serve` exposes:
  - `GET /health`
  - `GET /v1/models`
  - `POST /v1/chat/completions`
  - `POST /v1/responses`
  - `POST /v1/messages`
- The gateway rewrites the incoming `model` field to the selected upstream model and proxies the request.
- The built-in template includes `v4-pro`, `v4-flash`, and DAP examples using `DAP_API_KEY`.
- Codex ChatGPT auth is not managed or modified by this project.

See [docs/project-plan.md](docs/project-plan.md) for the project plan and remaining work.
