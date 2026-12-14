"use client"

import PermissionGate from "@/components/permission-gate"
import dynamic from "next/dynamic"

import * as React from "react"
import { SkeletonTableRows } from "@/components/ui/skeleton"
import { API_URL, apiFetch } from "@/lib/api"
import {
  ServerListPagination,
  ServerListToolbar,
  useServerListQuery,
} from "@/components/server-list-controls"
import { Card } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  TrendingUp,
  Receipt,
  Download,
  CalendarDays,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Filter,
  FileText,
  Printer,
  Calendar as CalendarIcon,
  RefreshCw,
} from "lucide-react"

const CashFlowChart = dynamic(() => import("@/components/charts/cash-flow-chart"), {
  ssr: false,
  loading: () => <div className="h-[270px] w-full animate-pulse rounded-xl bg-slate-100" />,
})

interface MonthlyMetrics {
  month: string
  monthIndex: number
  year: number
  Revenue: number
  Collections: number
  Expenses: number
  rawRevenue: number
  rawCollections: number
  rawExpenses: number
}

interface FinancialTransaction {
  id: string
  trxCode: string
  partyName: string
  type: string
  territory: string
  amount: number
  date: string
  status: "Settled" | "Pending Clearance" | "Overdue"
}

const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
]

export default function FinanceOverviewPage() {
  const [loading, setLoading] = React.useState(true)
  const [selectedYear, setSelectedYear] = React.useState<number>(new Date().getFullYear())
  const [selectedMonth, setSelectedMonth] = React.useState<number>(new Date().getMonth())
  const [isCalendarOpen, setIsCalendarOpen] = React.useState(false)
  const [isStatementOpen, setIsStatementOpen] = React.useState(false)

  // Server-side list state for the transactions ledger table
  const listQuery = useServerListQuery({
    initialLimit: 10,
    initialSortBy: "date",
    initialSortOrder: "desc",
    initialFilters: { type: "all" },
  })
  const [totalPages, setTotalPages] = React.useState(1)
  const [totalCount, setTotalCount] = React.useState(0)

  const [metrics, setMetrics] = React.useState({
    currentEarnBDT: 0,
    currentCollectionsBDT: 0,
    currentBurnBDT: 0,
    currentArBDT: 0,
    currentNetProfitBDT: 0,
  })

  // Strict 4-metric commercial breakdown: COGS, TA/DA, Profit, Net Operating Margin
  const [marginBreakdown, setMarginBreakdown] = React.useState({
    cogsAmount: 0,
    cogsPercent: 0,
    tadaAmount: 0,
    tadaPercent: 0,
    profitAmount: 0,
    netMarginPercent: 0,
  })

  const [annualMetrics, setAnnualMetrics] = React.useState({
    annualEarnBDT: 0,
    annualCollectionsBDT: 0,
    annualBurnBDT: 0,
    annualNetProfitBDT: 0,
  })

  const [monthlyTrend, setMonthlyTrend] = React.useState<MonthlyMetrics[]>([])
  const [transactions, setTransactions] = React.useState<
    FinancialTransaction[]
  >([])
  const [txLoading, setTxLoading] = React.useState(true)

  const fetchOverviewData = React.useCallback(async () => {
    try {
      setLoading(true)

      // Primary: Single source of truth from backend finance overview service
      const overviewRes = await apiFetch(`/finance-overview/metrics?year=${selectedYear}&month=${selectedMonth}&${listQuery.queryKey}`).catch(() => null)
      if (overviewRes && overviewRes.ok) {
        const json = await overviewRes.json()
        const data = json.data
        if (data) {
          setMetrics(data.metrics || {
            currentEarnBDT: 0,
            currentCollectionsBDT: 0,
            currentBurnBDT: 0,
            currentArBDT: 0,
            currentNetProfitBDT: 0,
          })
          setMarginBreakdown(data.marginBreakdown || {
            cogsAmount: 0,
            cogsPercent: 0,
            tadaAmount: 0,
            tadaPercent: 0,
            profitAmount: 0,
            netMarginPercent: 0,
          })
          setAnnualMetrics(data.annualMetrics || {
            annualEarnBDT: 0,
            annualCollectionsBDT: 0,
            annualBurnBDT: 0,
            annualNetProfitBDT: 0,
          })
          setMonthlyTrend(data.monthlyTrend || [])
          const rows = Array.isArray(data.transactions) ? data.transactions : []
          const meta = json.meta || {}
          setTransactions(rows)
          setTotalPages(meta.totalPage || meta.totalPages || 1)
          setTotalCount(meta.total ?? rows.length)
          setTxLoading(false)
          setLoading(false)
          return
        }
      }

      setTxLoading(false)
    } catch (err) {
      console.error("Failed to load live financial overview:", err)
    } finally {
      setLoading(false)
    }
  }, [API_URL, selectedYear, selectedMonth, listQuery.queryKey])

  React.useEffect(() => {
    fetchOverviewData()
  }, [fetchOverviewData])

  // Manual refresh of KPIs and the transactions ledger (one Treasury-permissioned call)
  const handleRefresh = () => {
    fetchOverviewData()
  }

  const handleExportExcel = async () => {

    const XLSX = await import("xlsx")
    const data = transactions.map((t) => ({
      "Transaction Ref": t.trxCode,
      "Counterparty / Entity": t.partyName,
      "Transaction Type": t.type,
      "Associated Territory / Account": t.territory,
      "Amount (BDT)": t.amount,
      Date: t.date,
      "Settlement Status": t.status,
    }))

    const worksheet = XLSX.utils.json_to_sheet(data)
    const workbook = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(
      workbook,
      worksheet,
      `Finance_${MONTH_NAMES[selectedMonth]}_${selectedYear}`
    )
    XLSX.writeFile(
      workbook,
      `AK_Pharma_Financial_Overview_${MONTH_NAMES[selectedMonth]}_${selectedYear}.xlsx`
    )
  }

  const collectionRatio =
    metrics.currentEarnBDT > 0
      ? (
          (metrics.currentCollectionsBDT / metrics.currentEarnBDT) *
          100
        ).toFixed(1)
      : "0.0"

  return (
    <div className="mx-auto max-w-[1360px] space-y-6 pb-12 font-sans text-slate-900">
      <style jsx global>{`
        @media print {
          body * {
            visibility: hidden !important;
          }
          #printable-annual-statement,
          #printable-annual-statement * {
            visibility: visible !important;
          }
          #printable-annual-statement {
            position: fixed !important;
            left: 0 !important;
            top: 0 !important;
            width: 100vw !important;
            height: 100vh !important;
            padding: 30px !important;
            background: white !important;
            z-index: 999999 !important;
          }
        }
      `}</style>

      {/* 1. Header Toolbar */}
      <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-6 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 animate-pulse rounded-full bg-[#0090FF]" />
            <span className="text-[11px] font-bold tracking-wider text-slate-400 uppercase">
              COMMERCIAL PERFORMANCE & EXECUTIVE TREASURY
            </span>
          </div>
          <h1 className="mt-1 text-2xl font-black tracking-tight text-slate-900">
            Financial Health & Commercial Overview
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Real-time turnover, live collection rates, operational burn, and
            fiscal period reconciliation.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            size="sm"
            variant="outline"
            onClick={handleRefresh}
            className="h-9 gap-1.5 rounded-lg border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 shadow-none hover:bg-slate-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 text-slate-500 ${loading ? "animate-spin" : ""}`}
            />
            Refresh
          </Button>

          <Button
            size="sm"
            variant="outline"
            onClick={() => setIsCalendarOpen(true)}
            className="h-9 gap-1.5 rounded-lg border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-800 shadow-none hover:border-slate-300"
          >
            <CalendarDays className="h-4 w-4 text-[#0090FF]" />
            <span>
              {MONTH_NAMES[selectedMonth]} {selectedYear} (Fiscal Q
              {Math.floor(selectedMonth / 3) + 1})
            </span>
          </Button>

          <Button
            size="sm"
            variant="outline"
            onClick={() => setIsStatementOpen(true)}
            className="h-9 gap-1.5 rounded-lg border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-800 shadow-none hover:border-slate-300"
          >
            <FileText className="h-3.5 w-3.5 text-slate-600" />
            Annual Statement
          </Button>

          <Button
            size="sm"
            variant="outline"
            onClick={handleExportExcel}
            className="h-9 gap-1.5 rounded-lg border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 shadow-none hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5 text-emerald-600" />
            Export Sheet
          </Button>
        </div>
      </div>

      {/* 2. Top Summary KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
<PermissionGate feature="Treasury Overview" action="overview:billedTurnover">
<Card className="rounded-xl border border-slate-200 bg-white p-5 shadow-none">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold tracking-wider text-slate-500 uppercase">
              Gross Billed Turnover
            </span>
            <div className="rounded-lg bg-blue-50 p-1.5 text-[#0090FF]">
              <TrendingUp className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-3 font-mono text-[28px] leading-none font-extrabold tracking-tight text-slate-900">
            ৳{metrics.currentEarnBDT.toLocaleString("en-IN")}
          </div>
          <div className="mt-3 flex items-center gap-1.5 text-xs font-semibold text-emerald-600">
            <ArrowUpRight className="h-3.5 w-3.5" />
            <span>
              Active for {MONTH_NAMES[selectedMonth]} {selectedYear}
            </span>
          </div>
        </Card>
</PermissionGate>

<PermissionGate feature="Treasury Overview" action="overview:collections">
<Card className="rounded-xl border border-slate-200 bg-white p-5 shadow-none">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold tracking-wider text-slate-500 uppercase">
              Realized Collections
            </span>
            <div className="rounded-lg bg-emerald-50 p-1.5 text-emerald-600">
              <CheckCircle2 className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-3 font-mono text-[28px] leading-none font-extrabold tracking-tight text-emerald-700">
            ৳{metrics.currentCollectionsBDT.toLocaleString("en-IN")}
          </div>
          <p className="mt-3 text-[11px] font-medium text-slate-400">
            {collectionRatio}% collection recovery rate
          </p>
        </Card>
</PermissionGate>

<PermissionGate feature="Treasury Overview" action="overview:receivable">
<Card className="rounded-xl border border-slate-200 bg-white p-5 shadow-none">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold tracking-wider text-slate-500 uppercase">
              Accounts Receivable (A/R)
            </span>
            <div className="rounded-lg bg-amber-50 p-1.5 text-amber-600">
              <Clock className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-3 font-mono text-[28px] leading-none font-extrabold tracking-tight text-amber-700">
            ৳{metrics.currentArBDT.toLocaleString("en-IN")}
          </div>
          <p className="mt-3 text-[11px] font-medium text-amber-600">
            Outstanding chemist clearance for this period
          </p>
        </Card>
</PermissionGate>

<PermissionGate feature="Treasury Overview" action="overview:burn">
<Card className="rounded-xl border border-slate-200 bg-white p-5 shadow-none">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold tracking-wider text-slate-500 uppercase">
              TA/DA & Operational Burn
            </span>
            <div className="rounded-lg bg-rose-50 p-1.5 text-rose-600">
              <Receipt className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-3 font-mono text-[28px] leading-none font-extrabold tracking-tight text-rose-600">
            ৳{metrics.currentBurnBDT.toLocaleString("en-IN")}
          </div>
          <p className="mt-3 text-[11px] text-slate-400">
            Disbursed field force allowances & operational expenses
          </p>
        </Card>
</PermissionGate>
      </div>

      {/* 3. Middle Area Chart & Clean 4-Item Margin Breakdown */}
      <div className="grid grid-cols-1 items-stretch gap-5 lg:grid-cols-12">
<PermissionGate feature="Treasury Overview" action="overview:cashFlow">
<Card className="rounded-xl border border-slate-200 bg-white p-6 shadow-none lg:col-span-8">
          <div className="flex flex-col gap-2 border-b border-slate-100 pb-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                FY {selectedYear} Cash Flow Run-Rate (in Lakh ৳)
              </h2>
              <p className="mt-0.5 text-xs text-slate-400">
                Dynamic revenue versus collections plotted against TA/DA burn
              </p>
            </div>
            <div className="flex items-center gap-3 text-xs font-semibold text-slate-600">
              <div className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#0090FF]" />
                <span>Revenue</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                <span>Collections</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-rose-500" />
                <span>TA/DA Burn</span>
              </div>
            </div>
          </div>

          <div className="h-[270px] w-full pt-4">
            <CashFlowChart data={monthlyTrend} />
          </div>
        </Card>
</PermissionGate>

        {/* 100% Dynamic Commercial Margin Breakdown: COGS, TA/DA, Profit, Net Operating Margin */}
        <PermissionGate feature="Treasury Overview" action="overview:margin">
<Card className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-6 shadow-none lg:col-span-4">
          <div>
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">
                Commercial Margin Breakdown
              </h2>
              <Badge variant="outline" className="text-[10px] font-bold">
                {MONTH_NAMES[selectedMonth]} {selectedYear}
              </Badge>
            </div>
            <p className="mt-0.5 text-xs text-slate-400">
              Realized net margins after operational allocations
            </p>

            <div className="mt-6 space-y-5">
              {/* 1. COGS */}
              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-700">COGS</span>
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-[10px] text-slate-400">
                      (৳{marginBreakdown.cogsAmount.toLocaleString("en-IN")})
                    </span>
                    <span className="font-mono font-bold text-slate-900">
                      {marginBreakdown.cogsPercent}%
                    </span>
                  </div>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className="h-full rounded-full bg-slate-900 transition-all duration-500"
                    style={{
                      width: `${Math.min(100, marginBreakdown.cogsPercent)}%`,
                    }}
                  />
                </div>
              </div>

              {/* 2. TA/DA */}
              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-700">TA/DA</span>
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-[10px] text-slate-400">
                      (৳{marginBreakdown.tadaAmount.toLocaleString("en-IN")})
                    </span>
                    <span className="font-mono font-bold text-slate-900">
                      {marginBreakdown.tadaPercent}%
                    </span>
                  </div>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className="h-full rounded-full bg-[#0090FF] transition-all duration-500"
                    style={{
                      width: `${Math.min(100, marginBreakdown.tadaPercent)}%`,
                    }}
                  />
                </div>
              </div>

              {/* 3. Net Operating Margin */}
              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="font-bold text-emerald-700">
                    Net Operating Margin
                  </span>
                  <span className="font-mono font-bold text-emerald-700">
                    {marginBreakdown.netMarginPercent}%
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-emerald-50">
                  <div
                    className="h-full rounded-full bg-emerald-500 transition-all duration-500"
                    style={{
                      width: `${Math.min(100, marginBreakdown.netMarginPercent)}%`,
                    }}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* 4. Profit */}
          <div className="mt-6 rounded-xl border border-slate-100 bg-slate-50 p-4 text-xs">
            <span className="block text-[10px] font-bold tracking-wider text-slate-700 uppercase">
              NET OPERATING PROFIT
            </span>
            <span className="mt-1 block font-mono text-2xl font-black text-slate-900">
              ৳{marginBreakdown.profitAmount.toLocaleString("en-IN")}
            </span>
            <span className="text-[10px] text-slate-400">
              For period: {MONTH_NAMES[selectedMonth]} {selectedYear}
            </span>
          </div>
        </Card>
</PermissionGate>
      </div>

      {/* 4. Live Transactions Ledger Table */}
      <ServerListToolbar
        search={listQuery.search}
        onSearchChange={listQuery.setSearch}
        searchPlaceholder="Search ref, counterparty, type, or territory..."
        loading={txLoading}
        sort={{
          value: `${listQuery.sortBy}:${listQuery.sortOrder}`,
          onValueChange: (value) => {
            const [field, order] = value.split(":")
            listQuery.setSort(field, order === "asc" ? "asc" : "desc")
          },
          widthClassName: "w-[180px]",
          options: [
            { value: "date:desc", label: "Newest first" },
            { value: "date:asc", label: "Oldest first" },
            { value: "amount:desc", label: "Amount high → low" },
            { value: "amount:asc", label: "Amount low → high" },
            { value: "trxCode:asc", label: "Ref ID A–Z" },
          ],
        }}
        filters={[
          {
            id: "type",
            value: listQuery.filters.type || "all",
            onValueChange: (value) => listQuery.setFilter("type", value),
            placeholder: "All Operations",
            widthClassName: "w-[190px]",
            icon: <Filter className="mr-1.5 h-3.5 w-3.5 text-slate-400" />,
            options: [
              { value: "all", label: "All Operations" },
              { value: "Pharmacy Invoice", label: "Pharmacy Invoices" },
              { value: "Sales Collection Deposit", label: "Sales Collections" },
              { value: "Expense Disbursement", label: "Expense Disbursements" },
              { value: "Wholesaler Settlement", label: "Wholesaler Settlements" },
            ],
          },
        ]}
      />

      <Card className="rounded-xl border border-slate-200 bg-white p-6 shadow-none">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div>
            <h3 className="text-xs font-bold tracking-wide text-slate-900 uppercase">
              RECENT COMMERCIAL INVOICES & FIELD DISBURSEMENTS
            </h3>
            <p className="mt-0.5 text-xs text-slate-400">
              Live consolidated stream of invoices, disbursements, and treasury
              entries
            </p>
          </div>

          <span className="text-xs font-medium text-slate-400">
            Showing {transactions.length} of {totalCount} Entries
          </span>
        </div>

        <Table>
          <TableHeader>
            <TableRow className="border-b border-slate-100 text-xs text-slate-600 hover:bg-transparent">
              <TableHead className="pl-0 text-xs font-medium text-slate-600">
                Reference ID
              </TableHead>
              <TableHead className="text-xs font-medium text-slate-600">
                Counterparty / Description
              </TableHead>
              <TableHead className="text-xs font-medium text-slate-600">
                Transaction Type
              </TableHead>
              <TableHead className="text-xs font-medium text-slate-600">
                Territory / Account
              </TableHead>
              <TableHead className="text-xs font-medium text-slate-600">
                Date
              </TableHead>
              <TableHead className="text-right text-xs font-medium text-slate-600">
                Amount (৳)
              </TableHead>
              <TableHead className="pr-0 text-right text-xs font-medium text-slate-600">
                Status
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {txLoading ? (
              <SkeletonTableRows
                rows={6}
                columns={7}
                label="Loading live financial records..."
              />
            ) : transactions.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={7}
                  className="py-8 text-center text-xs text-slate-400"
                >
                  No transaction records found for this period.
                </TableCell>
              </TableRow>
            ) : (
              transactions.map((tx) => (
                <TableRow
                  key={tx.id}
                  className="border-b border-slate-50 hover:bg-slate-50/50"
                >
                  <TableCell className="py-3 pl-0 font-mono text-xs font-semibold text-[#0090FF]">
                    {tx.trxCode}
                  </TableCell>
                  <TableCell className="py-3 text-xs font-semibold text-slate-900">
                    {tx.partyName}
                  </TableCell>
                  <TableCell className="py-3 text-xs">
                    <Badge
                      variant="outline"
                      className="border-slate-200 bg-slate-50 text-[10px] font-medium text-slate-700"
                    >
                      {tx.type}
                    </Badge>
                  </TableCell>
                  <TableCell className="py-3 text-xs text-slate-600">
                    {tx.territory}
                  </TableCell>
                  <TableCell className="py-3 font-mono text-xs text-slate-600">
                    {tx.date}
                  </TableCell>
                  <TableCell className="py-3 text-right font-mono text-xs font-bold text-slate-900">
                    ৳{tx.amount.toLocaleString("en-IN")}
                  </TableCell>
                  <TableCell className="py-3 pr-0 text-right text-xs">
                    <Badge
                      variant="outline"
                      className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                        tx.status === "Settled"
                          ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                          : tx.status === "Pending Clearance"
                            ? "border-amber-200 bg-amber-50 text-amber-700"
                            : "border-rose-200 bg-rose-50 text-rose-700"
                      }`}
                    >
                      {tx.status}
                    </Badge>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>

        <ServerListPagination
          page={listQuery.page}
          totalPages={totalPages}
          total={totalCount}
          limit={listQuery.limit}
          loading={txLoading}
          onPageChange={listQuery.setPage}
          onLimitChange={listQuery.setLimit}
        />
      </Card>

      {/* 5. Working Calendar Dialog Modal */}
      <Dialog open={isCalendarOpen} onOpenChange={setIsCalendarOpen}>
        <DialogContent className="rounded-2xl bg-white p-6 sm:max-w-[480px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-bold text-slate-900">
              <CalendarIcon className="h-4 w-4 text-[#0090FF]" />
              Select Accounting Period & Fiscal Quarter
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Pick any month to inspect live earned revenue, operational burn,
              and collections.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <span className="text-xs font-semibold text-slate-700">
                Financial Year
              </span>
              <Select
                value={String(selectedYear)}
                onValueChange={(v) => {
                  setSelectedYear(Number(v))
                  listQuery.setPage(1)
                }}
              >
                <SelectTrigger className="h-8 w-28 bg-white font-mono text-xs font-bold">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="font-mono text-xs">
                  <SelectItem value="2025">FY 2025</SelectItem>
                  <SelectItem value="2026">FY 2026</SelectItem>
                  <SelectItem value="2027">FY 2027</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-3">
              {[
                { quarter: "Q1", months: [0, 1, 2] },
                { quarter: "Q2", months: [3, 4, 5] },
                { quarter: "Q3", months: [6, 7, 8] },
                { quarter: "Q4", months: [9, 10, 11] },
              ].map((q) => (
                <div
                  key={q.quarter}
                  className="rounded-xl border border-slate-100 bg-slate-50 p-3"
                >
                  <span className="mb-2 block text-[10px] font-black text-slate-400 uppercase">
                    Fiscal {q.quarter} {selectedYear}
                  </span>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {q.months.map((mIdx) => {
                      const isSelected = selectedMonth === mIdx
                      const monthData = monthlyTrend[mIdx] || { Revenue: 0 }
                      return (
                        <button
                          key={mIdx}
                          type="button"
                          onClick={() => {
                            setSelectedMonth(mIdx)
                            listQuery.setPage(1)
                            setIsCalendarOpen(false)
                          }}
                          className={`rounded-lg border p-2.5 text-left transition-all ${
                            isSelected
                              ? "border-[#0090FF] bg-[#0090FF] text-white shadow-sm"
                              : "border-slate-200 bg-white text-slate-800 hover:border-slate-300"
                          }`}
                        >
                          <strong className="block text-xs font-bold">
                            {MONTH_NAMES[mIdx]}
                          </strong>
                          <span
                            className={`mt-0.5 block font-mono text-[10px] ${isSelected ? "text-blue-100" : "text-slate-400"}`}
                          >
                            Rev: ৳{monthData.Revenue}L
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsCalendarOpen(false)}
              className="h-8 text-xs"
            >
              Close Calendar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 6. Annual Statement Modal */}
      <Dialog open={isStatementOpen} onOpenChange={setIsStatementOpen}>
        <DialogContent className="max-h-[95vh] overflow-auto rounded-2xl bg-white p-0 sm:max-w-[760px]">
          <div className="flex flex-col gap-3 border-b border-slate-100 bg-slate-50 p-4 print:hidden sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-[#0090FF]" />
              <span className="text-xs font-bold text-slate-800">
                Annual Financial Statement — FY {selectedYear}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                onClick={() => window.print()}
                className="h-8 gap-1.5 bg-[#0090FF] text-xs text-white shadow-none hover:bg-[#0080e5]"
              >
                <Printer className="h-3.5 w-3.5" />
                Print Statement
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setIsStatementOpen(false)}
                className="h-8 text-xs"
              >
                Close
              </Button>
            </div>
          </div>

          <div
            id="printable-annual-statement"
            className="min-w-[620px] bg-white p-4 font-sans text-xs text-slate-900 sm:p-8"
          >
            <div className="flex items-start justify-between border-b-2 border-slate-900 pb-4">
              <div>
                <h1 className="text-xl font-black tracking-tight uppercase">
                  AK PHARMA LTD.
                </h1>
                <p className="text-[10px] font-semibold text-slate-600">
                  Directorate of Finance & Commercial Operations
                </p>
                <p className="text-[9px] text-slate-500">
                  10/26, Rupnagar R/A, Mirpur, Dhaka 1216 • DGDA Lic:
                  DL-PH-2026-88
                </p>
              </div>
              <div className="text-right">
                <span className="block inline-block border border-slate-900 px-2 py-0.5 text-xs font-bold tracking-wider uppercase">
                  ANNUAL STATEMENT (FY {selectedYear})
                </span>
                <span className="mt-1 block font-mono text-[10px] text-slate-500">
                  Issued: 28 Sep 2026
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 border-b border-slate-200 py-4 sm:grid-cols-4">
              <div className="rounded border border-slate-200 bg-slate-50 p-2.5">
                <span className="block text-[9px] font-bold text-slate-500 uppercase">
                  Total Billed Turnover
                </span>
                <strong className="mt-1 block font-mono text-sm font-bold text-slate-900">
                  ৳{annualMetrics.annualEarnBDT.toLocaleString("en-IN")}
                </strong>
              </div>
              <div className="rounded border border-slate-200 bg-slate-50 p-2.5">
                <span className="block text-[9px] font-bold text-slate-500 uppercase">
                  Realized Collections
                </span>
                <strong className="mt-1 block font-mono text-sm font-bold text-emerald-700">
                  ৳{annualMetrics.annualCollectionsBDT.toLocaleString("en-IN")}
                </strong>
              </div>
              <div className="rounded border border-slate-200 bg-slate-50 p-2.5">
                <span className="block text-[9px] font-bold text-slate-500 uppercase">
                  TA/DA Burn
                </span>
                <strong className="mt-1 block font-mono text-sm font-bold text-rose-700">
                  ৳{annualMetrics.annualBurnBDT.toLocaleString("en-IN")}
                </strong>
              </div>
              <div className="rounded border border-slate-200 bg-slate-50 p-2.5">
                <span className="block text-[9px] font-bold text-slate-500 uppercase">
                  Audited Net Profit
                </span>
                <strong className="mt-1 block font-mono text-sm font-bold text-[#0090FF]">
                  ৳{annualMetrics.annualNetProfitBDT.toLocaleString("en-IN")}
                </strong>
              </div>
            </div>

            <div className="py-4">
              <h3 className="mb-2 text-xs font-bold tracking-wider text-slate-800 uppercase">
                Monthly Commercial Performance Ledger (FY {selectedYear})
              </h3>
              <table className="w-full border border-slate-300 text-xs">
                <thead>
                  <tr className="border-b border-slate-300 bg-slate-100 font-bold text-slate-800">
                    <th className="p-2 text-left">Period</th>
                    <th className="p-2 text-right">Billed Revenue (৳)</th>
                    <th className="p-2 text-right">Collected (৳)</th>
                    <th className="p-2 text-right">Expenses / Burn (৳)</th>
                    <th className="p-2 text-right">Net Cash (৳)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {monthlyTrend.map((m) => {
                    const net = m.rawCollections - m.rawExpenses
                    return (
                      <tr key={m.month}>
                        <td className="p-2 font-bold">
                          {m.month} {selectedYear}
                        </td>
                        <td className="p-2 text-right font-mono">
                          ৳{m.rawRevenue.toLocaleString("en-IN")}
                        </td>
                        <td className="p-2 text-right font-mono font-semibold text-emerald-700">
                          ৳{m.rawCollections.toLocaleString("en-IN")}
                        </td>
                        <td className="p-2 text-right font-mono text-rose-600">
                          ৳{m.rawExpenses.toLocaleString("en-IN")}
                        </td>
                        <td className="p-2 text-right font-mono font-bold text-slate-900">
                          ৳{net.toLocaleString("en-IN")}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            <div className="mt-16 grid grid-cols-1 gap-6 border-t-2 border-slate-200 pt-6 text-center text-[10px] sm:grid-cols-2">
              <div>
                <div className="mx-auto mb-1 w-24 border-b border-slate-400 sm:w-40" />
                <strong className="block text-xs text-slate-900">
                  Chief Executive Officer (CEO)
                </strong>
                <span className="text-slate-500">
                  Executive Financial Authorization
                </span>
              </div>
              <div>
                <div className="mx-auto mb-1 w-24 border-b border-slate-400 sm:w-40" />
                <strong className="block text-xs text-slate-900">
                  Managing Director (MD)
                </strong>
                <span className="text-slate-500">
                  Final Audit & Statutory Sign-off
                </span>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
