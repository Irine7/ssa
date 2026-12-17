import { Workspace } from "../../../src/ui/workspace.tsx";

export default async function Page({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ run?: string }>;
}) {
  const [{ id }, { run }] = await Promise.all([params, searchParams]);
  return <Workspace view={{ page: "detail", run, orderId: id }} />;
}
