import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const apiRoot = fileURLToPath(new URL("..", import.meta.url));
const TEST_NAV_ORACLE_SECRET = "SBBEEQSCIJBEEQSCIJBEEQSCIJBEEQSCIJBEEQSCIJBEEQSCIJBEE5BQ";

function newestMtimeMs(dir: string): number {
  let newest = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      newest = Math.max(newest, newestMtimeMs(path));
    } else if (entry.name.endsWith(".ts")) {
      newest = Math.max(newest, statSync(path).mtimeMs);
    }
  }
  return newest;
}

function needsCompile(): boolean {
  const distMain = resolve(apiRoot, "dist/main.js");
  if (!existsSync(distMain)) return true;
  return newestMtimeMs(resolve(apiRoot, "src")) > statSync(distMain).mtimeMs;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      server.close(() => resolve(port));
    });
  });
}

async function waitForHealth(port: number, child: ChildProcess, stderr: () => string) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`API exited before boot (${child.exitCode}): ${stderr()}`);
    }
    try {
      const res = await fetch(`http://127.0.0.1:${port}/v1/health`);
      if (res.ok) return (await res.json()) as { ok: boolean };
    } catch {
      // server still starting
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`API did not become healthy: ${stderr()}`);
}

describe("AppModule smoke boot (compiled CJS, real DI)", () => {
  let child: ChildProcess | undefined;
  let port = 0;
  let stderr = "";
  let health: { ok: boolean } = { ok: false };

  beforeAll(async () => {
    if (needsCompile()) {
      execFileSync(
        process.execPath,
        [require.resolve("typescript/bin/tsc"), "-p", "tsconfig.json"],
        { cwd: apiRoot, stdio: "pipe" },
      );
    }
    port = await freePort();
    child = spawn(process.execPath, ["dist/main.js"], {
      cwd: apiRoot,
      env: {
        ...process.env,
        API_PORT: String(port),
        JWT_SECRET: process.env.JWT_SECRET ?? "smoke-test-secret-at-least-16-chars",
        NAV_ORACLE_SECRET: process.env.NAV_ORACLE_SECRET ?? TEST_NAV_ORACLE_SECRET,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stderr?.on("data", (chunk) => {
      stderr += String(chunk);
    });
    health = await waitForHealth(port, child, () => stderr);
  }, 60_000);

  afterAll(() => {
    child?.kill("SIGTERM");
  });

  it("boots the real AppModule and serves /v1/health", () => {
    expect(health.ok).toBe(true);
  });

  it("fails to start when NAV_ORACLE_SECRET is missing", async () => {
    const missingPort = await freePort();
    const result = await new Promise<{ code: number | null; stderr: string }>((resolve) => {
      const missing = spawn(process.execPath, ["dist/main.js"], {
        cwd: apiRoot,
        env: {
          ...process.env,
          API_PORT: String(missingPort),
          JWT_SECRET: process.env.JWT_SECRET ?? "smoke-test-secret-at-least-16-chars",
          NAV_ORACLE_SECRET: "",
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let missingStderr = "";
      missing.stderr?.on("data", (chunk) => {
        missingStderr += String(chunk);
      });
      const timer = setTimeout(() => {
        missing.kill("SIGKILL");
        resolve({ code: null, stderr: missingStderr });
      }, 10_000);
      missing.on("close", (code) => {
        clearTimeout(timer);
        resolve({ code, stderr: missingStderr });
      });
    });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("NAV_ORACLE_SECRET is required");
  }, 20_000);
});
