"use client"

import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"

export interface ProfitTrendPoint {
  month: string
  revenue: number
  operatingExpenses: number
  netProfit: number
}

export default function ProfitTrendChart({
  data,
  compactCurrency,
  formatSignedCurrency,
}: {
  data: ProfitTrendPoint[]
  compactCurrency: (value: number) => string
  formatSignedCurrency: (value: number) => string
}) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart data={data} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
        <XAxis dataKey="month" tick={{ fontSize: 10, fill: "#64748b" }} axisLine={false} tickLine={false} />
        <YAxis tickFormatter={compactCurrency} tick={{ fontSize: 10, fill: "#94a3b8" }} axisLine={false} tickLine={false} />
        <Tooltip
          formatter={(value, name) => [formatSignedCurrency(Number(value || 0)), String(name || "")]}
          contentStyle={{ borderRadius: 10, border: "1px solid #e2e8f0", fontSize: 11 }}
        />
        <Legend
          content={() => (
            <div className="flex flex-wrap items-center justify-center gap-4 pt-2 text-[10px] text-slate-500">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm bg-[#0090FF]" /> Revenue
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm bg-amber-500" /> Operating expenses
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-0.5 w-4 rounded-full bg-emerald-500" /> Net profit
              </span>
            </div>
          )}
        />
        <Bar dataKey="revenue" name="Revenue" fill="#0090FF" radius={[3, 3, 0, 0]} maxBarSize={18} />
        <Bar dataKey="operatingExpenses" name="Operating expenses" fill="#f59e0b" radius={[3, 3, 0, 0]} maxBarSize={18} />
        <Line type="monotone" dataKey="netProfit" name="Net profit" stroke="#10b981" strokeWidth={2} dot={{ r: 2 }} />
      </ComposedChart>
    </ResponsiveContainer>
  )
}
