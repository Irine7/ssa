import { writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { boundedText, document } from "./audit-document.ts";
import { signPortfolioContext } from "./portfolio-signature.ts";

const usage = "pnpm audit:sign-context --purpose manifest|request --input FILE --private-key FILE --out FILE";
try {
  const { values } = parseArgs({ options: { purpose: { type: "string" }, input: { type: "string" },
    "private-key": { type: "string" }, out: { type: "string" }, help: { type: "boolean" } } });
  if (values.help) console.log(usage);
  else {
    if (!values.input || !values["private-key"] || !values.out || (values.purpose !== "manifest" && values.purpose !== "request")) {
      throw new Error("INVALID_ARGUMENTS");
    }
    const unsigned = await document(values.input);
    const envelope = signPortfolioContext(values.purpose === "manifest" ? "MANIFEST" : "AUDIT_REQUEST",
      unsigned, await boundedText(values["private-key"], 8192));
    await writeFile(values.out, JSON.stringify(envelope, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  }
} catch (error) {
  if (error instanceof Error && error.message === "INVALID_ARGUMENTS") console.error(usage);
  else console.error("The document signature could not be written. Check the context, Ed25519 key file and output path.");
  process.exitCode = 3;
}
