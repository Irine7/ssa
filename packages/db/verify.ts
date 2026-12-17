import { connect } from "./src/index.ts";
import { verifySnapshots } from "./src/integrity.ts";

const db = connect(process.env.DATABASE_URL!);
try {
  await verifySnapshots(db);
  console.log("Snapshot totals match allocations.");
} finally {
  await db.$disconnect();
}
