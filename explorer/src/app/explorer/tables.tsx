"use client";
import { memo, useMemo } from "react";
import Link from "next/link";
import {
  useReactTable,
  getCoreRowModel,
  flexRender,
  type ColumnDef,
} from "@tanstack/react-table";
import type { BlockSummary, Transfer } from "@/lib/node-api";
import { formatUnits } from "@/lib/format";
import { HashValue } from "./ui";
function Table<T>({
  data,
  columns,
  caption,
}: {
  data: T[];
  columns: ColumnDef<T>[];
  caption: string;
}) {
  const table = useReactTable({
    data,
    columns,
    getCoreRowModel: getCoreRowModel(),
  });
  return (
    <div
      className="scan-table-wrap"
      role="region"
      aria-label={caption}
      tabIndex={0}
    >
      <p className="scan-scroll-hint">Scroll horizontally for all columns.</p>
      <table className="scan-table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          {table.getHeaderGroups().map((group) => (
            <tr key={group.id}>
              {group.headers.map((header) => (
                <th scope="col" key={header.id}>
                  {flexRender(
                    header.column.columnDef.header,
                    header.getContext(),
                  )}
                </th>
              ))}
            </tr>
          ))}
        </thead>
        <tbody>
          {table.getRowModel().rows.map((row) => (
            <tr key={row.id}>
              {row.getVisibleCells().map((cell) => (
                <td key={cell.id}>
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export const BlockTable = memo(function BlockTable({ blocks }: { blocks: BlockSummary[] }) {
  const columns = useMemo<ColumnDef<BlockSummary>[]>(
    () => [
      {
        accessorKey: "height",
        header: "Height",
        cell: ({ row }) => (
          <Link
            className="scan-height"
            href={`/explorer/block/${row.original.height}`}
          >
            {formatUnits(row.original.height)}
          </Link>
        ),
      },
      {
        accessorKey: "id",
        header: "Block hash",
        cell: ({ row }) => <HashValue value={row.original.id} kind="block" />,
      },
      {
        accessorKey: "miner",
        header: "Miner",
        cell: ({ row }) => (
          <HashValue value={row.original.miner} kind="address" />
        ),
      },
      {
        accessorKey: "transaction_count",
        header: "Transfers",
        cell: ({ row }) => formatUnits(row.original.transaction_count),
      },
      {
        accessorKey: "nonce",
        header: "Nonce",
        cell: ({ row }) => formatUnits(row.original.nonce),
      },
    ],
    [],
  );
  return (
    <Table
      data={blocks}
      columns={columns}
      caption="Canonical blocks, newest first"
    />
  );
});
import { Amount } from "@/components/network";

export function TransferTable({ transfers, caption = "Transfers included in observed blocks; open a transaction to check current confirmation status" }: { transfers: Transfer[]; caption?: string }) {
  const columns = useMemo<ColumnDef<Transfer>[]>(
    () => [
      {
        accessorKey: "id",
        header: "Transaction",
        cell: ({ row }) => <HashValue value={row.original.id} kind="tx" />,
      },
      {
        accessorKey: "sender",
        header: "From",
        cell: ({ row }) => (
          <HashValue value={row.original.sender} kind="address" />
        ),
      },
      {
        accessorKey: "recipient",
        header: "To",
        cell: ({ row }) => (
          <HashValue value={row.original.recipient} kind="address" />
        ),
      },
      {
        accessorKey: "amount",
        header: "Amount",
        cell: ({ row }) => <Amount value={row.original.amount} chainId={row.original.chain_id} />,
      },
      {
        accessorKey: "fee",
        header: "Fee",
        cell: ({ row }) => <Amount value={row.original.fee} chainId={row.original.chain_id} />,
      },
    ],
    [],
  );
  return transfers.length ? (
    <Table
      data={transfers}
      columns={columns}
      caption={caption}
    />
  ) : (
    <p className="scan-empty">No transfers in this block selection.</p>
  );
}
