"use client";
import { useEffect, useState } from "react";
import { get, message } from "./api.ts";

export function useResource<T>(path: string, schema: { parse(input: unknown): T }, interval = 0) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ path: string; value?: T; failure?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    let pending = false;
    async function refresh() {
      if (pending) return;
      pending = true;
      try {
        const value = await get(path, schema, controller.signal);
        if (!controller.signal.aborted) setResult({ path, value });
      } catch (error) {
        if (!controller.signal.aborted) {
          setResult(previous => ({
            ...(previous?.path === path ? previous : {}), path, failure: message(error)
          }));
        }
      } finally {
        pending = false;
      }
    }
    void refresh();
    const timer = interval ? setInterval(refresh, interval) : undefined;
    return () => { controller.abort(); clearInterval(timer); };
  }, [path, schema, interval, revision]);
  return { ...(result?.path === path ? result : {}), retry: () => setRevision(value => value + 1) };
}
