import { Workspace } from "../../../src/ui/workspace.tsx";

export default async function Page({ searchParams }: { searchParams: Promise<{ run?: string }> }) {
  const { run } = await searchParams;
  return <Workspace view={{ page: "new", run }} />;
}
