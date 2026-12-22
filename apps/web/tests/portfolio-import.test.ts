import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { importPortfolioFiles } from "../src/portfolio-import.ts";

const fixtures = new URL("../../../fixtures/recorded/portfolio/", import.meta.url);
function file(name: string) {
  return new File([new Uint8Array(readFileSync(new URL(name, fixtures)))], name);
}

test("offline import matches the CLI's recorded-file calculation including the digest", async () => {
  const { result } = await importPortfolioFiles(file("manifest.json"), file("request.json"),
    [file("b.json"), file("a.json")], "VERIFIER_SUPPLIED");
  expect(result).toEqual(JSON.parse(readFileSync(new URL("offline-result.json", fixtures), "utf8")));
});

test("broken reports are rejected individually while valid claims remain available", async () => {
  const { result, files } = await importPortfolioFiles(file("manifest.json"), file("request.json"), [
    new File(["{"], "broken.json"), file("a.json"), new File(['{"a":1,"a":2}'], "duplicate.json"),
    file("b.json"), new File(["[".repeat(40) + "0" + "]".repeat(40)], "deep.json"),
    new File([new Uint8Array([0xff])], "invalid-utf8.json")
  ], "UNAUTHENTICATED");

  expect(files.map(report => report.status)).toEqual(["REJECTED", "ELIGIBLE", "REJECTED", "ELIGIBLE", "REJECTED", "REJECTED"]);
  expect(result).toMatchObject({ mode: "OFFLINE", portfolioOutcome: "INCONCLUSIVE", rangeCoverage: "NOT_RUN",
    receiptVerification: "NOT_RUN", summaryByAsset: [{ claimedOverlapDelta: "600000000", confirmedOverlapDelta: null }] });
});

test("missing reports, mismatched request and file limits have distinct results", async () => {
  const { result } = await importPortfolioFiles(file("split-manifest.json"), file("split-request.json"), [], "UNAUTHENTICATED");
  expect(result.reports).toEqual([]);
  expect(result.conflicts.map(conflict => conflict.code)).toEqual(["MISSING_REPORT", "MISSING_REPORT"]);
  expect(result.portfolioOutcome).toBe("INCONCLUSIVE");
  await expect(importPortfolioFiles(file("manifest.json"), file("split-request.json"), [], "UNAUTHENTICATED"))
    .rejects.toThrow("File digests disagree");
  const large = new File([new Uint8Array(2 * 1024 * 1024 + 1)], "large.json");
  await expect(importPortfolioFiles(file("manifest.json"), file("request.json"), [large], "UNAUTHENTICATED"))
    .rejects.toThrow("2 MiB");
  const withinLimit = new File([new Uint8Array(2 * 1024 * 1024)], "within.json");
  await expect(importPortfolioFiles(file("manifest.json"), file("request.json"), Array(8).fill(withinLimit), "UNAUTHENTICATED"))
    .rejects.toThrow("16 MiB");
  await expect(importPortfolioFiles(file("manifest.json"), file("request.json"), Array(16).fill(large), "UNAUTHENTICATED"))
    .rejects.toThrow("up to 15");
});
