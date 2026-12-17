import { Workspace } from "../../src/ui/workspace.tsx";
import type { ReviewFilters } from "../../src/ui/review.tsx";

export default async function Page({ searchParams }: { searchParams: Promise<{ run?: string } & ReviewFilters> }) {
  const { run, ...filters } = await searchParams;
  return <Workspace view={{ page: "exceptions", run, filters }} />;
}
