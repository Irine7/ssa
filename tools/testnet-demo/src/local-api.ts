import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { authorization } from "@ssa/contracts/local";
import { prefix } from "@ssa/contracts/v1";

function apiClient(origin: string, secret: string, transport = origin) {
  function headers(path: string, raw: string, key = "") {
    return {
      "Content-Type": "application/json",
      Authorization: authorization(secret, path, key, raw),
      ...(key && { "Idempotency-Key": key })
    };
  }
  function localUrl(path: string) {
    const target = new URL(path, transport);
    if (target.origin !== transport || !target.pathname.startsWith(prefix + "/")) throw new Error("Non-local API path");
    return target;
  }
  function get(path: string) {
    return fetch(localUrl(path), { redirect: "error", signal: AbortSignal.timeout(10_000) });
  }
  async function post(path: string, value: unknown, key = "") {
    const body = JSON.stringify(value);
    return fetch(localUrl(path), {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000), headers: headers(path, body, key), body
    });
  }
  return { origin, post, get, headers };
}

export async function connectComposeApi() {
  const origin = process.env.SSA_ORIGIN;
  if (!origin || !/^http:\/\/127\.0\.0\.1:[0-9]+$/.test(origin) || process.env.SSA_COMPOSE_API !== "http://web:3000") {
    throw new Error("COMPOSE_API_REQUIRED");
  }
  const secret = await readFile("/run/ssa-auth/secret", "utf8");
  return apiClient(origin, secret, process.env.SSA_COMPOSE_API);
}

export type ApiClient = ReturnType<typeof apiClient>;

export async function startLocalApi() {
  const app = new URL("../../../apps/web/", import.meta.url);
  const next = createRequire(new URL("package.json", app)).resolve("next/dist/bin/next");
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = String((probe.address() as { port: number }).port);
  probe.close();
  await once(probe, "close");

  const origin = "http://127.0.0.1:" + port;
  const secret = randomBytes(32).toString("hex");
  const server = spawn(process.execPath, [next, "start", "-H", "127.0.0.1", "-p", port], {
    cwd: app, stdio: ["ignore", "inherit", "inherit"],
    env: { ...process.env, NODE_ENV: "production", SSA_ORIGIN: origin, SSA_LOCAL_SECRET: secret }
  });
  const exited = once(server, "exit");
  async function stop() {
    if (server.exitCode === null && server.signalCode === null) server.kill("SIGTERM");
    await exited;
  }
  try {
    for (let i = 0; i < 80 && server.exitCode === null; i++) {
      const response = await fetch(origin + prefix + "/runs?limit=1", {
        redirect: "error", signal: AbortSignal.timeout(2000)
      }).catch(() => undefined);
      if (response?.ok) return { ...apiClient(origin, secret), stop, exited };
      if (response) throw new Error("Run discovery failed with HTTP " + response.status);
      await sleep(125);
    }
    throw new Error("The local API did not start");
  } catch (error) {
    await stop();
    throw error;
  }
}

export type LocalApi = Awaited<ReturnType<typeof startLocalApi>>;

export function startLocalWorker() {
  const entry = new URL("../../../apps/worker/src/main.ts", import.meta.url);
  const child = spawn(process.execPath, [fileURLToPath(entry)], { stdio: "inherit" });
  const exited = once(child, "exit");
  return {
    exited,
    async stop() {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
      await exited;
    }
  };
}
