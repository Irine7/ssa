import { readdir, readFile } from "node:fs/promises";

const secrets = await Promise.all(["/run/ssa-auth/secret", "/run/ssa-db/password"].map(path => readFile(path, "utf8")));
const values = secrets.map(value => Buffer.from(value.trim()));
if (values.some(value => value.length < 32)) throw new Error("Missing runtime credential");

function check(bytes: Buffer) {
  if (values.some(value => bytes.includes(value))) throw new Error("Runtime credential leaked");
}

for (const entry of await readdir("apps/web/.next/static", { recursive: true, withFileTypes: true })) {
  if (entry.isFile()) check(await readFile(entry.parentPath + "/" + entry.name));
}
for (const path of ["/", "/api/v1/runs", "/api/v1/health"]) {
  const response = await fetch("http://web:3000" + path);
  if (!response.ok) throw new Error("Runtime audit endpoint unavailable");
  check(Buffer.from(JSON.stringify([...response.headers])));
  check(Buffer.from(await response.arrayBuffer()));
}
const logs: Buffer[] = [];
for await (const chunk of process.stdin) logs.push(chunk);
check(Buffer.concat(logs));
console.log("No generated credentials in browser assets, HTTP responses or container logs.");
