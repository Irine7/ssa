import { expect, test } from "vitest";
import { encodeCsv } from "../src/csv.ts";

test("CSV quotes delimiters and neutralizes spreadsheet formulas after leading whitespace", () => {
  expect(encodeCsv([["name", "memo", "amount"], ["a,\"b\"", "line\nnext", "0.0000001"],
    ["=1+1", "  -2", "+3", "@sum", "\ttext", "\rtext", "\ntext", "＋1", null, 0, true]])).toBe(
    '"name","memo","amount"\r\n"a,""b""","line\nnext","0.0000001"\r\n' +
    '"\'=1+1","\'  -2","\'+3","\'@sum","\'\ttext","\'\rtext","\'\ntext","\'＋1","","0","true"\r\n');
});
