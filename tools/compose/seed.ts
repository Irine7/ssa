import { loadCapture } from "../../apps/web/src/capture.ts";
import { connect } from "../../packages/db/src/index.ts";
import { importReplay } from "../../packages/db/src/replay.ts";

const db = connect(process.env.DATABASE_URL!);
try {
  const replay = await importReplay(db, loadCapture("sale-1042-v1"), "4d8c0c6a-4f20-4b86-a0da-57e5d756fde3");
  console.log("Recorded demo", replay.runId, replay.completedSteps + "/" + replay.totalSteps);
} finally {
  await db.$disconnect();
}
