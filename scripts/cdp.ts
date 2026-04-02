import { execSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import process from "node:process";

type PendingRequest = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout> | null;
};

type CdpSendOptions = {
  sessionId?: string;
  timeoutMs?: number;
};

type ChromeTargetInfo = {
  targetId: string;
  url: string;
  type: string;
};

export interface ChromeSession {
  cdp: CdpConnection;
  sessionId: string;
  targetId: string;
}

const CHROME_CANDIDATES = {
  darwin: [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
    "/Applications/Google Chrome Beta.app/Contents/MacOS/Google Chrome Beta",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  ],
  win32: [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  ],
  default: [
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/snap/bin/chromium",
    "/usr/bin/microsoft-edge",
  ],
};

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseDevToolsActivePort(filePath: string): { port: number; wsPath: string } | null {
  try {
    const content = fs.readFileSync(filePath, "utf8");
    const [portLine, wsPathLine] = content.split(/\r?\n/);
    const port = Number.parseInt(portLine ?? "", 10);
    if (!port || !wsPathLine) {
      return null;
    }
    return { port, wsPath: wsPathLine.trim() };
  } catch {
    return null;
  }
}

async function fetchJson<T>(url: string, timeoutMs = 5000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) {
      throw new Error(`Request failed: ${response.status} ${response.statusText}`);
    }
    return await response.json() as T;
  } finally {
    clearTimeout(timer);
  }
}

async function isDebugPortReady(port: number): Promise<boolean> {
  try {
    const version = await fetchJson<{ webSocketDebuggerUrl?: string }>(
      `http://127.0.0.1:${port}/json/version`,
      3000,
    );
    return Boolean(version.webSocketDebuggerUrl);
  } catch {
    return false;
  }
}

let cachedWslHome: string | null | undefined;
function wslWindowsHome(): string | null {
  if (cachedWslHome !== undefined) {
    return cachedWslHome;
  }

  if (!process.env.WSL_DISTRO_NAME) {
    cachedWslHome = null;
    return null;
  }

  try {
    const raw = execSync('cmd.exe /C "echo %USERPROFILE%"', {
      encoding: "utf8",
      timeout: 5000,
    }).trim().replace(/\r/g, "");
    cachedWslHome = execSync(`wslpath -u "${raw}"`, {
      encoding: "utf8",
      timeout: 5000,
    }).trim() || null;
  } catch {
    cachedWslHome = null;
  }

  return cachedWslHome;
}

export function resolveChromeProfileDir(options: {
  env?: Record<string, string | undefined>;
  homeDir?: string;
  platform?: NodeJS.Platform;
} = {}): string {
  const env = options.env ?? process.env;
  const homeDir = options.homeDir ?? os.homedir();
  const platform = options.platform ?? process.platform;
  const override = env.WECHAT_BROWSER_PROFILE_DIR?.trim();

  if (override) {
    return path.resolve(override);
  }

  if (platform === "darwin") {
    return path.join(homeDir, "Library", "Application Support", "post-to-wechat", "chrome-profile");
  }

  if (platform === "win32") {
    return path.join(
      env.APPDATA ?? path.join(homeDir, "AppData", "Roaming"),
      "post-to-wechat",
      "chrome-profile",
    );
  }

  const wslHome = wslWindowsHome();
  if (wslHome) {
    return path.join(wslHome, ".local", "share", "post-to-wechat", "chrome-profile");
  }

  return path.join(
    env.XDG_DATA_HOME ?? path.join(homeDir, ".local", "share"),
    "post-to-wechat",
    "chrome-profile",
  );
}

export function getDefaultProfileDir(): string {
  return resolveChromeProfileDir();
}

export function findChromeExecutable(chromePathOverride?: string): string | undefined {
  const explicit = chromePathOverride?.trim() || process.env.WECHAT_BROWSER_CHROME_PATH?.trim();
  if (explicit && fs.existsSync(explicit)) {
    return explicit;
  }

  const candidates = process.platform === "darwin"
    ? CHROME_CANDIDATES.darwin
    : process.platform === "win32"
      ? CHROME_CANDIDATES.win32
      : CHROME_CANDIDATES.default;

  return candidates.find((candidate) => fs.existsSync(candidate));
}

export async function getFreePort(): Promise<number> {
  const fixed = Number.parseInt(process.env.WECHAT_BROWSER_DEBUG_PORT ?? "", 10);
  if (Number.isInteger(fixed) && fixed > 0) {
    return fixed;
  }

  return await new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close(() => reject(new Error("Unable to allocate free port.")));
        return;
      }
      const port = address.port;
      server.close((error) => {
        if (error) {
          reject(error);
        } else {
          resolve(port);
        }
      });
    });
  });
}

export async function waitForChromeDebugPort(port: number, timeoutMs: number): Promise<string> {
  const start = Date.now();
  let lastError: unknown = null;

  while (Date.now() - start < timeoutMs) {
    try {
      const version = await fetchJson<{ webSocketDebuggerUrl?: string }>(
        `http://127.0.0.1:${port}/json/version`,
        3000,
      );
      if (version.webSocketDebuggerUrl) {
        return version.webSocketDebuggerUrl;
      }
      lastError = new Error("Missing webSocketDebuggerUrl");
    } catch (error) {
      lastError = error;
    }
    await sleep(200);
  }

  throw new Error(
    `Chrome debug port not ready: ${lastError instanceof Error ? lastError.message : "timeout"}`,
  );
}

export class CdpConnection {
  private ws: WebSocket;
  private nextId = 0;
  private pending = new Map<number, PendingRequest>();

  private constructor(ws: WebSocket) {
    this.ws = ws;

    this.ws.addEventListener("message", (event) => {
      try {
        const raw = typeof event.data === "string"
          ? event.data
          : new TextDecoder().decode(event.data as ArrayBuffer);
        const message = JSON.parse(raw) as {
          id?: number;
          result?: unknown;
          error?: { message?: string };
        };

        if (!message.id) {
          return;
        }

        const pending = this.pending.get(message.id);
        if (!pending) {
          return;
        }

        this.pending.delete(message.id);
        if (pending.timer) {
          clearTimeout(pending.timer);
        }

        if (message.error?.message) {
          pending.reject(new Error(message.error.message));
        } else {
          pending.resolve(message.result);
        }
      } catch {
        // Ignore malformed events.
      }
    });

    this.ws.addEventListener("close", () => {
      for (const [id, pending] of this.pending.entries()) {
        this.pending.delete(id);
        if (pending.timer) {
          clearTimeout(pending.timer);
        }
        pending.reject(new Error("CDP connection closed."));
      }
    });
  }

  static async connect(url: string, timeoutMs: number): Promise<CdpConnection> {
    const ws = new WebSocket(url);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("CDP connection timeout.")), timeoutMs);
      ws.addEventListener("open", () => {
        clearTimeout(timer);
        resolve();
      });
      ws.addEventListener("error", () => {
        clearTimeout(timer);
        reject(new Error("CDP connection failed."));
      });
    });
    return new CdpConnection(ws);
  }

  async send<T = unknown>(
    method: string,
    params?: Record<string, unknown>,
    options?: CdpSendOptions,
  ): Promise<T> {
    const id = ++this.nextId;
    const payload: Record<string, unknown> = { id, method };
    if (params) {
      payload.params = params;
    }
    if (options?.sessionId) {
      payload.sessionId = options.sessionId;
    }

    const result = await new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, options?.timeoutMs ?? 15000);

      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify(payload));
    });

    return result as T;
  }

  close(): void {
    try {
      this.ws.close();
    } catch {
      // Ignore close errors.
    }
  }
}

export async function tryConnectExisting(port: number): Promise<CdpConnection | null> {
  try {
    const wsUrl = await waitForChromeDebugPort(port, 5000);
    return await CdpConnection.connect(wsUrl, 5000);
  } catch {
    return null;
  }
}

export async function findExistingChromeDebugPort(profileDir = getDefaultProfileDir()): Promise<number | null> {
  const activePort = parseDevToolsActivePort(path.join(profileDir, "DevToolsActivePort"));
  if (activePort && await isDebugPortReady(activePort.port)) {
    return activePort.port;
  }

  if (process.platform === "win32") {
    return null;
  }

  try {
    const result = spawnSync("ps", ["aux"], { encoding: "utf8", timeout: 5000 });
    if (result.status !== 0 || !result.stdout) {
      return null;
    }

    const lines = result.stdout
      .split("\n")
      .filter((line) => line.includes(profileDir) && line.includes("--remote-debugging-port="));

    for (const line of lines) {
      const match = line.match(/--remote-debugging-port=(\d+)/);
      const port = Number.parseInt(match?.[1] ?? "", 10);
      if (port > 0 && await isDebugPortReady(port)) {
        return port;
      }
    }
  } catch {
    return null;
  }

  return null;
}

export async function launchChrome(
  url: string,
  profileDir = getDefaultProfileDir(),
  chromePathOverride?: string,
): Promise<{ cdp: CdpConnection; chrome: ChildProcess }> {
  const chromePath = findChromeExecutable(chromePathOverride);
  if (!chromePath) {
    throw new Error("Chrome not found. Set WECHAT_BROWSER_CHROME_PATH.");
  }

  await fs.promises.mkdir(profileDir, { recursive: true });
  const port = await getFreePort();
  const chrome = spawn(
    chromePath,
    [
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profileDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-blink-features=AutomationControlled",
      "--start-maximized",
      url,
    ],
    { stdio: "ignore" },
  );

  const wsUrl = await waitForChromeDebugPort(port, 30000);
  const cdp = await CdpConnection.connect(wsUrl, 30000);
  return { cdp, chrome };
}

export async function getPageSession(cdp: CdpConnection, urlPattern: string): Promise<ChromeSession> {
  const targets = await cdp.send<{ targetInfos: ChromeTargetInfo[] }>("Target.getTargets");
  const pageTarget = targets.targetInfos.find((target) => target.type === "page" && target.url.includes(urlPattern));
  if (!pageTarget) {
    throw new Error(`Page not found: ${urlPattern}`);
  }

  const { sessionId } = await cdp.send<{ sessionId: string }>("Target.attachToTarget", {
    targetId: pageTarget.targetId,
    flatten: true,
  });

  await cdp.send("Page.enable", {}, { sessionId });
  await cdp.send("Runtime.enable", {}, { sessionId });
  await cdp.send("DOM.enable", {}, { sessionId });

  return { cdp, sessionId, targetId: pageTarget.targetId };
}

export async function waitForNewTab(
  cdp: CdpConnection,
  initialIds: Set<string>,
  urlPattern: string,
  timeoutMs = 30000,
): Promise<string> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const targets = await cdp.send<{ targetInfos: ChromeTargetInfo[] }>("Target.getTargets");
    const newTarget = targets.targetInfos.find((target) => (
      target.type === "page" &&
      !initialIds.has(target.targetId) &&
      target.url.includes(urlPattern)
    ));
    if (newTarget) {
      return newTarget.targetId;
    }
    await sleep(500);
  }

  throw new Error(`New tab not found: ${urlPattern}`);
}

export async function clickElement(session: ChromeSession, selector: string): Promise<void> {
  const position = await session.cdp.send<{ result: { value: string } }>("Runtime.evaluate", {
    expression: `
      (function() {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return "null";
        el.scrollIntoView({ block: "center" });
        const rect = el.getBoundingClientRect();
        return JSON.stringify({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
      })()
    `,
    returnByValue: true,
  }, { sessionId: session.sessionId });

  if (position.result.value === "null") {
    throw new Error(`Element not found: ${selector}`);
  }

  const point = JSON.parse(position.result.value);
  await session.cdp.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: point.x,
    y: point.y,
    button: "left",
    clickCount: 1,
  }, { sessionId: session.sessionId });
  await sleep(50);
  await session.cdp.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: point.x,
    y: point.y,
    button: "left",
    clickCount: 1,
  }, { sessionId: session.sessionId });
}

export async function evaluate<T = unknown>(session: ChromeSession, expression: string): Promise<T> {
  const result = await session.cdp.send<{ result: { value: T } }>("Runtime.evaluate", {
    expression,
    returnByValue: true,
  }, { sessionId: session.sessionId });

  return result.result.value;
}
