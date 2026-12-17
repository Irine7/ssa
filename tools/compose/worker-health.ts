import { connect } from "../../packages/db/src/index.ts";
import { workerReady } from "../../packages/db/src/worker.ts";

const db = connect(process.env.DATABASE_URL!);
try {
  if (!await workerReady(db, new Date())) process.exitCode = 1;
} catch {
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
