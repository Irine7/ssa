import { Workspace } from "../../src/ui/workspace.tsx";
import example from "../../../../fixtures/recorded/wrong-issuer/sale-1043-v1.json";

export default async function Page({ searchParams }: { searchParams: Promise<{ run?: string }> }) {
  const { run } = await searchParams;
  return <Workspace view={{ page: "demo", run, example: {
    expectedIssuer: example.order.asset.issuer, observedIssuer: example.capture.operation.issuer,
    amount: example.capture.operation.amount, received: example.result.received,
    hash: example.capture.operation.hash, ledger: example.capture.operation.ledger
  } }} />;
}
