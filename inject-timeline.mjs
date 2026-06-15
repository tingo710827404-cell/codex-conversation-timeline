#!/usr/bin/env node

import { readFile } from "node:fs/promises";

const args = parseArgs(process.argv.slice(2));
const port = Number(args.port || process.env.CODEX_TIMELINE_DEBUG_PORT || 9229);
const scriptPath = args.script || new URL("./codex-conversation-timeline.user.js", import.meta.url).pathname;
const timeoutMs = Number(args.timeout || 30000);
const retryDelayMs = Number(args.retryDelay || 500);

function parseArgs(argv) {
  const parsed = {};
  for (let index = 0; index < argv.length; index += 1) {
    const item = argv[index];
    if (!item.startsWith("--")) continue;
    const key = item.slice(2);
    const next = argv[index + 1];
    if (!next || next.startsWith("--")) {
      parsed[key] = "true";
    } else {
      parsed[key] = next;
      index += 1;
    }
  }
  return parsed;
}

async function listTargets(debugPort) {
  const urls = [
    `http://127.0.0.1:${debugPort}/json`,
    `http://[::1]:${debugPort}/json`,
  ];
  const errors = [];
  for (const url of urls) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
      return await response.json();
    } catch (error) {
      errors.push(`${url}: ${error.message}`);
    }
  }
  throw new Error(`Cannot read CDP targets: ${errors.join("; ")}`);
}

function pickTarget(targets) {
  const pages = targets.filter((target) => (
    target.type === "page" && typeof target.webSocketDebuggerUrl === "string" && target.webSocketDebuggerUrl
  ));
  const codex = pages.find((target) => {
    const haystack = `${target.title || ""} ${target.url || ""}`.toLowerCase();
    return haystack.includes("codex");
  });
  if (codex) return codex;
  if (pages.length) return pages[0];
  throw new Error("No injectable page target found");
}

async function inject(webSocketDebuggerUrl, scriptSource) {
  const client = await CdpClient.connect(webSocketDebuggerUrl);
  try {
    await client.send("Runtime.enable", {});
    await client.send("Page.enable", {});
    await client.send("Page.addScriptToEvaluateOnNewDocument", { source: scriptSource });
    const result = await client.send("Runtime.evaluate", {
      expression: scriptSource,
      awaitPromise: false,
      returnByValue: true,
      allowUnsafeEvalBlockedByCSP: true,
    });
    const exception = result?.exceptionDetails?.text || result?.exceptionDetails?.exception?.description;
    if (exception) throw new Error(`Timeline script threw during injection: ${exception}`);
  } finally {
    client.close();
  }
}

class CdpClient {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    this.socket.addEventListener("message", (event) => this.onMessage(event));
    this.socket.addEventListener("close", () => this.rejectAll(new Error("CDP websocket closed")));
    this.socket.addEventListener("error", () => this.rejectAll(new Error("CDP websocket error")));
  }

  static async connect(url) {
    const socket = new WebSocket(url);
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Timed out connecting to CDP websocket")), 5000);
      socket.addEventListener("open", () => {
        clearTimeout(timeout);
        resolve();
      }, { once: true });
      socket.addEventListener("error", () => {
        clearTimeout(timeout);
        reject(new Error("Failed to connect to CDP websocket"));
      }, { once: true });
    });
    return new CdpClient(socket);
  }

  send(method, params) {
    const id = this.nextId;
    this.nextId += 1;
    const payload = JSON.stringify({ id, method, params });
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timed out waiting for CDP method ${method}`));
      }, 5000);
      this.pending.set(id, { resolve, reject, timeout, method });
      this.socket.send(payload);
    });
  }

  onMessage(event) {
    let message;
    try {
      message = JSON.parse(event.data);
    } catch (_) {
      return;
    }
    if (!message.id || !this.pending.has(message.id)) return;
    const pending = this.pending.get(message.id);
    this.pending.delete(message.id);
    clearTimeout(pending.timeout);
    if (message.error) {
      pending.reject(new Error(`CDP ${pending.method} failed: ${message.error.message || JSON.stringify(message.error)}`));
    } else {
      pending.resolve(message.result || {});
    }
  }

  rejectAll(error) {
    for (const [id, pending] of this.pending.entries()) {
      clearTimeout(pending.timeout);
      pending.reject(error);
      this.pending.delete(id);
    }
  }

  close() {
    try {
      this.socket.close();
    } catch (_) {}
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid debug port: ${args.port}`);
  }

  const source = await readFile(scriptPath, "utf8");
  const deadline = Date.now() + timeoutMs;
  let lastError = null;

  while (Date.now() < deadline) {
    try {
      const targets = await listTargets(port);
      const target = pickTarget(targets);
      await inject(target.webSocketDebuggerUrl, source);
      console.log(JSON.stringify({
        status: "ok",
        port,
        target: {
          id: target.id,
          title: target.title,
          url: target.url,
        },
      }));
      return;
    } catch (error) {
      lastError = error;
      await sleep(retryDelayMs);
    }
  }

  throw new Error(lastError?.message || "Timed out waiting for an injectable Codex page");
}

main().catch((error) => {
  console.error(JSON.stringify({
    status: "failed",
    port,
    message: error?.message || String(error),
  }));
  process.exit(1);
});
