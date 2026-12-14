"use client"

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"

export interface ZoneBarItem {
  zone: string
  fullZone: string
  sales: number
  salesRaw: number
}

export default function ZoneBarChart({ data, chartKey }: { data: ZoneBarItem[]; chartKey: string }) {
  return (
    <ResponsiveContainer width="100%" height={260}>
      <BarChart key={chartKey} data={data} margin={{ top: 10, right: 10, left: -15, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
        <XAxis dataKey="zone" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "#64748b" }} />
        <YAxis tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "#64748b" }} />
        <Tooltip
          cursor={{ fill: "rgba(241, 245, 249, 0.6)" }}
          contentStyle={{
            borderRadius: "8px",
            border: "1px solid #e2e8f0",
            fontSize: "12px",
            boxShadow: "0 4px 6px -1px rgba(0, 0, 0, 0.05)",
          }}
          formatter={(value: any, _name: any, item: any) => [
            `৳${value} Lakh (৳${(item.payload.salesRaw || 0).toLocaleString("en-IN")})`,
            "Sales Volume",
          ]}
          labelFormatter={(label, payload) => {
            const full = payload?.[0]?.payload?.fullZone || label
            return `Territory Hub: ${full}`
          }}
        />
        <Bar
          dataKey="sales"
          fill="#0090FF"
          radius={[6, 6, 0, 0]}
          barSize={28}
          isAnimationActive={true}
          animationDuration={1200}
          animationEasing="ease-out"
        />
      </BarChart>
    </ResponsiveContainer>
  )
}
