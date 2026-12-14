"use client"

import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts"

export interface ExpenseSlice {
  category: string
  amount: number
}

export default function ExpenseMixChart({
  data,
  colors,
  formatCurrency,
}: {
  data: ExpenseSlice[]
  colors: string[]
  formatCurrency: (value: number) => string
}) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <PieChart>
        <Pie data={data} dataKey="amount" nameKey="category" innerRadius={50} outerRadius={78} paddingAngle={2}>
          {data.map((entry, index) => (
            <Cell key={entry.category} fill={colors[index % colors.length]} />
          ))}
        </Pie>
        <Tooltip
          formatter={(value) => formatCurrency(Number(value || 0))}
          contentStyle={{ borderRadius: 10, border: "1px solid #e2e8f0", fontSize: 11 }}
        />
      </PieChart>
    </ResponsiveContainer>
  )
}
