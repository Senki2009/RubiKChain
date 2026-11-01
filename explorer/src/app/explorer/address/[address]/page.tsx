import { ExplorerView } from "../../view";
export default async function Page({
  params,
}: {
  params: Promise<{ address: string }>;
}) {
  return <ExplorerView kind="address" id={(await params).address} />;
}
