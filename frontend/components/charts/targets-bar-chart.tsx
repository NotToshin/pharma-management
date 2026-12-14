"use client"

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"

export interface TargetChartPoint {
  name: string
  fullName: string
  territory: string
  Target: number
  Achieved: number
  rate: number
  ordersCount: number
}

export default function TargetsBarChart({ data }: { data: TargetChartPoint[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} barGap={6} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
        <XAxis dataKey="name" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "#71717A" }} />
        <YAxis tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "#71717A" }} />
        <Tooltip
          cursor={{ fill: "transparent" }}
          content={({ active, payload }) => {
            if (active && payload && payload.length) {
              const data = payload[0].payload as TargetChartPoint
              return (
                <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-md">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-1.5">
                    <span className="text-xs font-bold text-slate-900">{data.fullName}</span>
                    <span className="text-[10px] font-medium text-[#0090FF]">{data.territory}</span>
                  </div>
                  <div className="mt-1.5 space-y-1 text-[11px]">
                    <p className="text-slate-500">
                      Target Quota: <span className="font-semibold text-slate-900">৳{data.Target} Lakh</span>
                    </p>
                    <p className="text-blue-600">
                      Realized Invoiced: <span className="font-semibold">৳{data.Achieved} Lakh</span>
                    </p>
                    <p className="font-semibold text-slate-800">Achievement Rate: {data.rate}%</p>
                    <p className="text-[10px] text-slate-400">Matching Orders: {data.ordersCount} fulfilled</p>
                  </div>
                </div>
              )
            }
            return null
          }}
        />
        <Bar dataKey="Target" fill="#cbd5e1" radius={[4, 4, 0, 0]} barSize={16} />
        <Bar dataKey="Achieved" fill="#0090FF" radius={[4, 4, 0, 0]} barSize={16} />
      </BarChart>
    </ResponsiveContainer>
  )
}
