"use client"

import * as React from "react"
import * as XLSX from "xlsx"
import { toast } from "sonner"
import {
  ArrowDownRight,
  ArrowUpRight,
  BadgeDollarSign,
  Download,
  Info,
  Landmark,
  Minus,
  Percent,
  RefreshCw,
  TrendingDown,
  TrendingUp,
  Wallet,
} from "lucide-react"
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"

import { apiFetch } from "@/lib/api"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { DateRangePicker, type DateRange } from "@/components/ui/date-range-picker"
import {
  Skeleton,
  SkeletonChartCard,
  SkeletonKpiGrid,
  SkeletonStatus,
  SkeletonTableCard,
} from "@/components/ui/skeleton"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"

const PIE_COLORS = ["#0090FF", "#10b981", "#f59e0b", "#8b5cf6", "#ef4444", "#14b8a6", "#64748b", "#ec4899"]

type PnlSummary = {
  revenue: number
  cogs: number
  grossProfit: number
  grossMarginPct: number
  payroll: number
  payrollPaid: number
  payrollPending: number
  otherOperatingExpenses: number
  writeOffs: number
  totalOperatingExpenses: number
  netProfit: number
  netMarginPct: number
  invoiceCount: number
  averageOrderValue: number
  cogsCoveragePct: number
  cogsEstimated: boolean
  unmatchedLines: number
  expenseCount: number
}

type PnlResponse = {
  period: {
    from: string
    to: string
    label: string
    days: number
    previousFrom: string
    previousTo: string
    previousLabel: string
  }
  summary: PnlSummary
  previous: PnlSummary & {
    revenueChangePct: number
    grossProfitChangePct: number
    netProfitChangePct: number
    totalOperatingExpensesChangePct: number
  }
  statement: Array<{ key: string; label: string; amount: number; kind: "income" | "expense" | "subtotal" | "total" }>
  expenseBreakdown: Array<{ category: string; amount: number; count: number }>
  territory: Array<{
    territory: string
    revenue: number
    cogs: number
    grossProfit: number
    marginPct: number
    invoiceCount: number
  }>
  topClients: Array<{
    client: string
    revenue: number
    grossProfit: number
    marginPct: number
    invoiceCount: number
  }>
  trend: Array<{
    month: string
    period: string
    revenue: number
    cogs: number
    operatingExpenses: number
    netProfit: number
  }>
  notes: string[]
}

function pad(value: number) {
  return String(value).padStart(2, "0")
}

function isoDate(date: Date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function firstOfMonth(date = new Date()) {
  return new Date(date.getFullYear(), date.getMonth(), 1)
}

function lastOfMonth(date = new Date()) {
  return new Date(date.getFullYear(), date.getMonth() + 1, 0)
}

function formatCurrency(value: number) {
  return `৳${Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`
}

function formatSignedCurrency(value: number) {
  return `${value < 0 ? "−" : ""}৳${Math.abs(Number(value || 0)).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`
}

function compactCurrency(value: number) {
  const amount = Math.abs(Number(value || 0))
  if (amount >= 10000000) return `৳${(amount / 10000000).toFixed(1)}Cr`
  if (amount >= 100000) return `৳${(amount / 100000).toFixed(1)}L`
  if (amount >= 1000) return `৳${(amount / 1000).toFixed(0)}k`
  return `৳${amount.toFixed(0)}`
}

function ChangeIndicator({ value, invert = false }: { value: number; invert?: boolean }) {
  if (!Number.isFinite(value) || Math.abs(value) < 0.01) {
    return (
      <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-slate-400">
        <Minus className="h-3 w-3" /> 0.0%
      </span>
    )
  }
  const positive = invert ? value < 0 : value > 0
  const Icon = value > 0 ? ArrowUpRight : ArrowDownRight
  return (
    <span
      className={`inline-flex items-center gap-0.5 text-[10px] font-semibold ${
        positive ? "text-emerald-600" : "text-rose-600"
      }`}
    >
      <Icon className="h-3 w-3" />
      {Math.abs(value).toFixed(1)}%
    </span>
  )
}

function KpiCard({
  label,
  value,
  detail,
  change,
  invertChange = false,
  icon: Icon,
  tone = "blue",
  valueClassName = "text-slate-900",
}: {
  label: string
  value: string
  detail: string
  change?: number
  invertChange?: boolean
  icon: React.ElementType
  tone?: "blue" | "emerald" | "amber" | "rose" | "slate"
  valueClassName?: string
}) {
  const tones = {
    blue: "bg-blue-50/80 text-[#0090FF] ring-1 ring-blue-100",
    emerald: "bg-emerald-50/80 text-emerald-600 ring-1 ring-emerald-100",
    amber: "bg-amber-50/80 text-amber-600 ring-1 ring-amber-100",
    rose: "bg-rose-50/80 text-rose-600 ring-1 ring-rose-100",
    slate: "bg-slate-100 text-slate-600 ring-1 ring-slate-200",
  }
  return (
    <Card className="border-slate-200 bg-white p-4 shadow-none">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[10px] font-bold tracking-[0.12em] text-slate-400 uppercase">{label}</p>
        <span className={`flex h-8 w-8 items-center justify-center rounded-lg ${tones[tone]}`}>
          <Icon className="h-3.5 w-3.5" />
        </span>
      </div>
      <p className={`mt-2 font-mono text-2xl font-extrabold tracking-tight ${valueClassName}`}>{value}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {change !== undefined && <ChangeIndicator value={change} invert={invertChange} />}
        <span className="text-[10px] text-slate-400">{detail}</span>
      </div>
    </Card>
  )
}

export default function ProfitLossPage() {
  const today = React.useMemo(() => new Date(), [])
  const [preset, setPreset] = React.useState("this-year")
  const [range, setRange] = React.useState<DateRange>(() => ({
    from: new Date(today.getFullYear(), 0, 1),
    to: new Date(today.getFullYear(), 11, 31),
  }))
  const [data, setData] = React.useState<PnlResponse | null>(null)
  const [isLoading, setIsLoading] = React.useState(true)
  const [isRefreshing, setIsRefreshing] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  const fromIso = isoDate(range.from || new Date(today.getFullYear(), 0, 1))
  const toIso = isoDate(range.to || new Date(today.getFullYear(), 11, 31))

  const load = React.useCallback(
    async (quiet = false) => {
      if (fromIso > toIso) {
        setError("The start date must be before the end date.")
        setIsLoading(false)
        return
      }
      if (quiet) setIsRefreshing(true)
      else setIsLoading(true)
      setError(null)
      try {
        const response = await apiFetch(`/profit-loss?from=${fromIso}&to=${toIso}`, { cache: "no-store" })
        const json = await response.json().catch(() => null)
        if (!response.ok) throw new Error(json?.message || "Unable to load profit and loss.")
        setData(json.data)
      } catch (err) {
        const message = err instanceof Error ? err.message : "Unable to load profit and loss."
        setError(message)
        toast.error(message)
      } finally {
        setIsLoading(false)
        setIsRefreshing(false)
      }
    },
    [fromIso, toIso]
  )

  React.useEffect(() => {
    void load()
  }, [load])

  const applyPreset = (value: string) => {
    setPreset(value)
    const now = new Date()
    if (value === "this-year") {
      setRange({
        from: new Date(now.getFullYear(), 0, 1),
        to: new Date(now.getFullYear(), 11, 31),
      })
    } else if (value === "this-month") {
      setRange({ from: firstOfMonth(now), to: now })
    } else if (value === "last-month") {
      const previous = new Date(now.getFullYear(), now.getMonth() - 1, 1)
      setRange({ from: firstOfMonth(previous), to: lastOfMonth(previous) })
    } else if (value === "last-6-months") {
      setRange({
        from: new Date(now.getFullYear(), now.getMonth() - 5, 1),
        to: now,
      })
    }
  }

  const handleExport = () => {
    if (!data) return
    const summaryRows = [
      ["Profit & Loss Statement"],
      ["Period", data.period.label],
      ["Previous period", data.period.previousLabel],
      ["Revenue (BDT)", data.summary.revenue],
      ["Cost of goods sold (estimated) (BDT)", data.summary.cogs],
      ["Gross profit (BDT)", data.summary.grossProfit],
      ["Gross margin (%)", data.summary.grossMarginPct],
      ["Payroll (BDT)", data.summary.payroll],
      ["Operating expenses (BDT)", data.summary.otherOperatingExpenses],
      ["Inventory write-offs (BDT)", data.summary.writeOffs],
      ["Total operating expenses (BDT)", data.summary.totalOperatingExpenses],
      ["Net profit (BDT)", data.summary.netProfit],
      ["Net margin (%)", data.summary.netMarginPct],
      ["Invoices", data.summary.invoiceCount],
      ["Average order value (BDT)", data.summary.averageOrderValue],
      ["COGS coverage (%)", data.summary.cogsCoveragePct],
    ]
    const statementRows = [["Line", "Amount (BDT)"], ...data.statement.map((row) => [row.label, row.amount])]
    const trendRows = [
      ["Month", "Revenue", "COGS", "Operating expenses", "Net profit"],
      ...data.trend.map((row) => [row.period, row.revenue, row.cogs, row.operatingExpenses, row.netProfit]),
    ]
    const territoryRows = [
      ["Territory", "Invoices", "Revenue", "COGS", "Gross profit", "Margin %"],
      ...data.territory.map((row) => [row.territory, row.invoiceCount, row.revenue, row.cogs, row.grossProfit, row.marginPct]),
    ]
    const expenseRows = [
      ["Category", "Count", "Amount (BDT)"],
      ...data.expenseBreakdown.map((row) => [row.category, row.count, row.amount]),
    ]

    const workbook = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(summaryRows), "Summary")
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(statementRows), "Statement")
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(trendRows), "12-Month Trend")
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(territoryRows), "Territory")
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(expenseRows), "Expenses")
    XLSX.writeFile(workbook, `Profit-Loss-${data.period.from}-to-${data.period.to}.xlsx`)
    toast.success("Profit & loss workbook exported.")
  }

  if (isLoading && !data) {
    return (
      <SkeletonStatus
        label="Building profit and loss statement..."
        className="mx-auto max-w-[1360px] pb-12 font-sans text-slate-900"
        contentClassName="space-y-6"
      >
        <div className="rounded-2xl border border-slate-200 bg-white p-6">
          <div className="flex flex-col gap-5 xl:flex-row xl:items-start xl:justify-between">
            <div className="space-y-2">
              <Skeleton className="h-4 w-52 max-w-full" />
              <Skeleton className="h-7 w-40 max-w-full" />
              <Skeleton className="h-3 w-80 max-w-full" />
            </div>
            <div className="flex flex-col gap-3 xl:items-end">
              <div className="flex items-center gap-2">
                <Skeleton className="h-8 w-24 rounded-lg" />
                <Skeleton className="h-8 w-24 rounded-lg" />
              </div>
              <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                <Skeleton className="h-8 w-32 rounded-lg" />
                <Skeleton className="h-8 w-56 rounded-lg" />
              </div>
            </div>
          </div>
        </div>

        <SkeletonKpiGrid count={4} />

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(330px,0.85fr)]">
          <SkeletonChartCard height={300} />
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="space-y-1.5">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-3 w-44" />
            </div>
            <div className="mt-4 space-y-1">
              {Array.from({ length: 9 }).map((_, index) => (
                <div
                  key={index}
                  className="flex items-center justify-between gap-3 rounded-lg px-2.5 py-2"
                >
                  <Skeleton className="h-3 w-40 max-w-full" />
                  <Skeleton className="h-3 w-20" />
                </div>
              ))}
            </div>
            <Skeleton className="mt-3 h-16 w-full rounded-lg" />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="space-y-1.5">
              <Skeleton className="h-4 w-36" />
              <Skeleton className="h-3 w-44" />
            </div>
            <div className="mt-3 flex flex-col items-center gap-3 sm:flex-row">
              <Skeleton className="h-[190px] w-[190px] shrink-0 rounded-full" />
              <div className="w-full space-y-2">
                {Array.from({ length: 6 }).map((_, index) => (
                  <div key={index} className="flex items-center gap-2">
                    <Skeleton className="h-2 w-2 rounded-full" />
                    <Skeleton className="h-3 flex-1" />
                    <Skeleton className="h-3 w-16" />
                  </div>
                ))}
              </div>
            </div>
          </div>
          <SkeletonTableCard
            columns={4}
            rows={5}
            title={false}
            className="border border-slate-200 p-5 shadow-none"
          />
        </div>
      </SkeletonStatus>
    )
  }

  if (error && !data) {
    return (
      <div className="mx-auto max-w-[1360px] pb-12">
        <Card className="border-rose-200 bg-rose-50/60 p-8 text-center shadow-none">
          <p className="text-sm font-bold text-rose-800">Unable to load the profit and loss statement</p>
          <p className="mt-1 text-xs text-rose-600">{error}</p>
          <Button onClick={() => void load()} className="mt-4 h-8 bg-slate-900 text-xs text-white hover:bg-slate-800">
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Retry
          </Button>
        </Card>
      </div>
    )
  }

  if (!data) return null

  const summary = data.summary
  const isProfit = summary.netProfit >= 0
  const netTone = isProfit ? "text-emerald-600" : "text-rose-600"
  const payrollShare = summary.totalOperatingExpenses > 0
    ? Math.round((summary.payroll / summary.totalOperatingExpenses) * 100)
    : 0

  return (
    <div className="mx-auto max-w-[1360px] space-y-6 pb-12 font-sans text-slate-900">
      <Card className="border-slate-200 bg-white p-6 shadow-none">
        <div className="flex flex-col gap-5 xl:flex-row xl:items-start xl:justify-between">
          <div className="min-w-0 xl:max-w-[460px]">
            <Badge variant="outline" className="border-slate-200 bg-white text-[9px] font-bold tracking-[0.12em] text-slate-500 uppercase">
              <span className="mr-1.5 h-1.5 w-1.5 rounded-full bg-[#0090FF]" />
              Finance & Treasury · Profitability
            </Badge>
            <h1 className="mt-3 text-xl font-bold tracking-tight text-slate-900">Profit & Loss</h1>
            <p className="mt-1.5 max-w-lg text-xs leading-relaxed text-slate-500">
              Revenue, cost of goods, payroll and operating expenses for the selected period, with a rolling 12-month profitability view.
            </p>
          </div>

          <div className="flex w-full flex-col gap-3 xl:w-auto xl:items-end">
            <div className="flex w-full items-center justify-between gap-2 xl:w-auto xl:justify-end">
              <span className="text-[9px] font-bold tracking-[0.12em] text-slate-400 uppercase xl:hidden">
                Reporting period
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void load(true)}
                  disabled={isRefreshing}
                  className="h-8 gap-1.5 border-slate-200 text-xs text-slate-600 hover:bg-slate-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? "animate-spin" : ""}`} /> Refresh
                </Button>
                <Button
                  size="sm"
                  onClick={handleExport}
                  className="h-8 gap-1.5 bg-[#0090FF] text-xs text-white hover:bg-[#0080e5]"
                >
                  <Download className="h-3.5 w-3.5" /> Export
                </Button>
              </div>
            </div>

            <div className="w-full rounded-xl border border-slate-200 bg-slate-50/70 p-3 xl:w-auto">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <div className="w-full space-y-1 sm:w-[140px]">
                  <p className="text-[9px] font-bold tracking-[0.12em] text-slate-400 uppercase">Period</p>
                  <Select value={preset} onValueChange={applyPreset}>
                    <SelectTrigger className="h-8 border-slate-200 bg-white text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="text-xs">
                      <SelectItem value="this-year">This Year</SelectItem>
                      <SelectItem value="this-month">This Month</SelectItem>
                      <SelectItem value="last-month">Last Month</SelectItem>
                      <SelectItem value="last-6-months">Last 6 Months</SelectItem>
                      <SelectItem value="custom">Custom Range</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="w-full space-y-1 sm:w-[240px]">
                  <p className="text-[9px] font-bold tracking-[0.12em] text-slate-400 uppercase">Date Range</p>
                  <DateRangePicker
                    id="pnl-date-range"
                    value={range}
                    onChange={(next) => {
                      setPreset("custom")
                      setRange(next)
                    }}
                    size="sm"
                    placeholder="Select date range"
                    clearable={false}
                    className="border-slate-200 bg-white font-mono"
                  />
                </div>
              </div>
              <p className="mt-2 text-[10px] text-slate-400 sm:text-right">
                {data.period.days} days · compared with {data.period.previousLabel}
              </p>
            </div>
          </div>
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Revenue"
          value={formatCurrency(summary.revenue)}
          detail={`${summary.invoiceCount} invoice(s) · avg ${formatCurrency(summary.averageOrderValue)}`}
          change={data.previous.revenueChangePct}
          icon={BadgeDollarSign}
          tone="blue"
        />
        <KpiCard
          label="Gross Profit"
          value={formatSignedCurrency(summary.grossProfit)}
          detail={`${summary.grossMarginPct.toFixed(1)}% gross margin`}
          change={data.previous.grossProfitChangePct}
          icon={TrendingUp}
          tone={summary.grossProfit >= 0 ? "emerald" : "rose"}
          valueClassName={summary.grossProfit >= 0 ? "text-slate-900" : "text-rose-600"}
        />
        <KpiCard
          label="Operating Expenses"
          value={formatCurrency(summary.totalOperatingExpenses)}
          detail={`${payrollShare}% payroll · ${summary.expenseCount} voucher(s)`}
          change={data.previous.totalOperatingExpensesChangePct}
          invertChange
          icon={Wallet}
          tone="amber"
        />
        <KpiCard
          label={isProfit ? "Net Profit" : "Net Loss"}
          value={formatSignedCurrency(summary.netProfit)}
          detail={`${summary.netMarginPct.toFixed(1)}% net margin`}
          change={data.previous.netProfitChangePct}
          icon={isProfit ? TrendingUp : TrendingDown}
          tone={isProfit ? "emerald" : "rose"}
          valueClassName={isProfit ? "text-slate-900" : "text-rose-600"}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(330px,0.85fr)]">
        <Card className="border-slate-200 bg-white p-5 shadow-none">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Profitability trend</h2>
              <p className="mt-0.5 text-[11px] text-slate-400">Rolling 12 months ending {data.period.label.split(" – ")[1]}</p>
            </div>
            <Badge variant="outline" className="border-slate-200 bg-slate-50 text-[9px] text-slate-500">
              BDT
            </Badge>
          </div>
          <div className="mt-4 h-[300px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={data.trend} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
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
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2 border-t border-slate-100 pt-3 text-[10px] sm:grid-cols-4">
            <div>
              <p className="text-slate-400">Revenue</p>
              <p className="mt-0.5 font-mono font-bold text-slate-800">{formatCurrency(summary.revenue)}</p>
            </div>
            <div>
              <p className="text-slate-400">COGS</p>
              <p className="mt-0.5 font-mono font-bold text-slate-800">{formatCurrency(summary.cogs)}</p>
            </div>
            <div>
              <p className="text-slate-400">Payroll</p>
              <p className="mt-0.5 font-mono font-bold text-slate-800">{formatCurrency(summary.payroll)}</p>
            </div>
            <div>
              <p className="text-slate-400">Net profit</p>
              <p className={`mt-0.5 font-mono font-bold ${netTone}`}>{formatSignedCurrency(summary.netProfit)}</p>
            </div>
          </div>
        </Card>

        <Card className="border-slate-200 bg-white p-5 shadow-none">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">P&L statement</h2>
              <p className="mt-0.5 text-[11px] text-slate-400">{data.period.label}</p>
            </div>
            <Badge variant="outline" className={`text-[9px] ${isProfit ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-rose-200 bg-rose-50 text-rose-700"}`}>
              {isProfit ? "Profit" : "Loss"}
            </Badge>
          </div>

          <div className="mt-4 space-y-1">
            {data.statement.map((row) => {
              const isTotal = row.kind === "total"
              const isSubtotal = row.kind === "subtotal"
              const isExpense = row.kind === "expense" || row.key === "totalOperatingExpenses"
              return (
                <div
                  key={row.key}
                  className={`flex items-center justify-between gap-3 rounded-lg px-2.5 py-2 ${
                    isTotal
                      ? row.amount >= 0
                        ? "mt-2 border border-emerald-200 bg-emerald-50 text-emerald-950"
                        : "mt-2 border border-rose-200 bg-rose-50 text-rose-950"
                      : isSubtotal
                        ? "bg-slate-50 font-bold text-slate-900"
                        : isExpense
                          ? "pl-4 text-slate-600"
                          : "font-semibold text-slate-900"
                  }`}
                >
                  <span className={`text-[11px] ${isTotal ? "font-bold" : ""}`}>{row.label}</span>
                  <span className={`shrink-0 font-mono text-[11px] font-semibold ${isTotal ? (row.amount >= 0 ? "text-emerald-700" : "text-rose-600") : isExpense ? "text-slate-500" : ""}`}>
                    {isExpense ? `−${formatCurrency(Math.abs(row.amount))}` : formatSignedCurrency(row.amount)}
                  </span>
                </div>
              )
            })}
          </div>

          <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
            <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500">
              <span className="flex items-center gap-1"><Percent className="h-3 w-3" /> Gross / Net margin</span>
              <span className="font-mono font-semibold text-slate-700">
                {summary.grossMarginPct.toFixed(1)}% / {summary.netMarginPct.toFixed(1)}%
              </span>
            </div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-200">
              <div
                className={`h-full rounded-full ${isProfit ? "bg-emerald-500" : "bg-rose-500"}`}
                style={{ width: `${Math.min(100, Math.max(0, Math.abs(summary.netMarginPct)))}%` }}
              />
            </div>
            <p className="mt-2 text-[9px] leading-relaxed text-slate-400">
              {summary.cogsEstimated
                ? `COGS is estimated; ${summary.cogsCoveragePct.toFixed(1)}% of revenue matched to batch cost.`
                : "COGS is fully matched to batch cost."}
            </p>
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        <Card className="border-slate-200 bg-white p-5 shadow-none">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Operating cost mix</h2>
              <p className="mt-0.5 text-[11px] text-slate-400">Payroll, vouchers and write-offs</p>
            </div>
            <Landmark className="h-4 w-4 text-slate-400" />
          </div>
          {data.expenseBreakdown.length > 0 ? (
            <div className="mt-3 flex flex-col items-center gap-3 sm:flex-row">
              <div className="relative h-[190px] w-full sm:w-[190px]">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={data.expenseBreakdown}
                      dataKey="amount"
                      nameKey="category"
                      innerRadius={50}
                      outerRadius={78}
                      paddingAngle={2}
                    >
                      {data.expenseBreakdown.map((entry, index) => (
                        <Cell key={entry.category} fill={PIE_COLORS[index % PIE_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(value) => formatCurrency(Number(value || 0))} contentStyle={{ borderRadius: 10, border: "1px solid #e2e8f0", fontSize: 11 }} />
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <p className="text-[8px] font-semibold tracking-[0.12em] text-slate-400 uppercase">Costs</p>
                  <p className="mt-0.5 font-mono text-[13px] font-bold text-slate-900">
                    {compactCurrency(summary.totalOperatingExpenses)}
                  </p>
                </div>
              </div>
              <div className="w-full space-y-1.5">
                {data.expenseBreakdown.slice(0, 6).map((row, index) => (
                  <div key={row.category} className="flex items-center gap-2 text-[10px]">
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: PIE_COLORS[index % PIE_COLORS.length] }} />
                    <span className="min-w-0 flex-1 truncate text-slate-600">{row.category}</span>
                    <span className="shrink-0 font-mono font-semibold text-slate-800">{formatCurrency(row.amount)}</span>
                    <span className="w-9 shrink-0 text-right text-slate-400">
                      {summary.totalOperatingExpenses > 0 ? Math.round((row.amount / summary.totalOperatingExpenses) * 100) : 0}%
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex h-[190px] items-center justify-center text-xs text-slate-400">No operating costs recorded for this period.</div>
          )}
          <div className="mt-3 grid grid-cols-2 gap-2 border-t border-slate-100 pt-3 text-[10px]">
            <div>
              <p className="text-slate-400">Payroll paid</p>
              <p className="mt-0.5 font-mono font-semibold text-slate-800">{formatCurrency(summary.payrollPaid)}</p>
            </div>
            <div>
              <p className="text-slate-400">Payroll pending</p>
              <p className="mt-0.5 font-mono font-semibold text-amber-700">{formatCurrency(summary.payrollPending)}</p>
            </div>
          </div>
        </Card>

        <Card className="border-slate-200 bg-white p-5 shadow-none">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Territory profitability</h2>
              <p className="mt-0.5 text-[11px] text-slate-400">Gross profit after estimated COGS</p>
            </div>
            <TrendingUp className="h-4 w-4 text-slate-400" />
          </div>
          <div className="mt-3">
            <Table>
              <TableHeader className="bg-slate-50/60">
                <TableRow>
                  <TableHead className="h-8 text-[9px] font-bold tracking-wide text-slate-500 uppercase">Territory</TableHead>
                  <TableHead className="h-8 text-right text-[9px] font-bold tracking-wide text-slate-500 uppercase">Revenue</TableHead>
                  <TableHead className="h-8 text-right text-[9px] font-bold tracking-wide text-slate-500 uppercase">Gross Profit</TableHead>
                  <TableHead className="h-8 text-right text-[9px] font-bold tracking-wide text-slate-500 uppercase">Margin</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.territory.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className="py-8 text-center text-xs text-slate-400">No territory sales in this period.</TableCell>
                  </TableRow>
                ) : (
                  data.territory.map((row) => (
                    <TableRow key={row.territory} className="text-[11px] hover:bg-slate-50/60">
                      <TableCell className="py-2.5 font-semibold text-slate-800">{row.territory}</TableCell>
                      <TableCell className="py-2.5 text-right font-mono text-slate-600">{formatCurrency(row.revenue)}</TableCell>
                      <TableCell className={`py-2.5 text-right font-mono font-semibold ${row.grossProfit >= 0 ? "text-emerald-700" : "text-rose-600"}`}>
                        {formatSignedCurrency(row.grossProfit)}
                      </TableCell>
                      <TableCell className={`py-2.5 text-right font-mono ${row.marginPct >= 0 ? "text-slate-500" : "text-rose-500"}`}>{row.marginPct.toFixed(1)}%</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
          {data.topClients.length > 0 && (
            <div className="mt-3 border-t border-slate-100 pt-3">
              <p className="text-[9px] font-bold tracking-[0.12em] text-slate-400 uppercase">Top clients by gross profit</p>
              <div className="mt-2 space-y-1.5">
                {data.topClients.slice(0, 4).map((client, index) => (
                  <div key={client.client} className="flex items-center gap-2 text-[10px]">
                    <span className="w-4 shrink-0 font-mono text-[9px] text-slate-300">
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-slate-600">{client.client}</span>
                    <span className="shrink-0 font-mono font-semibold text-slate-800">{formatCurrency(client.grossProfit)}</span>
                    <span className="w-10 shrink-0 text-right text-slate-400">{client.marginPct.toFixed(1)}%</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Card>
      </div>

      <Card className="border-slate-200 bg-white p-4 shadow-none">
        <div className="flex items-start gap-2.5">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
            <Info className="h-3.5 w-3.5" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-[11px] font-bold text-slate-800">How this statement is calculated</p>
              <Badge variant="outline" className="border-slate-200 bg-slate-50 text-[9px] text-slate-500">
                Management accounts
              </Badge>
            </div>
            <ul className="mt-2 grid grid-cols-1 gap-1 text-[10px] leading-relaxed text-slate-500 md:grid-cols-2">
              {data.notes.map((note) => (
                <li key={note} className="flex gap-1.5">
                  <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-slate-300" />
                  {note}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Card>
    </div>
  )
}
