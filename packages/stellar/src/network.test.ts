import { Networks } from "@stellar/stellar-sdk";
import { expect, test } from "vitest";
import { requireTestnet } from "./index.ts";

test("both providers must identify the test network", () => {
  expect(requireTestnet(Networks.TESTNET, Networks.TESTNET)).toBe(Networks.TESTNET);
  expect(() => requireTestnet("other", Networks.TESTNET)).toThrow("NETWORK_MISMATCH");
  expect(() => requireTestnet(Networks.TESTNET, undefined)).toThrow("NETWORK_MISMATCH");
});
