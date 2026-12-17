import { Workspace } from "../../src/ui/workspace.tsx";

export default async function Page({ searchParams }: {
  searchParams: Promise<{ run?: string; externalId?: string; amountState?: string; cursor?: string }>;
}) {
  const { run, externalId, amountState, cursor } = await searchParams;
  return <Workspace view={{ page: "orders", run, externalId, state: amountState, cursor }} />;
}
