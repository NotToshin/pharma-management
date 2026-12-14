"use client"

import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts"

export interface DivisionShareItem {
  name: string
  value: number
  revenueFormatted: string
  color: string
}

export default function SharePieChart({ data, chartKey }: { data: DivisionShareItem[]; chartKey: string }) {
  return (
    <ResponsiveContainer width="100%" height={180}>
      <PieChart key={chartKey}>
        <Pie
          data={data}
          cx="50%"
          cy="50%"
          innerRadius={50}
          outerRadius={75}
          paddingAngle={3}
          dataKey="value"
          isAnimationActive={true}
          animationDuration={1200}
          animationEasing="ease-out"
        >
          {data.map((entry, index) => (
            <Cell key={`cell-${index}`} fill={entry.color} stroke="#ffffff" strokeWidth={2} />
          ))}
        </Pie>
        <Tooltip
          contentStyle={{ borderRadius: "8px", border: "1px solid #e2e8f0", fontSize: "11px" }}
          formatter={(val: any, _name: any, item: any) => [
            `${val}% (${item.payload.revenueFormatted || ""})`,
            "Market Share",
          ]}
        />
      </PieChart>
    </ResponsiveContainer>
  )
}
