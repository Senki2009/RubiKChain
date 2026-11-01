"use client";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import type { BlockSummary } from "@/lib/node-api";
export default function Activity({ blocks }: { blocks: BlockSummary[] }) {
  const data = [...blocks]
    .reverse()
    .map((b) => ({ height: b.height, transfers: Number(b.transaction_count) }));
  return (
    <div
      className="scan-chart"
      role="img"
      aria-label={`Transfers per block: ${data.map((d) => `height ${d.height}: ${d.transfers}`).join(", ")}`}
    >
      <ResponsiveContainer width="100%" height={170}>
        <BarChart
          data={data}
          margin={{ top: 12, right: 8, left: -25, bottom: 0 }}
          accessibilityLayer
        >
          <XAxis
            dataKey="height"
            axisLine={false}
            tickLine={false}
            tick={{ fill: "#60605b", fontSize: 11 }}
          />
          <YAxis
            allowDecimals={false}
            axisLine={false}
            tickLine={false}
            tick={{ fill: "#60605b", fontSize: 11 }}
          />
          <Tooltip
            cursor={{ fill: "#e8e7e0" }}
            labelFormatter={(label) => `Block ${label}`}
            contentStyle={{
              background: "#f5f4f0",
              border: "1px solid #cecdc6",
              borderRadius: 0,
              fontSize: 12,
            }}
          />
          <Bar
            dataKey="transfers"
            name="Transfers"
            fill="#111111"
            maxBarSize={30}
            isAnimationActive={false}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
