import { mkdir, readFile, writeFile } from "node:fs/promises";

export async function writePublicFixture(path: URL, value: unknown) {
  await mkdir(new URL("./", path), { recursive: true });
  const json = JSON.stringify(value, null, 2) + "\n";
  try {
    await writeFile(path, json, { flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST" || await readFile(path, "utf8") !== json) {
      throw new Error("FIXTURE_ALREADY_EXISTS");
    }
  }
}
