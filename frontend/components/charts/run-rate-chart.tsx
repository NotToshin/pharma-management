"use client"

import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"

export interface RunRatePoint {
  month: string
  Revenue: number
  Collections: number
  Burn: number
}

export default function RunRateChart({ data }: { data: RunRatePoint[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={data} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
        <defs>
          <linearGradient id="colorBilled" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#23496D" stopOpacity={0.3} />
            <stop offset="95%" stopColor="#23496D" stopOpacity={0.0} />
          </linearGradient>
          <linearGradient id="colorCash" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#10b981" stopOpacity={0.25} />
            <stop offset="95%" stopColor="#10b981" stopOpacity={0.0} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
        <XAxis dataKey="month" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "#71717A" }} />
        <YAxis tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "#71717A" }} />
        <Tooltip
          cursor={{ stroke: "#e2e8f0" }}
          contentStyle={{ borderRadius: "10px", border: "1px solid #e2e8f0", fontSize: "11px" }}
          formatter={(val: any) => [`৳${val} Lakh`, ""]}
        />
        <Area type="monotone" dataKey="Revenue" stroke="#23496D" strokeWidth={2.5} fillOpacity={1} fill="url(#colorBilled)" />
        <Area type="monotone" dataKey="Collections" stroke="#10b981" strokeWidth={2} fillOpacity={1} fill="url(#colorCash)" />
        <Area type="monotone" dataKey="Burn" stroke="#cbd5e1" strokeWidth={1.5} fillOpacity={0} />
      </AreaChart>
    </ResponsiveContainer>
  )
}
