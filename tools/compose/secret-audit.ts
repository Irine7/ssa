import { execFileSync, spawnSync } from "node:child_process";

// Report filenames only. A matching line could itself contain a credential.
const patterns = [
  "(^|[^A-Z2-7])S[A-Z2-7]{55}([^A-Z2-7]|$)",
  "-----BEGIN ([A-Z0-9]+ )*PRIVATE KEY-----",
  "postgres(ql)?://[^:@/ ]+:[a-zA-Z0-9._~-]{12,}@",
  "gh[pousr]_[A-Za-z0-9_]{36,}|github_pat_[A-Za-z0-9_]{36,}|AKIA[A-Z0-9]{16}"
].join("|");
const commits = process.argv.includes("--history")
  ? execFileSync("git", ["rev-list", "--all"], { encoding: "utf8" }).trim().split("\n").filter(Boolean) : [];
for (const revision of ["", ...commits]) {
  const result = spawnSync("git", ["grep", "-I", "-l", "-E", "-e", patterns, ...(revision ? [revision] : []), "--", "."],
    { encoding: "utf8" });
  if (result.status === 0) {
    console.error("Credential pattern found in a tracked file:", result.stdout.trim());
    process.exitCode = 1;
  } else if (result.status !== 1) {
    throw new Error("Credential scan could not read tracked files");
  }
}
if (!process.exitCode) console.log("Credential pattern scan passed for tracked files and " + commits.length + " commits.");
