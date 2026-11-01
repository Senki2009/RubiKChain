import { ExplorerView } from "../../view";
export default async function Page({
  params,
}: {
  params: Promise<{ hash: string }>;
}) {
  return <ExplorerView kind="tx" id={(await params).hash} />;
}
