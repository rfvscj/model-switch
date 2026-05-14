#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const APP = "model-switch";
const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 4318;
const DEFAULT_TOKEN = "";
const CODEX_PROVIDER = "model-switch";

main(process.argv.slice(2)).catch((error) => {
  console.error(`error: ${error.message}`);
  process.exit(1);
});

async function main(args) {
  if (args.length === 0 || args[0] === "-h" || args[0] === "--help") {
    printHelp();
    return;
  }

  const [cmd, ...rest] = args;
  if (cmd === "serve") return serveCommand(rest);
  if (cmd === "status") return statusCommand();
  if (cmd === "restore") return restoreCommand(rest);
  if (cmd === "setup") return setupCommand(rest);
  if (cmd === "install") return installCommand(rest);
  if (cmd === "uninstall") return uninstallCommand(rest);
  if (cmd === "doctor") return doctorCommand();
  if (cmd === "model") return modelCommand(rest);
  if (cmd.startsWith("-")) throw new Error(`unknown option ${cmd}`);
  return switchModel(cmd);
}

function printHelp() {
  console.log(`model-switch

Usage:
  model-switch <model-name>        Switch Codex and Claude defaults to a configured model
  model-switch restore             Restore captured original Codex and Claude configs
  model-switch serve               Start the local gateway
  model-switch status              Show active model and config paths
  model-switch model list          List configured models
  model-switch setup codex --model <name> [--dry-run]
  model-switch setup claude --model <name> [--dry-run]
  model-switch restore codex|claude
  model-switch install             Install the command into ~/.local/bin
  model-switch uninstall [--target <path>] [--purge] Remove installed command; optionally remove project data
  model-switch doctor              Validate config and local files`);
}

function appPaths() {
  const home = os.homedir();
  const appHome = path.join(home, `.${APP}`);
  const binDir = path.join(home, ".local", "bin");
  return {
    home,
    appHome,
    configPath: path.join(appHome, "config.json"),
    statePath: path.join(appHome, "state.json"),
    baselineDir: path.join(appHome, "backups", "baseline"),
    historyDir: path.join(appHome, "backups", "history"),
    binDir,
    installPath: path.join(binDir, APP),
  };
}

function defaultConfig() {
  return {
    server: {
      host: DEFAULT_HOST,
      port: DEFAULT_PORT,
      token: DEFAULT_TOKEN,
    },
    models: {
      "v4-pro": {
        description: "DeepSeek V4 Pro. Set DEEPSEEK_API_KEY in your shell.",
        codex: {
          base_url: "https://api.deepseek.com/v1",
          api_key_env: "DEEPSEEK_API_KEY",
          model: "deepseek-v4-pro",
          protocol: "openai-chat",
        },
        claude: {
          base_url: "https://api.deepseek.com/anthropic",
          api_key_env: "DEEPSEEK_API_KEY",
          model: "deepseek-v4-pro",
          protocol: "anthropic",
        },
      },
      "v4-flash": {
        description: "DeepSeek V4 Flash. Set DEEPSEEK_API_KEY in your shell.",
        codex: {
          base_url: "https://api.deepseek.com/v1",
          api_key_env: "DEEPSEEK_API_KEY",
          model: "deepseek-v4-flash",
          protocol: "openai-chat",
        },
        claude: {
          base_url: "https://api.deepseek.com/anthropic",
          api_key_env: "DEEPSEEK_API_KEY",
          model: "deepseek-v4-flash",
          protocol: "anthropic",
        },
      },
      "dap-default": {
        description: "DAP OpenAI-compatible chat endpoint. Replace model with the real DAP model id.",
        codex: {
          base_url: "http://itokens.sourcefind.cn:10087/v1/chat/completions",
          api_key_env: "DAP_API_KEY",
          model: "replace-with-dap-model",
          protocol: "openai-chat",
        },
        claude: {
          base_url: "http://itokens.sourcefind.cn:10087/v1/chat/completions",
          api_key_env: "DAP_API_KEY",
          model: "replace-with-dap-model",
          protocol: "openai-chat",
        },
      },
      "dap-fast": {
        description: "DAP second model example. Rename and replace model with the real DAP model id.",
        codex: {
          base_url: "http://itokens.sourcefind.cn:10087/v1/chat/completions",
          api_key_env: "DAP_API_KEY",
          model: "replace-with-dap-fast-model",
          protocol: "openai-chat",
        },
        claude: {
          base_url: "http://itokens.sourcefind.cn:10087/v1/chat/completions",
          api_key_env: "DAP_API_KEY",
          model: "replace-with-dap-fast-model",
          protocol: "openai-chat",
        },
      },
    },
  };
}

function ensureConfig() {
  const paths = appPaths();
  fs.mkdirSync(paths.appHome, { recursive: true, mode: 0o700 });
  if (!fs.existsSync(paths.configPath)) {
    writeJson(paths.configPath, defaultConfig(), 0o600);
    console.log(`created default config: ${paths.configPath}`);
  }
  const config = readJson(paths.configPath);
  config.server ??= {};
  config.server.host ||= DEFAULT_HOST;
  config.server.port ||= DEFAULT_PORT;
  config.server.token ||= DEFAULT_TOKEN;
  if (!config.models || Object.keys(config.models).length === 0) {
    throw new Error(`${paths.configPath} has no models`);
  }
  return { config, paths };
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function writeJson(filePath, value, mode = 0o600) {
  const data = `${JSON.stringify(value, null, 2)}\n`;
  atomicWrite(filePath, data, mode);
}

function atomicWrite(filePath, data, mode = 0o600) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, data, { mode });
  fs.renameSync(tmp, filePath);
}

async function serveCommand(args) {
  const override = readOption(args, "--model");
  const { config, paths } = ensureConfig();
  let active = override;
  if (!active && fs.existsSync(paths.statePath)) {
    active = readJson(paths.statePath).active_model;
  }
  active ||= Object.keys(config.models).sort()[0];
  if (!config.models[active]) throw new Error(`active model ${active} is not configured`);

  const server = http.createServer((req, res) => {
    handleGateway(req, res, config, active).catch((error) => {
      res.writeHead(502, { "content-type": "text/plain" });
      res.end(error.message);
    });
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(config.server.port, config.server.host, resolve);
  });
  console.log(`model-switch serving ${active} on http://${config.server.host}:${config.server.port}`);
}

async function handleGateway(req, res, config, active) {
  const url = new URL(req.url ?? "/", `http://${config.server.host}:${config.server.port}`);
  if (req.method === "GET" && url.pathname === "/health") {
    return sendJson(res, 200, { ok: true, active_model: active });
  }
  if (req.method === "GET" && url.pathname === "/v1/models") {
    const data = Object.keys(config.models)
      .sort()
      .map((id) => ({ id, object: "model" }));
    return sendJson(res, 200, { object: "list", data });
  }
  if (config.server.token && !validBearer(req, config.server.token)) {
    res.writeHead(401, { "content-type": "text/plain" });
    res.end("unauthorized");
    return;
  }

  const model = config.models[active];
  if (url.pathname === "/v1/messages") {
    return proxyAnthropic(req, res, model.claude);
  }
  if (url.pathname === "/v1/chat/completions" || url.pathname === "/v1/responses") {
    return proxyRequest(req, res, model.codex, "openai");
  }
  res.writeHead(404, { "content-type": "text/plain" });
  res.end("not found");
}

function validBearer(req, token) {
  const auth = req.headers.authorization ?? "";
  return auth === `Bearer ${token}` || auth === token;
}

async function proxyRequest(req, res, upstream, kind) {
  if (!upstream?.base_url || !upstream?.model) {
    res.writeHead(502, { "content-type": "text/plain" });
    res.end(`selected model does not configure ${kind} upstream`);
    return;
  }
  const sourceUrl = new URL(req.url ?? "/", "http://localhost");
  const target = joinUrl(upstream.base_url, sourceUrl.pathname, sourceUrl.search);
  const raw = await readRequestBody(req);
  const body = rewriteModel(raw, upstream.model);
  const headers = { ...req.headers };
  delete headers.host;
  delete headers["content-length"];
  applyUpstreamAuth(headers, upstream, kind);

  const upstreamRes = await fetch(target, {
    method: req.method,
    headers,
    body: req.method === "GET" || req.method === "HEAD" ? undefined : body,
  });
  res.writeHead(upstreamRes.status, Object.fromEntries(upstreamRes.headers.entries()));
  if (upstreamRes.body) {
    for await (const chunk of upstreamRes.body) res.write(chunk);
  }
  res.end();
}

async function proxyAnthropic(req, res, upstream) {
  if (upstream?.protocol === "openai-chat" || endpointKind(upstream?.base_url) === "chat") {
    return proxyAnthropicToOpenAIChat(req, res, upstream);
  }
  return proxyRequest(req, res, upstream, "anthropic");
}

async function proxyAnthropicToOpenAIChat(req, res, upstream) {
  if (!upstream?.base_url || !upstream?.model) {
    res.writeHead(502, { "content-type": "text/plain" });
    res.end("selected model does not configure claude upstream");
    return;
  }
  const raw = await readRequestBody(req);
  const anthropic = JSON.parse(raw.toString("utf8") || "{}");
  const chat = anthropicToChat(anthropic, upstream.model);
  const target = joinUrl(upstream.base_url, "/v1/chat/completions", "");
  const headers = { ...req.headers, "content-type": "application/json" };
  delete headers.host;
  delete headers["content-length"];
  delete headers["anthropic-version"];
  applyUpstreamAuth(headers, upstream, "openai");
  const upstreamRes = await fetch(target, {
    method: "POST",
    headers,
    body: JSON.stringify(chat),
  });
  const responseText = await upstreamRes.text();
  if (!upstreamRes.ok) {
    res.writeHead(upstreamRes.status, { "content-type": upstreamRes.headers.get("content-type") || "text/plain" });
    res.end(responseText);
    return;
  }
  const chatResponse = JSON.parse(responseText || "{}");
  const text = chatResponse.choices?.[0]?.message?.content ?? "";
  const message = chatToAnthropicMessage(chatResponse, upstream.model, text);
  if (anthropic.stream) {
    return sendAnthropicStream(res, message, text);
  }
  sendJson(res, 200, message);
}

function anthropicToChat(input, model) {
  const messages = [];
  if (typeof input.system === "string" && input.system.trim()) {
    messages.push({ role: "system", content: input.system });
  }
  for (const msg of input.messages ?? []) {
    messages.push({
      role: msg.role === "assistant" ? "assistant" : "user",
      content: contentToText(msg.content),
    });
  }
  return {
    model,
    messages,
    max_tokens: input.max_tokens,
    temperature: input.temperature,
    stream: false,
  };
}

function contentToText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part?.type === "text") return part.text ?? "";
        return "";
      })
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

function chatToAnthropicMessage(chatResponse, model, text) {
  const usage = chatResponse.usage ?? {};
  return {
    id: chatResponse.id ?? `msg_${Date.now()}`,
    type: "message",
    role: "assistant",
    model,
    content: [{ type: "text", text }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: {
      input_tokens: usage.prompt_tokens ?? 0,
      output_tokens: usage.completion_tokens ?? 0,
    },
  };
}

function sendAnthropicStream(res, message, text) {
  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache",
    connection: "keep-alive",
  });
  writeSse(res, "message_start", { ...message, content: [] });
  writeSse(res, "content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
  if (text) {
    writeSse(res, "content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } });
  }
  writeSse(res, "content_block_stop", { type: "content_block_stop", index: 0 });
  writeSse(res, "message_delta", {
    type: "message_delta",
    delta: { stop_reason: message.stop_reason, stop_sequence: null },
    usage: { output_tokens: message.usage.output_tokens },
  });
  writeSse(res, "message_stop", { type: "message_stop" });
  res.end();
}

function writeSse(res, event, data) {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

function joinUrl(base, reqPath, search) {
  const url = new URL(base);
  let basePath = url.pathname.replace(/\/+$/, "");
  let nextPath = reqPath.replace(/^\/+/, "");
  const baseEndpoint = endpointKind(url.pathname);
  const nextEndpoint = endpointKind(reqPath);
  if (baseEndpoint && baseEndpoint === nextEndpoint) {
    url.search = search ?? "";
    return url.toString();
  }
  if (basePath.endsWith("/v1") && nextPath.startsWith("v1/")) {
    nextPath = nextPath.slice(3);
  }
  url.pathname = `${basePath}/${nextPath}`;
  url.search = search ?? "";
  return url.toString();
}

function endpointKind(value = "") {
  const normalized = value.replace(/\/+$/, "");
  if (normalized.endsWith("/v1/chat/completions")) return "chat";
  if (normalized.endsWith("/v1/responses")) return "responses";
  if (normalized.endsWith("/v1/messages")) return "messages";
  return "";
}

async function readRequestBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

function rewriteModel(raw, model) {
  try {
    const payload = JSON.parse(raw.toString("utf8") || "{}");
    payload.model = model;
    return JSON.stringify(payload);
  } catch {
    return raw;
  }
}

function applyUpstreamAuth(headers, upstream, kind) {
  const key = upstream.api_key || (upstream.api_key_env ? process.env[upstream.api_key_env] : "");
  delete headers.authorization;
  delete headers["x-api-key"];
  if (!key) return;
  if (kind === "anthropic") {
    headers["x-api-key"] = key;
    headers["anthropic-version"] ||= "2023-06-01";
  } else {
    headers.authorization = `Bearer ${key}`;
  }
}

function sendJson(res, status, value) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(`${JSON.stringify(value)}\n`);
}

function switchModel(name) {
  const { config, paths } = ensureConfig();
  if (!config.models[name]) {
    throw new Error(`model ${name} is not configured; run \`model-switch model list\``);
  }
  setupCodex(config, paths, name, false);
  setupClaude(config, paths, name, false);
  writeJson(paths.statePath, { active_model: name, switched_at: new Date().toISOString() });
  console.log(`switched Codex and Claude defaults to "${name}"`);
  console.log("start gateway with: model-switch serve");
}

function setupCommand(args) {
  const target = args[0];
  if (!target) throw new Error("usage: model-switch setup codex|claude --model <name> [--dry-run]");
  const model = readOption(args.slice(1), "--model");
  const dryRun = args.includes("--dry-run");
  if (!model) throw new Error("--model is required");
  const { config, paths } = ensureConfig();
  if (!config.models[model]) throw new Error(`model ${model} is not configured`);
  if (target === "codex") return setupCodex(config, paths, model, dryRun);
  if (target === "claude") return setupClaude(config, paths, model, dryRun);
  throw new Error(`unknown setup target ${target}`);
}

function setupCodex(config, paths, model, dryRun) {
  const configPath = path.join(paths.home, ".codex", "config.toml");
  const current = fs.existsSync(configPath) ? fs.readFileSync(configPath, "utf8") : "";
  const next = renderCodexConfig(current, config, paths, model);
  if (dryRun) {
    process.stdout.write(next);
    return;
  }
  ensureOriginBackup(paths, "codex", configPath);
  historyBackup(paths, "codex", configPath);
  atomicWrite(configPath, next, 0o600);
}

function renderCodexConfig(current, config, paths, model) {
  let lines = current.replace(/\r\n/g, "\n").split("\n");
  lines = removeTomlSection(lines, `model_providers.${CODEX_PROVIDER}`);
  lines = upsertTopLevelToml(lines, "model", JSON.stringify(model));
  lines = upsertTopLevelToml(lines, "model_provider", JSON.stringify(CODEX_PROVIDER));
  if (lines.length && lines.at(-1).trim() !== "") lines.push("");
  const baseUrl = `http://${config.server.host}:${config.server.port}/v1`;
  const wireAPI = config.models[model]?.codex?.protocol === "openai-chat" ? "chat" : "responses";
  lines.push(
    `[model_providers.${CODEX_PROVIDER}]`,
    `name = "model-switch"`,
    `base_url = ${JSON.stringify(baseUrl)}`,
    `wire_api = ${JSON.stringify(wireAPI)}`,
    "",
  );
  return `${lines.join("\n").replace(/\n+$/, "")}\n`;
}

function removeTomlSection(lines, section) {
  const header = `[${section}]`;
  const out = [];
  let skip = false;
  for (const line of lines) {
    const trim = line.trim();
    if (trim.startsWith("[") && trim.endsWith("]")) {
      skip = trim === header;
      if (skip) continue;
    }
    if (!skip) out.push(line);
  }
  return out;
}

function upsertTopLevelToml(lines, key, value) {
  const replacement = `${key} = ${value}`;
  let inSection = false;
  for (let i = 0; i < lines.length; i += 1) {
    const trim = lines[i].trim();
    if (trim.startsWith("[") && trim.endsWith("]")) inSection = true;
    if (!inSection && (trim.startsWith(`${key} `) || trim.startsWith(`${key}=`))) {
      lines[i] = replacement;
      return lines;
    }
  }
  let insert = 0;
  while (insert < lines.length && lines[insert].trim() !== "" && !lines[insert].trim().startsWith("[")) insert += 1;
  return [...lines.slice(0, insert), replacement, ...lines.slice(insert)];
}

function setupClaude(config, paths, model, dryRun) {
  const settingsPath = path.join(paths.home, ".claude", "settings.json");
  const settings = fs.existsSync(settingsPath) ? readJson(settingsPath) : {};
  const env = { ...(settings.env ?? {}) };
  env.ANTHROPIC_BASE_URL = `http://${config.server.host}:${config.server.port}`;
  env.ANTHROPIC_AUTH_TOKEN = config.server.token || "model-switch-local";
  delete env.ANTHROPIC_API_KEY;
  env.ANTHROPIC_MODEL = model;
  env.ANTHROPIC_DEFAULT_OPUS_MODEL = model;
  env.ANTHROPIC_DEFAULT_SONNET_MODEL = model;
  env.ANTHROPIC_DEFAULT_HAIKU_MODEL = model;
  env.CLAUDE_CODE_SUBAGENT_MODEL = model;
  settings.env = env;
  const data = `${JSON.stringify(settings, null, 2)}\n`;
  if (dryRun) {
    process.stdout.write(redactSecrets(data));
    return;
  }
  ensureOriginBackup(paths, "claude", settingsPath);
  historyBackup(paths, "claude", settingsPath);
  atomicWrite(settingsPath, data, 0o600);
}

function redactSecrets(text) {
  return text
    .split("\n")
    .map((line) => {
      if (/"[^"]*(API_KEY|AUTH_TOKEN|TOKEN|SECRET)[^"]*"\s*:/i.test(line)) {
        return line.replace(/:\s*"[^"]*"/, `: "[redacted]"`);
      }
      return line;
    })
    .join("\n");
}

function ensureOriginBackup(paths, tool, filePath) {
  const manifestPath = path.join(paths.baselineDir, tool, "manifest.json");
  if (fs.existsSync(manifestPath)) return;
  backupFile(path.join(paths.baselineDir, tool), tool, filePath);
}

function historyBackup(paths, tool, filePath) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  backupFile(path.join(paths.historyDir, stamp, tool), tool, filePath);
}

function backupFile(dir, tool, filePath) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const manifest = { tool, path: filePath, existed: false, created_at: new Date().toISOString() };
  if (fs.existsSync(filePath)) {
    const data = fs.readFileSync(filePath);
    manifest.existed = true;
    manifest.sha256 = crypto.createHash("sha256").update(data).digest("hex");
    fs.writeFileSync(path.join(dir, path.basename(filePath)), data, { mode: 0o600 });
  }
  writeJson(path.join(dir, "manifest.json"), manifest, 0o600);
}

function restoreCommand(args) {
  const target = args[0] ?? "all";
  const paths = appPaths();
  if (target === "all") {
    restoreTool(paths, "codex");
    restoreTool(paths, "claude");
  } else if (target === "codex" || target === "claude") {
    restoreTool(paths, target);
  } else {
    throw new Error("usage: model-switch restore [codex|claude]");
  }
  writeJson(paths.statePath, {}, 0o600);
  console.log("restored original configuration");
}

function restoreTool(paths, tool) {
  const dir = path.join(paths.baselineDir, tool);
  const manifestPath = path.join(dir, "manifest.json");
  if (!fs.existsSync(manifestPath)) {
    console.log(`${tool}: no restore baseline; skipped`);
    return;
  }
  const manifest = readJson(manifestPath);
  if (!manifest.existed) {
    if (fs.existsSync(manifest.path)) fs.rmSync(manifest.path);
    console.log(`${tool}: removed file created after baseline`);
    return;
  }
  const backupPath = path.join(dir, path.basename(manifest.path));
  const data = fs.readFileSync(backupPath);
  const sum = crypto.createHash("sha256").update(data).digest("hex");
  if (manifest.sha256 && manifest.sha256 !== sum) throw new Error(`${tool} backup checksum mismatch`);
  atomicWrite(manifest.path, data, 0o600);
  console.log(`${tool}: restored ${manifest.path}`);
}

function modelCommand(args) {
  if (args[0] !== "list") throw new Error("usage: model-switch model list");
  const { config } = ensureConfig();
  for (const name of Object.keys(config.models).sort()) {
    const desc = config.models[name].description;
    console.log(desc ? `${name}\t${desc}` : name);
  }
}

function statusCommand() {
  const { config, paths } = ensureConfig();
  const state = fs.existsSync(paths.statePath) ? readJson(paths.statePath) : {};
  console.log(`config: ${paths.configPath}`);
  console.log(`server: http://${config.server.host}:${config.server.port}`);
  console.log(`active model: ${state.active_model ?? "<none>"}`);
}

function doctorCommand() {
  const { config, paths } = ensureConfig();
  for (const [name, model] of Object.entries(config.models)) {
    if (!model.codex?.base_url && !model.claude?.base_url) throw new Error(`${name} has no upstreams`);
    if (model.codex?.base_url && !model.codex?.model) throw new Error(`${name} codex upstream missing model`);
    if (model.claude?.base_url && !model.claude?.model) throw new Error(`${name} claude upstream missing model`);
  }
  console.log(`config ok: ${paths.configPath}`);
  console.log(`models ok: ${Object.keys(config.models).length} configured`);
}

function installCommand(args) {
  const target = readOption(args, "--target");
  const { paths } = ensureConfig();
  const installPath = target || paths.installPath;
  fs.mkdirSync(path.dirname(installPath), { recursive: true });
  const currentFile = fileURLToPath(import.meta.url);
  const script = `#!/usr/bin/env bash\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(currentFile)} "$@"\n`;
  atomicWrite(installPath, script, 0o755);
  fs.chmodSync(installPath, 0o755);
  console.log(`installed: ${installPath}`);
  if (!process.env.PATH.split(path.delimiter).includes(path.dirname(installPath))) {
    console.log(`add to PATH: export PATH="${path.dirname(installPath)}:$PATH"`);
  }
}

function uninstallCommand(args) {
  const purge = args.includes("--purge");
  const force = args.includes("--force");
  const target = readOption(args, "--target");
  const paths = appPaths();
  const installPath = target || paths.installPath;
  const state = fs.existsSync(paths.statePath) ? readJson(paths.statePath) : {};
  if (state.active_model && !force) restoreCommand([]);
  if (fs.existsSync(installPath)) fs.rmSync(installPath);
  console.log(`removed command: ${installPath}`);
  if (purge) {
    fs.rmSync(paths.appHome, { recursive: true, force: true });
    console.log(`removed data: ${paths.appHome}`);
  } else {
    console.log(`kept data: ${paths.appHome}`);
  }
}

function readOption(args, name) {
  const index = args.indexOf(name);
  if (index === -1) return "";
  const value = args[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`${name} requires a value`);
  return value;
}
