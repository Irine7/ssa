import { Workspace } from "../../src/ui/workspace.tsx";

export default async function Page({ searchParams }: {
  searchParams: Promise<{ run?: string; externalId?: string; amountState?: string; balance?: string; cursor?: string }>;
}) {
  const { run, externalId, amountState, balance, cursor } = await searchParams;
  return <Workspace view={{ page: "orders", run, filters: { externalId, amountState, balance, cursor } }} />;
}
