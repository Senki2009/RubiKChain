import { ExplorerView } from "../../view";
export default async function Page({
  params,
}: {
  params: Promise<{ heightOrHash: string }>;
}) {
  return <ExplorerView kind="block" id={(await params).heightOrHash} />;
}
