import { Workspace } from "../../src/ui/workspace.tsx";

export const metadata = { title: "Full Orbit | SSA" };

export default async function Page({ searchParams }: { searchParams: Promise<{ run?: string }> }) {
  const { run } = await searchParams;
  return <Workspace view={{ page: "orbit", run }} />;
}
