"use client";
import { useEffect, useState } from "react";
import { ApiError, get, message } from "./api.ts";

export function useResource<T>(path: string | null, schema: { parse(input: unknown): T }, interval = 0, retryUnavailable = false) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ path: string; value?: T; failure?: string; stale?: boolean }>();
  useEffect(() => {
    if (path === null) return;
    const requestPath = path;
    let active = true;
    let request: AbortController;
    let timer: ReturnType<typeof setTimeout>;
    let expiry: ReturnType<typeof setTimeout>;
    let failures = 0;
    async function refresh() {
      const current = new AbortController();
      request = current;
      const timeout = setTimeout(() => current.abort(), 10_000);
      let delay = interval;
      try {
        const value = await get(requestPath, schema, current.signal);
        if (!active) return;
        failures = 0;
        setResult({ path: requestPath, value });
        clearTimeout(expiry);
        if (interval) expiry = setTimeout(() => setResult(previous =>
          previous?.path === requestPath ? { ...previous, stale: true } : previous
        ), interval * 3);
      } catch (error) {
        if (active) {
          failures++;
          if (retryUnavailable && (current.signal.aborted || error instanceof TypeError ||
            error instanceof ApiError && ["SERVICE_UNAVAILABLE", "DATABASE_UNAVAILABLE"].includes(error.code))) {
            delay ||= 1000;
          }
          setResult(previous => ({
            ...(previous?.path === requestPath ? previous : {}), path: requestPath, failure: message(error), stale: true
          }));
        }
      } finally {
        clearTimeout(timeout);
        if (delay && active) {
          timer = setTimeout(refresh, Math.min(30_000, delay * 2 ** Math.min(failures, 3)));
        }
      }
    }
    void refresh();
    return () => { active = false; request?.abort(); clearTimeout(timer); clearTimeout(expiry); };
  }, [path, schema, interval, revision, retryUnavailable]);
  return { ...(result?.path === path ? result : {}), retry: () => setRevision(value => value + 1) };
}
