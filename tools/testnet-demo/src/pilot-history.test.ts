import { expect, test } from "vitest";
import { fixture } from "./audit-test-fixture.ts";
import { comparePilotHistory } from "./pilot-history.ts";

test("backfill requires both RPC providers to independently cover the same anchored window", async () => {
  const mock = fixture();
  const backup = "https://secondary.example.test/";
  const a = mock.transport();
  const b = mock.transport();
  const captures = { primary: [], secondary: [] };
  const matched = await comparePilotHistory(mock.request(104), backup, captures,
    (url, init) => (String(url) === backup ? b : a).transport(url, init));
  expect(matched.status).toBe("AGREED");
  expect(matched.transactions.map(row => row.txHash)).toEqual(mock.payments.map(row => row.txHash));
  expect(captures.primary.length).toBe(captures.secondary.length);

  const expired = mock.transport((method, _cursor, page) => {
    if (method === "getLedgers") page.oldestLedger = 101;
    return undefined;
  });
  const gap = await comparePilotHistory(mock.request(104), backup, { primary: [], secondary: [] },
    (url, init) => (String(url) === backup ? expired : a).transport(url, init));
  expect(gap).toMatchObject({ status: "INCONCLUSIVE", secondary: { reason: "HISTORY_UNAVAILABLE" }, transactions: [] });
});
