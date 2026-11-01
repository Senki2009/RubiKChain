import { SearchResults } from "../view";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  return <SearchResults input={(await searchParams).q ?? ""} />;
}
