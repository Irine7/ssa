"use client";
import { useEffect, useState } from "react";
import { get, message } from "./api.ts";

export function useResource<T>(path: string | null, schema: { parse(input: unknown): T }, interval = 0) {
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
          setResult(previous => ({
            ...(previous?.path === requestPath ? previous : {}), path: requestPath, failure: message(error), stale: true
          }));
        }
      } finally {
        clearTimeout(timeout);
        if (interval && active) {
          timer = setTimeout(refresh, Math.min(30_000, interval * 2 ** Math.min(failures, 3)));
        }
      }
    }
    void refresh();
    return () => { active = false; request?.abort(); clearTimeout(timer); clearTimeout(expiry); };
  }, [path, schema, interval, revision]);
  return { ...(result?.path === path ? result : {}), retry: () => setRevision(value => value + 1) };
}
