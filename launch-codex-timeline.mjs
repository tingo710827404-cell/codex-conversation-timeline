#!/usr/bin/env node

import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "node:child_process";

const here = dirname(fileURLToPath(import.meta.url));
const logDir = join(here, "logs");
const logPath = join(logDir, "launcher.log");
const injectorPath = join(here, "inject-timeline.mjs");
const timelineScriptPath = join(here, "codex-conversation-timeline.user.js");
const port = Number(process.env.CODEX_TIMELINE_DEBUG_PORT || 9229);

if (process.argv.includes("--validate")) {
  const codex = resolveCodexExe();
  console.log(JSON.stringify({
    node: process.execPath,
    codexExe: codex,
    port,
    injectorPath,
    timelineScriptPath,
  }, null, 2));
  process.exit(0);
}

main().catch((error) => {
  log(`launcher.error ${error.stack || error.message || String(error)}`);
  console.error(error.message || String(error));
  process.exit(1);
});

async function main() {
  ensureFiles();
  const codexExe = resolveCodexExe();
  log(`launcher.start codex=${codexExe} port=${port}`);

  if (!(await cdpHasInjectablePage())) {
    launchOrWakeCodex(codexExe);
  } else {
    log("cdp.ready_existing");
  }

  const ready = await waitForCdp(25_000);
  if (!ready) {
    const message = [
      "Codex 已尝试启动/唤醒，但 Timeline 还不能注入。",
      "通常是因为 Codex 已经用普通方式打开，新的调试端口参数被现有实例忽略。",
      "请完全退出 Codex，然后重新双击桌面上的 Codex Timeline。",
    ].join("\n");
    log("cdp.not_ready");
    console.error(message);
    process.exit(2);
  }

  const result = spawnSync(process.execPath, [
    injectorPath,
    "--port",
    String(port),
    "--script",
    timelineScriptPath,
    "--timeout",
    "30000",
  ], {
    cwd: here,
    encoding: "utf8",
    stdio: "pipe",
  });

  if (result.stdout.trim()) log(`injector.stdout ${result.stdout.trim()}`);
  if (result.stderr.trim()) log(`injector.stderr ${result.stderr.trim()}`);
  if (result.status !== 0) {
    console.error(result.stderr.trim() || result.stdout.trim() || "Timeline 注入失败。");
    process.exit(result.status || 1);
  }

  console.log("Codex Timeline 已启动并注入。");
}

function ensureFiles() {
  for (const file of [injectorPath, timelineScriptPath]) {
    if (!existsSync(file)) throw new Error(`Required file not found: ${file}`);
  }
}

function resolveCodexExe() {
  const explicit = process.env.CODEX_TIMELINE_CODEX_EXE;
  if (explicit && existsSync(explicit)) return explicit;

  const ps = [
    "$pkg = Get-AppxPackage -Name OpenAI.Codex -ErrorAction SilentlyContinue | Select-Object -First 1",
    "if ($pkg) {",
    "  $exe = Join-Path $pkg.InstallLocation 'app\\Codex.exe'",
    "  if (Test-Path -LiteralPath $exe) { Write-Output $exe }",
    "}",
  ].join("; ");
  const result = spawnSync("powershell.exe", ["-NoProfile", "-Command", ps], {
    encoding: "utf8",
    windowsHide: false,
  });
  const found = String(result.stdout || "").trim().split(/\r?\n/).filter(Boolean).pop();
  if (found && existsSync(found)) return found;

  throw new Error("Codex.exe not found. Set CODEX_TIMELINE_CODEX_EXE to the Codex.exe path.");
}

function launchOrWakeCodex(codexExe) {
  const args = [
    `--remote-debugging-port=${port}`,
    `--remote-allow-origins=http://127.0.0.1:${port}`,
  ];
  log(`launch_or_wake args=${args.join(" ")}`);
  const child = spawn(codexExe, args, {
    cwd: dirname(codexExe),
    detached: true,
    stdio: "ignore",
    windowsHide: false,
  });
  child.on("error", (error) => log(`launch.error ${error.message}`));
  child.unref();
}

async function cdpTargets() {
  const urls = [
    `http://127.0.0.1:${port}/json`,
    `http://[::1]:${port}/json`,
  ];
  for (const url of urls) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1200) });
      if (!response.ok) continue;
      const value = await response.json();
      return Array.isArray(value) ? value : [];
    } catch (_) {}
  }
  return [];
}

async function cdpHasInjectablePage() {
  const targets = await cdpTargets();
  return targets.some((target) => (
    target?.webSocketDebuggerUrl
    && (!target.type || target.type === "page" || target.type === "webview" || target.type === "other")
  ));
}

async function waitForCdp(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await cdpHasInjectablePage()) return true;
    await sleep(500);
  }
  return false;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function log(message) {
  try {
    mkdirSync(logDir, { recursive: true });
    appendFileSync(logPath, `[${new Date().toISOString()}] ${message}\n`, "utf8");
  } catch (_) {}
}
