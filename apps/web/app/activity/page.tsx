import { Workspace } from "../../src/ui/workspace.tsx";
import type { ActivityFilters } from "../../src/ui/activity.tsx";

export default async function Page({ searchParams }: { searchParams: Promise<{ run?: string } & ActivityFilters> }) {
  const { run, ...filters } = await searchParams;
  return <Workspace view={{ page: "activity", run, filters }} />;
}
