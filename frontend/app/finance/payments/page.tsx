"use client"

import PermissionGate from "@/components/permission-gate"

import * as React from "react"
import { SkeletonTableRows } from "@/components/ui/skeleton"
import { API_URL, apiFetch } from "@/lib/api"
import { isAdministratorUser } from "@/lib/auth"
import { usePermission } from "@/hooks/usePermission"
import { ExpenseVoucherSheet } from "@/components/finance/expense-voucher-sheet"
import {
  ServerListPagination,
  ServerListToolbar,
  useServerListQuery,
} from "@/components/server-list-controls"
import { toast } from "sonner"
import { DeleteConfirmationModal } from "@/components/ui/delete-confirmation-modal"
import { Card } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { GlobalCalendar } from "@/components/ui/global-calendar"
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
  Printer,
  Download,
  Filter,
  Plus,
  Pencil,
  Receipt,
  Wallet,
  Landmark,
  Trash2,
  RefreshCw,
  ShieldCheck,
  CheckCircle2,
  Clock,
  AlertCircle,
  FileText,
  XCircle,
  Layers,
  ArrowUpRight,
  Calculator,
} from "lucide-react"

export interface ExpenseVoucher {
  id: string
  voucherNo: string
  payeeName: string
  payeeType?: string
  wholesalerId?: string | null
  poNumber?: string | null
  category: string
  fundingSource?: string | null
  sourceDetail?: string | null
  financialAccountId?: string | null
  paymentMethod?: string
  chequeNumber?: string | null
  grossAmount?: number | null
  tdsRate?: number | null
  tdsAmount?: number | null
  vdsRate?: number | null
  vdsAmount?: number | null
  netAmount?: number | null
  amount: number
  paymentDate: string
  notes?: string | null
  lineItems?: ExpenseVoucherLineItem[]
  status: "Draft" | "Pending Approval" | "Approved" | "Disbursed" | "Rejected"
  rejectionReason?: string | null
  preparedBy?: string | null
  approvedBy?: string | null
  approvedAt?: string | null
  disbursedBy?: string | null
  disbursedAt?: string | null
  createdAt?: string
  updatedAt?: string
}

export interface ExpenseVoucherLineItem {
  itemName: string
  quantity: number
  unitCostBDT?: number | null
  lineTotalBDT?: number | null
}

const EXPENSE_CATEGORIES = [
  "Salary & Incentives",
  "Field Force Expenses",
  "Marketing & Promotion",
  "Delivery & Distribution",
  "Inventory Losses",
  "Office & Administration",
  "Banking & Collection",
  "Licences & Professional Fees",
  "Software & IT",
] as const

function formatParticularsSummary(lineItems: ExpenseVoucherLineItem[]): string {
  return lineItems.map((i) => `${i.itemName} × ${i.quantity}`).join(", ")
}

export interface FinancialAccount {
  id: string
  accountTitle: string
  category: "BANK" | "CASH"
}

export interface VoucherMetrics {
  totalVouchers: number
  totalDisbursedBDT: number
  totalPendingBDT: number
  totalGrossBDT: number
  totalTdsWithheldBDT: number
  totalVdsWithheldBDT: number
  disbursedCount: number
  pendingCount: number
  categoryBreakdown: Array<{ category: string; count: number; amount: number }>
  fundingSourceBreakdown: Array<{ source: string; count: number; amount: number }>
}

const EXPENSE_VOUCHER_PRINT_STYLES = `
@page {
  size: A4 portrait;
  margin: 8mm;
}

@media print {
  html:has(#expense-voucher-print-dialog),
  body:has(#expense-voucher-print-dialog) {
    height: auto !important;
    overflow: visible !important;
    background: #ffffff !important;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }

  body:has(#expense-voucher-print-dialog) > :not(#expense-voucher-print-dialog) {
    display: none !important;
  }

  #expense-voucher-print-dialog {
    position: static !important;
    inset: auto !important;
    transform: none !important;
    translate: none !important;
    display: block !important;
    width: 100% !important;
    max-width: none !important;
    height: auto !important;
    max-height: none !important;
    overflow: visible !important;
    margin: 0 !important;
    padding: 0 !important;
    border: 0 !important;
    border-radius: 0 !important;
    box-shadow: none !important;
    animation: none !important;
    background: #ffffff !important;
  }

  #expense-voucher-print-dialog .print\\:hidden {
    display: none !important;
  }

  #expense-voucher-print-pages {
    display: block !important;
  }

  #expense-voucher-print-pages .expense-voucher-page {
    display: block !important;
    break-after: page;
    page-break-after: always;
    background: #ffffff !important;
  }

  #expense-voucher-print-pages .expense-voucher-page:last-child {
    break-after: auto;
    page-break-after: auto;
  }

  #expense-voucher-print-pages table {
    width: 100% !important;
    border-collapse: collapse !important;
  }

  #expense-voucher-print-pages tr {
    page-break-inside: avoid !important;
  }
}
`

export default function GeneralPaymentsPage() {
  const { user: sessionUser, ready: permissionReady } = usePermission()
  const isAdmin = isAdministratorUser(sessionUser)

  const [vouchers, setVouchers] = React.useState<ExpenseVoucher[]>([])
  const [accounts, setAccounts] = React.useState<FinancialAccount[]>([])
  const [metrics, setMetrics] = React.useState<VoucherMetrics | null>(null)
  const [isLoading, setIsLoading] = React.useState(true)
  const [isRefreshing, setIsRefreshing] = React.useState(false)

  // Server-side list state (search / filters / sort / pagination)
  const listQuery = useServerListQuery({
    initialLimit: 10,
    initialSortBy: "createdAt",
    initialSortOrder: "desc",
    initialFilters: {
      category: "all",
      fundingSource: "all",
      status: "all",
      payeeType: "all",
    },
  })
  const [totalPages, setTotalPages] = React.useState(1)
  const [totalCount, setTotalCount] = React.useState(0)

  // Apply a quick tab as server-side filters
  const applyTab = (tab: "all" | "pending" | "disbursed") => {
    if (tab === "all") {
      listQuery.setFilter("status", "all")
      listQuery.setFilter("category", "all")
      listQuery.setFilter("payeeType", "all")
    } else if (tab === "pending") {
      listQuery.setFilter("status", "Pending Approval,Approved")
      listQuery.setFilter("category", "all")
      listQuery.setFilter("payeeType", "all")
    } else {
      listQuery.setFilter("status", "Disbursed")
      listQuery.setFilter("category", "all")
      listQuery.setFilter("payeeType", "all")
    }
  }

  const activeTab: "all" | "pending" | "disbursed" = (() => {
    const f = listQuery.filters
    if (f.status === "Pending Approval,Approved") return "pending"
    if (f.status === "Disbursed") return "disbursed"
    return "all"
  })()

  // Modal Form State
  const [isFormOpen, setIsFormOpen] = React.useState(false)
  const [editingId, setEditingId] = React.useState<string | null>(null)
  const [isSubmittingForm, setIsSubmittingForm] = React.useState(false)

  const [formData, setFormData] = React.useState({
    voucherNo: "",
    payeeName: "",
    wholesalerId: "",
    poNumber: "",
    category: "Office & Administration",
    amount: 0,
    paymentDate: new Date().toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    }),
    notes: "",
  })

  // Settlement / Authorization Modal
  const [authTarget, setAuthTarget] = React.useState<ExpenseVoucher | null>(null)
  const [isAuthOpen, setIsAuthOpen] = React.useState(false)
  const [authAction, setAuthAction] = React.useState<"disburse" | "reject">("disburse")
  const [authFundingSource, setAuthFundingSource] = React.useState<"Bank Account" | "Cash Safe">("Bank Account")
  const [authPaymentMethod, setAuthPaymentMethod] = React.useState("BEFTN / RTGS")
  const [authChequeNo, setAuthChequeNo] = React.useState("")
  const [authAccountId, setAuthAccountId] = React.useState("")
  const [authRejectionReason, setAuthRejectionReason] = React.useState("")
  const [isAuthorizing, setIsAuthorizing] = React.useState(false)

  // Print Preview Modal State
  const [printTarget, setPrintTarget] = React.useState<ExpenseVoucher | null>(null)
  const [printParticulars, setPrintParticulars] = React.useState<ExpenseVoucherLineItem[]>([])
  const [isPrintOpen, setIsPrintOpen] = React.useState(false)
  const [isPrintLoading, setIsPrintLoading] = React.useState(false)
  const [autoPrint, setAutoPrint] = React.useState(false)

  // Global Delete Modal State
  const [voucherToDelete, setVoucherToDelete] = React.useState<ExpenseVoucher | null>(null)
  const [isDeleteModalOpen, setIsDeleteModalOpen] = React.useState(false)
  const [isDeletingVoucher, setIsDeletingVoucher] = React.useState(false)

  // Fetch initial data
  const loadData = React.useCallback(async (quiet = false) => {
    if (!quiet) setIsLoading(true)
    else setIsRefreshing(true)

    try {
      const [vouchersRes, metricsRes, accountsRes] = await Promise.all([
        apiFetch(`/payments?${listQuery.queryKey}`),
        apiFetch("/payments/metrics"),
        isAdmin
          ? apiFetch("/payments/settlement-accounts")
          : Promise.resolve(null),
      ])

      if (vouchersRes.ok) {
        const json = await vouchersRes.json()
        setVouchers(json.data || [])
        const meta = json.meta || {}
        setTotalPages(meta.totalPage || meta.totalPages || 1)
        setTotalCount(meta.total ?? (json.data || []).length)
      }

      if (metricsRes.ok) {
        const json = await metricsRes.json()
        setMetrics(json.data || null)
      }

      if (accountsRes?.ok) {
        const json = await accountsRes.json()
        setAccounts(json.data || [])
      } else if (!isAdmin) {
        setAccounts([])
      }

    } catch (err) {
      console.error("Failed to load payment data:", err)
      toast.error("Failed to load expenses.")
    } finally {
      setIsLoading(false)
      setIsRefreshing(false)
    }
  }, [listQuery.queryKey, isAdmin])

  React.useEffect(() => {
    if (!permissionReady) return
    loadData()
  }, [permissionReady, loadData])

  const resolveExpenditureParticulars = React.useCallback(
    async (record: ExpenseVoucher): Promise<ExpenseVoucherLineItem[]> => {
      if (record.lineItems && record.lineItems.length > 0) {
        return record.lineItems
      }

      const poRef = record.poNumber?.trim()
      if (!poRef) return []

      try {
        const res = await apiFetch(
          `/procurement/orders?search=${encodeURIComponent(poRef)}`
        )
        if (!res.ok) return []
        const json = await res.json()
        const orders: Array<{
          poNumber?: string
          items?: Array<{
            drugName: string
            quantityOrdered: number
            unitCostBDT?: number
            totalCostBDT?: number
          }>
        }> = json.data || []
        const po =
          orders.find((o) => o.poNumber === poRef) || orders[0]
        if (!po?.items?.length) return []

        return po.items.map((it) => ({
          itemName: it.drugName,
          quantity: it.quantityOrdered,
          unitCostBDT: it.unitCostBDT,
          lineTotalBDT: it.totalCostBDT,
        }))
      } catch {
        return []
      }
    },
    []
  )

  React.useEffect(() => {
    if (!isPrintOpen || !printTarget) {
      setPrintParticulars([])
      setIsPrintLoading(false)
      return
    }

    let cancelled = false
    setIsPrintLoading(true)
    resolveExpenditureParticulars(printTarget)
      .then((items) => {
        if (!cancelled) setPrintParticulars(items)
      })
      .catch(() => {
        if (!cancelled) setPrintParticulars([])
      })
      .finally(() => {
        if (!cancelled) setIsPrintLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [isPrintOpen, printTarget, resolveExpenditureParticulars])

  React.useEffect(() => {
    if (!autoPrint || !isPrintOpen || !printTarget || isPrintLoading) return

    const timer = window.setTimeout(() => {
      setAutoPrint(false)
      window.print()
    }, 400)

    return () => window.clearTimeout(timer)
  }, [autoPrint, isPrintOpen, printTarget, isPrintLoading])

  const handlePrint = (record: ExpenseVoucher) => {
    setIsPrintLoading(true)
    setAutoPrint(true)
    setPrintTarget(record)
    setIsPrintOpen(true)
  }

  const handleOpenPreview = (record: ExpenseVoucher) => {
    setAutoPrint(false)
    setIsPrintLoading(true)
    setPrintTarget(record)
    setIsPrintOpen(true)
  }

  const handleManualPrint = () => {
    setAutoPrint(false)
    window.print()
  }

  const handleOpenCreate = async () => {
    setEditingId(null)
    let nextSerial = "AKP-EXP-2026-0001"

    try {
      const res = await apiFetch("/payments/next-number")
      if (res.ok) {
        const data = await res.json()
        nextSerial = data.data?.nextVoucherNo || nextSerial
      }
    } catch {
      nextSerial = `AKP-EXP-2026-${String(vouchers.length + 1).padStart(4, "0")}`
    }

    setFormData({
      voucherNo: nextSerial,
      payeeName: "",
      wholesalerId: "",
      poNumber: "",
      category: "Office & Administration",
      amount: 0,
      paymentDate: new Date().toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      }),
      notes: "",
    })

    setIsFormOpen(true)
  }

  const handleOpenEdit = (v: ExpenseVoucher) => {
    setEditingId(v.id)
    setFormData({
      voucherNo: v.voucherNo,
      payeeName: v.payeeName,
      wholesalerId: v.wholesalerId || "",
      poNumber: v.poNumber || "",
      category: v.category,
      amount: v.amount,
      paymentDate: v.paymentDate,
      notes: v.notes || "",
    })
    setIsFormOpen(true)
  }

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault()

    if (!formData.paymentDate) {
      toast.error("Expense date is required")
      return
    }

    if (!formData.payeeName.trim()) {
      toast.error("Payee / Beneficiary name is required")
      return
    }

    if (formData.amount <= 0) {
      toast.error("A valid positive amount is required")
      return
    }

    setIsSubmittingForm(true)
    const toastId = toast.loading(
      editingId ? "Updating expense..." : "Submitting expense request..."
    )

    try {
      const amount = Number(formData.amount)
      const payload = {
        voucherNo: formData.voucherNo,
        payeeName: formData.payeeName.trim(),
        wholesalerId: formData.wholesalerId || undefined,
        poNumber: formData.poNumber ? formData.poNumber.trim() : undefined,
        category: formData.category,
        amount,
        grossAmount: amount,
        tdsRate: 0,
        vdsRate: 0,
        paymentDate: formData.paymentDate,
        notes: formData.notes,
      }

      const res = await apiFetch(editingId ? `/payments/${editingId}` : "/payments", {
        method: editingId ? "PUT" : "POST",
        body: JSON.stringify(payload),
      })

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}))
        throw new Error(errJson.message || "Failed to save payment voucher")
      }

      toast.success(
        editingId
          ? `Expense ${formData.voucherNo} updated.`
          : `Expense ${formData.voucherNo} submitted for administrator approval.`,
        { id: toastId }
      )

      setIsFormOpen(false)
      if (listQuery.page === 1) loadData(true)
      else listQuery.setPage(1)
    } catch (err: any) {
      console.error("Save error:", err)
      toast.error(err.message || "Failed to save the expense.", { id: toastId })
    } finally {
      setIsSubmittingForm(false)
    }
  }

  const handleOpenAuthModal = (voucher: ExpenseVoucher) => {
    setAuthTarget(voucher)
    setAuthAction("disburse")
    setAuthChequeNo(voucher.chequeNumber || "")
    setAuthRejectionReason("")

    const account =
      accounts.find((item) => item.id === voucher.financialAccountId) ||
      accounts.find((item) =>
        voucher.fundingSource === "Cash Safe"
          ? item.category === "CASH"
          : item.category === "BANK"
      ) ||
      accounts.find((item) => item.category === "BANK") ||
      accounts[0]
    const fundingSource: "Bank Account" | "Cash Safe" =
      account?.category === "CASH" ? "Cash Safe" : "Bank Account"
    setAuthFundingSource(fundingSource)
    setAuthAccountId(account?.id || "")
    setAuthPaymentMethod(
      voucher.paymentMethod ||
        (fundingSource === "Cash Safe" ? "Cash" : "BEFTN / RTGS")
    )
    setIsAuthOpen(true)
  }

  const handleAuthFundingSourceChange = (value: "Bank Account" | "Cash Safe") => {
    setAuthFundingSource(value)
    const matchingAccount = accounts.find((item) =>
      value === "Cash Safe" ? item.category === "CASH" : item.category === "BANK"
    )
    setAuthAccountId(matchingAccount?.id || "")
    setAuthPaymentMethod(value === "Cash Safe" ? "Cash" : "BEFTN / RTGS")
  }

  const handleAuthAccountChange = (accountId: string) => {
    setAuthAccountId(accountId)
    const account = accounts.find((item) => item.id === accountId)
    if (!account) return
    const fundingSource: "Bank Account" | "Cash Safe" =
      account.category === "CASH" ? "Cash Safe" : "Bank Account"
    setAuthFundingSource(fundingSource)
    setAuthPaymentMethod((current) => {
      const validMethods =
        fundingSource === "Cash Safe"
          ? ["Cash", "Petty Cash Voucher"]
          : ["BEFTN / RTGS", "Cheque", "Pay Order"]
      return validMethods.includes(current)
        ? current
        : fundingSource === "Cash Safe"
          ? "Cash"
          : "BEFTN / RTGS"
    })
  }

  const handleExecuteAuthorization = async () => {
    if (!authTarget) return

    if (authAction === "disburse" && !authAccountId) {
      toast.error("Select the bank or cash account this expense is paid from.")
      return
    }
    if (authAction === "reject" && !authRejectionReason.trim()) {
      toast.error("Enter a reason for rejecting this expense.")
      return
    }

    setIsAuthorizing(true)
    const toastId = toast.loading(
      authAction === "disburse"
        ? `Settling expense ${authTarget.voucherNo}...`
        : `Rejecting expense ${authTarget.voucherNo}...`
    )

    try {
      const res = await apiFetch(`/payments/${authTarget.id}/authorize`, {
        method: "POST",
        body: JSON.stringify({
          action: authAction,
          chequeNumber: authChequeNo || undefined,
          financialAccountId: authAccountId || undefined,
          paymentMethod: authAction === "disburse" ? authPaymentMethod : undefined,
          rejectionReason: authAction === "reject" ? authRejectionReason : undefined,
        }),
      })

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}))
        throw new Error(errJson.message || "Authorization action failed")
      }

      toast.success(
        authAction === "disburse"
          ? `Expense ${authTarget.voucherNo} settled and posted.`
          : `Expense ${authTarget.voucherNo} rejected.`,
        { id: toastId }
      )

      setIsAuthOpen(false)
      setAuthTarget(null)
      loadData(true)
    } catch (err: any) {
      console.error("Authorization error:", err)
      toast.error(err.message || "Failed to execute authorization.", { id: toastId })
    } finally {
      setIsAuthorizing(false)
    }
  }

  const handleOpenDeleteModal = (voucher: ExpenseVoucher) => {
    setVoucherToDelete(voucher)
    setIsDeleteModalOpen(true)
  }

  const handleConfirmDeleteVoucher = async () => {
    if (!voucherToDelete) return
    const toastId = toast.loading(`Deleting voucher ${voucherToDelete.voucherNo}...`)
    try {
      setIsDeletingVoucher(true)
      const res = await apiFetch(`/payments/${voucherToDelete.id}`, {
        method: "DELETE",
      })

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}))
        throw new Error(errJson.message || "Failed to delete voucher")
      }

      toast.success(`Expense ${voucherToDelete.voucherNo} deleted.`, { id: toastId })
      setIsDeleteModalOpen(false)
      setVoucherToDelete(null)
      loadData(true)
    } catch (error: any) {
      console.error("Error deleting voucher:", error)
      toast.error(error.message || "Failed to delete the expense.", { id: toastId })
    } finally {
      setIsDeletingVoucher(false)
    }
  }

  const handleExportExcel = async () => {

    const XLSX = await import("xlsx")
    const data = vouchers.map((v) => ({
      "Expense #": v.voucherNo,
      Date: v.paymentDate,
      "Payee / Beneficiary": v.payeeName,
      "Payee Classification": v.payeeType || "Vendor / General",
      "PO Reference": v.poNumber || "N/A",
      Category: v.category,
      Status: v.status,
      "Gross Amount (BDT)": v.grossAmount || v.amount,
      "TDS Rate (%)": v.tdsRate || 0,
      "TDS Amount (BDT)": v.tdsAmount || 0,
      "VDS Rate (%)": v.vdsRate || 0,
      "VDS Amount (BDT)": v.vdsAmount || 0,
      "Net Expense (BDT)": v.amount,
      ...(isAdmin
        ? {
            "Funding Channel": v.fundingSource || "Awaiting settlement",
            "Source Detail": v.sourceDetail || "Pending settlement",
            "Expense Method": v.paymentMethod || "Pending settlement",
            "Cheque / Instrument #": v.chequeNumber || "N/A",
          }
        : {}),
      "Approved By": v.approvedBy || "Pending",
      Notes: v.notes || "",
    }))

    const worksheet = XLSX.utils.json_to_sheet(data)
    const workbook = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(workbook, worksheet, "Expenses")
    XLSX.writeFile(
      workbook,
      `AK_Pharma_Expenses_${new Date().toISOString().slice(0, 10)}.xlsx`
    )
    toast.success("Excel ledger exported successfully.")
  }

  // Count pending vouchers for badge (from backend metrics)
  const pendingCount = metrics?.pendingCount ?? 0

  const totalDisbursed = metrics?.totalDisbursedBDT ?? vouchers
    .filter((v) => v.status === "Disbursed")
    .reduce((acc, curr) => acc + curr.amount, 0)

  const totalPending = metrics?.totalPendingBDT ?? vouchers
    .filter((v) => v.status === "Pending Approval" || v.status === "Approved")
    .reduce((acc, curr) => acc + curr.amount, 0)

  const totalGross = metrics?.totalGrossBDT ?? vouchers
    .reduce((acc, curr) => acc + (curr.grossAmount || curr.amount), 0)

  const totalTds = metrics?.totalTdsWithheldBDT ?? vouchers
    .reduce((acc, curr) => acc + (curr.tdsAmount || 0), 0)

  const totalVds = metrics?.totalVdsWithheldBDT ?? vouchers
    .reduce((acc, curr) => acc + (curr.vdsAmount || 0), 0)

  const renderExpenseCopy = (copyLabel: string) => {
    if (!printTarget) return null
    return (
      <ExpenseVoucherSheet
        record={printTarget}
        particulars={printParticulars}
        copyLabel={copyLabel}
        logoSrc="/horizontal-logo-motto.svg"
        showSettlementDetails={isAdmin}
      />
    )
  }

  return (
    <div className="mx-auto max-w-[1420px] space-y-6 pb-20 font-sans text-neutral-900">
      <style dangerouslySetInnerHTML={{ __html: EXPENSE_VOUCHER_PRINT_STYLES }} />
      <img
        src="/horizontal-logo-motto.svg"
        alt=""
        aria-hidden="true"
        className="hidden"
      />
      {/* 1. Header Toolbar */}
      <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 animate-pulse rounded-full bg-[#0090FF]" />
            <span className="text-[11px] font-bold tracking-wider text-slate-400 uppercase">
              FINANCE & TREASURY EXPENSES
            </span>
          </div>
          <h1 className="mt-1 text-2xl font-black tracking-tight text-slate-900">
            Expenses
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Submit operating expenses for approval. Administrators review requests and settle them from a bank or cash account.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => loadData(true)}
            disabled={isRefreshing}
            className="h-9 gap-1.5 rounded-lg border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 shadow-none hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 text-slate-500 ${isRefreshing ? "animate-spin" : ""}`} />
            Sync Ledger
          </Button>

          <Button
            size="sm"
            variant="outline"
            onClick={handleExportExcel}
            className="h-9 gap-1.5 rounded-lg border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 shadow-none hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5 text-emerald-600" /> Export Excel
          </Button>

          <PermissionGate feature="Payments" action="create">
<Button
              size="sm"
              onClick={handleOpenCreate}
              className="h-9 gap-1.5 rounded-lg bg-[#0090FF] px-4 text-xs font-semibold text-white shadow-none hover:bg-[#0080e5]"
            >
              <Plus className="h-4 w-4" /> Record Expense
            </Button>
</PermissionGate>
        </div>
      </div>

      {/* 2. Top Summary KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
<PermissionGate feature="Payments" action="overview:grossBill">
<Card className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold tracking-wider text-slate-400 uppercase">
              Total Expenses
            </span>
            <Layers className="h-4 w-4 text-slate-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-extrabold tracking-tight text-slate-900">
            ৳{totalGross.toLocaleString("en-IN")}
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            {metrics?.totalVouchers ?? totalCount} expenses recorded
          </p>
        </Card>
</PermissionGate>

<PermissionGate feature="Payments" action="overview:disbursed">
<Card className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold tracking-wider text-emerald-600 uppercase">
              Posted Expenses
            </span>
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 font-mono text-2xl font-extrabold tracking-tight text-emerald-600">
            ৳{totalDisbursed.toLocaleString("en-IN")}
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            Expenses already posted to the books
          </p>
        </Card>
</PermissionGate>

<PermissionGate feature="Payments" action="overview:pending">
<Card className="rounded-xl border border-amber-200 bg-amber-50/30 p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold tracking-wider text-amber-700 uppercase">
              Pending Clearance
            </span>
            <Clock className="h-4 w-4 text-amber-600" />
          </div>
          <div className="mt-2 font-mono text-2xl font-extrabold tracking-tight text-amber-700">
            ৳{totalPending.toLocaleString("en-IN")}
          </div>
          <p className="mt-1 text-[11px] text-amber-600/90 font-medium">
            {pendingCount} expenses awaiting approval
          </p>
        </Card>
</PermissionGate>

<PermissionGate feature="Payments" action="overview:withheld">
<Card className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold tracking-wider text-slate-400 uppercase">
              Statutory Withheld
            </span>
            <Calculator className="h-4 w-4 text-blue-500" />
          </div>
          <div className="mt-2 font-mono text-lg font-bold text-slate-900">
            TDS: <span className="text-blue-600">৳{totalTds.toLocaleString("en-IN")}</span>
          </div>
          <div className="mt-0.5 font-mono text-xs font-semibold text-slate-600">
            VDS: <span className="text-purple-600">৳{totalVds.toLocaleString("en-IN")}</span> (NBR)
          </div>
        </Card>
</PermissionGate>

{isAdmin && (
<PermissionGate feature="Payments" action="overview:safes">
<Card className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold tracking-wider text-slate-400 uppercase">
              Active Funding Safes
            </span>
            <Landmark className="h-4 w-4 text-slate-400" />
          </div>
          <div className="mt-2 flex flex-col gap-1 text-[11px] font-semibold text-slate-700">
            <span className="inline-flex items-center gap-1.5 text-blue-700">
              <span className="h-1.5 w-1.5 rounded-full bg-blue-500" />
              Corporate Banks: {accounts.filter((a) => a.category === "BANK").length} Registered
            </span>
            <span className="inline-flex items-center gap-1.5 text-emerald-700">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              Cash Safes: {accounts.filter((a) => a.category === "CASH").length} Active
            </span>
          </div>
        </Card>
</PermissionGate>
)}
      </div>

      {/* 3. Quick Tabs & Filter Bar */}
      <div className="space-y-3">
        {/* Navigation Tabs (drive server-side filters) */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 pb-2 text-xs font-semibold">
          <button
            onClick={() => applyTab("all")}
            className={`rounded-lg px-3 py-1.5 transition-colors ${
              activeTab === "all"
                ? "bg-slate-900 text-white"
                : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            All Expenses ({metrics?.totalVouchers ?? totalCount})
          </button>

          <button
            onClick={() => applyTab("pending")}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition-colors ${
              activeTab === "pending"
                ? "bg-amber-600 text-white"
                : "text-amber-700 hover:bg-amber-50"
            }`}
          >
            <Clock className="h-3 w-3" />
            Pending Clearance
            {pendingCount > 0 && (
              <span className={`ml-0.5 rounded-full px-1.5 py-0.2 text-[10px] font-bold ${
                activeTab === "pending" ? "bg-white text-amber-700" : "bg-amber-100 text-amber-800"
              }`}>
                {pendingCount}
              </span>
            )}
          </button>

          <button
            onClick={() => applyTab("disbursed")}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition-colors ${
              activeTab === "disbursed"
                ? "bg-emerald-700 text-white"
                : "text-emerald-700 hover:bg-emerald-50"
            }`}
          >
            <CheckCircle2 className="h-3 w-3" />
            Posted Expenses
          </button>

        </div>

        {/* Server-driven search & filter controls */}
        <ServerListToolbar
          search={listQuery.search}
          onSearchChange={listQuery.setSearch}
          searchPlaceholder={
            isAdmin
              ? "Search expense #, payee, account, reference, or notes..."
              : "Search expense #, payee, PO, or notes..."
          }
          loading={isLoading}
          sort={{
            value: `${listQuery.sortBy}:${listQuery.sortOrder}`,
            onValueChange: (value) => {
              const [field, order] = value.split(":")
              listQuery.setSort(field, order === "asc" ? "asc" : "desc")
            },
            widthClassName: "w-[180px]",
            options: [
              { value: "createdAt:desc", label: "Issued (newest first)" },
              { value: "createdAt:asc", label: "Issued (oldest first)" },
              { value: "amount:desc", label: "Amount high → low" },
              { value: "amount:asc", label: "Amount low → high" },
              { value: "voucherNo:asc", label: "Expense # A–Z" },
            ],
          }}
          filters={[
            {
              id: "category",
              value: listQuery.filters.category || "all",
              onValueChange: (value) => listQuery.setFilter("category", value),
              placeholder: "All Categories",
              widthClassName: "w-[190px]",
              icon: <Filter className="mr-1.5 h-3 w-3 text-slate-400" />,
              options: [
                { value: "all", label: "All Categories" },
                ...EXPENSE_CATEGORIES.map((category) => ({
                  value: category,
                  label: category,
                })),
              ],
            },
            ...(isAdmin ? [{
              id: "fundingSource",
              value: listQuery.filters.fundingSource || "all",
              onValueChange: (value: string) => listQuery.setFilter("fundingSource", value),
              placeholder: "All Funding",
              widthClassName: "w-[150px]",
              options: [
                { value: "all", label: "All Funding Sources" },
                { value: "Bank Account", label: "Corporate Bank" },
                { value: "Cash Safe", label: "Cash Drawer / Safe" },
              ],
            }] : []),
            {
              id: "status",
              value: listQuery.filters.status || "all",
              onValueChange: (value) => listQuery.setFilter("status", value),
              placeholder: "All Statuses",
              widthClassName: "w-[140px]",
              options: [
                { value: "all", label: "All Statuses" },
                { value: "Pending Approval,Approved", label: "Pending Review (incl. Approved)" },
                { value: "Disbursed", label: "Posted" },
                { value: "Approved", label: "Approved" },
                { value: "Pending Approval", label: "Pending Approval" },
                { value: "Draft", label: "Draft" },
                { value: "Rejected", label: "Rejected" },
              ],
            },
          ]}
        />
      </div>

      {/* 4. Voucher Table */}
      <Card className="rounded-xl border border-slate-200 bg-white shadow-none">
        <div className="flex items-center justify-between border-b border-slate-100 p-4">
          <div className="flex items-center gap-2">
            <h3 className="text-xs font-bold tracking-wide text-slate-900 uppercase">
              Expense Register
            </h3>
            <Badge variant="secondary" className="text-[10px] font-bold">
              {totalCount} Records {totalPages > 1 ? `• Page ${listQuery.page} of ${totalPages}` : ""}
            </Badge>
          </div>
          <span className="text-[11px] font-medium text-slate-400">
            Sorted by issuance date (Descending)
          </span>
        </div>

        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="border-b border-slate-100 bg-slate-50/50 text-[11px] font-bold text-slate-600">
                <TableHead className="py-3 pl-4">Expense & Date</TableHead>
                <TableHead className="py-3">Payee & Particulars</TableHead>
                <TableHead className="py-3">
                  {isAdmin ? "Category & Channel" : "Category"}
                </TableHead>
                <TableHead className="py-3 text-right">Gross & Withholdings</TableHead>
                <TableHead className="py-3 text-right">Net Expense (৳)</TableHead>
                <TableHead className="py-3 text-center">Status</TableHead>
                <TableHead className="py-3 pr-4 text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                <SkeletonTableRows
                  rows={6}
                  columns={7}
                  label="Loading expenses..."
                />
              ) : vouchers.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="py-12 text-center text-xs text-slate-400">
                    <AlertCircle className="mx-auto h-6 w-6 text-slate-300 mb-2" />
                    No expenses match the current criteria.
                  </TableCell>
                </TableRow>
              ) : (
                vouchers.map((v) => {
                  const gross = v.grossAmount || v.amount
                  const hasTax = (v.tdsAmount && v.tdsAmount > 0) || (v.vdsAmount && v.vdsAmount > 0)
                  const canCreatorModify = ["Draft", "Pending Approval", "Rejected"].includes(v.status)

                  return (
                    <TableRow
                      key={v.id}
                      className="border-b border-slate-50 text-xs hover:bg-slate-50/50 transition-colors"
                    >
                      {/* 1. Voucher # and Date */}
                      <TableCell className="py-3.5 pl-4 align-top">
                        <span className="block font-mono font-bold text-[#0090FF]">
                          {v.voucherNo}
                        </span>
                        <span className="text-[11px] text-slate-400">
                          {v.paymentDate}
                        </span>
                      </TableCell>

                      {/* 2. Payee & Particulars */}
                      <TableCell className="py-3.5 align-top max-w-[280px]">
                        <div className="flex items-center gap-1.5">
                          <Wallet className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                          <strong className="block truncate font-semibold text-slate-900">
                            {v.payeeName}
                          </strong>
                        </div>
                        {v.poNumber && (
                          <span className="inline-block mt-0.5 rounded bg-blue-50 px-1.5 py-0.2 font-mono text-[10px] font-bold text-blue-700">
                            PO: {v.poNumber}
                          </span>
                        )}
                        <p className="mt-1 line-clamp-2 text-[11px] text-slate-600">
                          {v.lineItems?.length
                            ? formatParticularsSummary(v.lineItems)
                            : v.poNumber
                              ? `PO ${v.poNumber} — see memo for purchased items`
                              : v.notes || "General operating expense."}
                        </p>
                      </TableCell>

                      {/* 3. Category & Channel */}
                      <TableCell className="py-3.5 align-top">
                        <Badge
                          variant="outline"
                          className="text-[10px] font-semibold tracking-wide border-slate-200 bg-slate-50 text-slate-700"
                        >
                          {v.category}
                        </Badge>
                        {isAdmin && (v.sourceDetail && v.sourceDetail !== "Pending settlement" ? (
                          <div className="mt-1 flex items-center gap-1 text-[11px] font-medium text-slate-600">
                            {v.fundingSource === "Cash Safe" ? (
                              <Wallet className="h-3 w-3 text-emerald-600" />
                            ) : (
                              <Landmark className="h-3 w-3 text-blue-600" />
                            )}
                            <span className="truncate max-w-[170px]">{v.sourceDetail}</span>
                          </div>
                        ) : (
                          <div className="mt-1 flex items-center gap-1 text-[11px] font-medium text-amber-600">
                            <Clock className="h-3 w-3" />
                            Awaiting settlement
                          </div>
                        ))}
                        {isAdmin && v.chequeNumber && (
                          <span className="font-mono text-[10px] text-slate-400">
                            Ref: {v.chequeNumber}
                          </span>
                        )}
                      </TableCell>

                      {/* 4. Gross & Withholdings */}
                      <TableCell className="py-3.5 text-right align-top font-mono">
                        <div className="text-xs font-semibold text-slate-700">
                          ৳{gross.toLocaleString("en-IN")}
                        </div>
                        {hasTax ? (
                          <div className="text-[10px] text-rose-600">
                            {v.tdsAmount ? `TDS: -৳${v.tdsAmount.toLocaleString("en-IN")}` : ""}
                            {v.vdsAmount ? ` • VDS: -৳${v.vdsAmount.toLocaleString("en-IN")}` : ""}
                          </div>
                        ) : (
                          <span className="text-[10px] text-slate-400">Zero Withholding</span>
                        )}
                      </TableCell>

                      {/* 5. Net Amount Disbursed */}
                      <TableCell className="py-3.5 text-right align-top">
                        <span className="font-mono text-sm font-extrabold text-slate-900">
                          ৳{v.amount.toLocaleString("en-IN")}
                        </span>
                        {isAdmin && (
                          <div className="text-[10px] font-medium text-emerald-600">
                            {v.paymentMethod ||
                              (v.status === "Disbursed" ? "Settled" : "Awaiting settlement")}
                          </div>
                        )}
                      </TableCell>

                      {/* 6. Status Badge */}
                      <TableCell className="py-3.5 text-center align-top">
                        {v.status === "Disbursed" ? (
                          <Badge className="bg-emerald-50 text-emerald-700 border-emerald-200 text-[10px] font-bold">
                            <CheckCircle2 className="mr-1 h-3 w-3" /> Posted
                          </Badge>
                        ) : v.status === "Approved" ? (
                          <Badge className="bg-blue-50 text-blue-700 border-blue-200 text-[10px] font-bold">
                            <ShieldCheck className="mr-1 h-3 w-3" /> Approved
                          </Badge>
                        ) : v.status === "Pending Approval" ? (
                          <Badge className="bg-amber-50 text-amber-700 border-amber-200 text-[10px] font-bold">
                            <Clock className="mr-1 h-3 w-3" /> Pending Review
                          </Badge>
                        ) : v.status === "Rejected" ? (
                          <Badge className="bg-rose-50 text-rose-700 border-rose-200 text-[10px] font-bold">
                            <XCircle className="mr-1 h-3 w-3" /> Rejected
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="text-[10px] font-bold">
                            <FileText className="mr-1 h-3 w-3" /> Draft
                          </Badge>
                        )}
                      </TableCell>

                      {/* 7. Actions */}
                      <TableCell className="py-3.5 pr-4 text-right align-top">
                        <div className="flex items-center justify-end gap-1.5">
                          {isAdmin && ["Draft", "Pending Approval", "Approved"].includes(v.status) && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleOpenAuthModal(v)}
                              className="h-7 border-emerald-300 bg-emerald-50 px-2 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100"
                            >
                              <Wallet className="mr-1 h-3 w-3 text-emerald-600" /> Settle
                            </Button>
                          )}

                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleOpenPreview(v)}
                            className="h-7 border-slate-200 px-2 text-[11px] text-slate-700 hover:bg-slate-50"
                          >
                            <Receipt className="mr-1 h-3 w-3 text-[#0090FF]" /> View
                          </Button>

                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handlePrint(v)}
                            className="h-7 px-2 text-[11px] text-slate-700 hover:bg-slate-50"
                          >
                            <Printer className="mr-1 h-3 w-3 text-slate-500" /> Print
                          </Button>

                          {(isAdmin || canCreatorModify) && (
                          <PermissionGate feature="Payments" action="edit">
<Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleOpenEdit(v)}
                              className="h-7 px-2 text-[11px] text-slate-700 hover:bg-slate-50"
                            >
                              <Pencil className="h-3 w-3 text-slate-400" />
                            </Button>
</PermissionGate>
                          )}

                          {(isAdmin || canCreatorModify) && (
                          <PermissionGate feature="Payments" action="delete">
<Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleOpenDeleteModal(v)}
                              className="h-7 w-7 border-rose-100 p-0 text-rose-600 hover:bg-rose-50"
                            >
                              <Trash2 className="h-3 w-3" />
                            </Button>
</PermissionGate>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })
              )}
            </TableBody>
          </Table>
        </div>

        {/* Server Pagination */}
        <ServerListPagination
          page={listQuery.page}
          totalPages={totalPages}
          total={totalCount}
          limit={listQuery.limit}
          loading={isLoading}
          onPageChange={listQuery.setPage}
          onLimitChange={listQuery.setLimit}
        />
      </Card>

      {/* 5. Create / Edit Payment Voucher Modal */}
      <Dialog open={isFormOpen} onOpenChange={setIsFormOpen}>
        <DialogContent className="max-h-[92vh] overflow-y-auto rounded-2xl bg-white sm:max-w-[620px] shadow-2xl">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-50 text-[#0090FF]">
                <Receipt className="h-4 w-4" />
              </span>
              {editingId ? "Edit Expense Request" : "Record Expense Request"}
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Submit an expense for administrator review and settlement. Payment details are added by the administrator when the expense is paid.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSaveForm} className="space-y-4 py-2 text-xs">
            {/* Row 1: Voucher Number & Payment Date */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label className="text-xs font-medium text-slate-700">
                  Expense # *
                </Label>
                <Input
                  value={formData.voucherNo}
                  onChange={(e) =>
                    setFormData({ ...formData, voucherNo: e.target.value })
                  }
                  required
                  className="h-8 font-mono font-bold"
                />
              </div>

              <GlobalCalendar
                id="expense-date"
                label="Expense Date"
                required
                value={formData.paymentDate}
                onValueChange={(paymentDate) =>
                  setFormData((prev) => ({ ...prev, paymentDate }))
                }
                formatStr="dd MMM yyyy"
                size="sm"
                placeholder="Select expense date"
                showPresets
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label className="text-xs font-medium text-slate-700">
                  Expense Category *
                </Label>
                <Select
                  value={formData.category}
                  onValueChange={(val) => setFormData({ ...formData, category: val })}
                >
                  <SelectTrigger className="h-8 bg-white">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="text-xs">
                    {EXPENSE_CATEGORIES.map((category) => (
                      <SelectItem key={category} value={category}>
                        {category}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-medium text-slate-700">
                  Payee / Beneficiary Name *
                </Label>
                <Input
                  placeholder="Enter the payee name"
                  value={formData.payeeName}
                  onChange={(e) =>
                    setFormData({ ...formData, payeeName: e.target.value })
                  }
                  required
                  className="h-8 font-semibold"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label className="text-xs font-medium text-slate-700">
                  Amount (BDT) *
                </Label>
                <Input
                  type="number"
                  min="0"
                  step="any"
                  placeholder="0"
                  value={formData.amount || ""}
                  onChange={(e) =>
                    setFormData({ ...formData, amount: Number(e.target.value) || 0 })
                  }
                  required
                  className="h-8 font-mono font-bold"
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-medium text-slate-700">
                  Purchase Order / Requisition Ref (Optional)
                </Label>
                <Input
                  placeholder="e.g. AKP-PO-2026-0101"
                  value={formData.poNumber}
                  onChange={(e) => setFormData({ ...formData, poNumber: e.target.value })}
                  className="h-8 font-mono"
                />
              </div>
            </div>

            <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-3.5 text-[11px] text-blue-800">
              <div className="flex items-start gap-2">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-600" />
                <p>
                  Submit this expense for administrator review. The administrator will approve and pay it from a bank or cash account during settlement.
                </p>
              </div>
            </div>

            {/* Notes / Particulars Description */}
            <div className="space-y-1">
              <Label className="text-xs font-medium text-slate-700">
                Expenditure Particulars / Notes
              </Label>
              <Input
                placeholder="Brief justification, invoice #, or event details..."
                value={formData.notes}
                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                className="h-8"
              />
            </div>

            <DialogFooter className="pt-3 border-t border-slate-100 flex items-center justify-between sm:justify-between">
              <Button
                type="button"
                variant="outline"
                onClick={() => setIsFormOpen(false)}
                disabled={isSubmittingForm}
                className="h-8 text-xs"
              >
                Cancel
              </Button>

              <Button
                type="submit"
                disabled={isSubmittingForm}
                className="h-8 bg-[#0090FF] text-xs font-semibold text-white hover:bg-[#0080e5]"
              >
                {isSubmittingForm ? (
                  <>
                    <RefreshCw className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    Saving...
                  </>
                ) : editingId ? (
                  "Save Changes"
                ) : (
                  "Submit Expense"
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* 6. Settlement Modal */}
      <Dialog open={isAuthOpen} onOpenChange={setIsAuthOpen}>
        <DialogContent className="rounded-2xl bg-white sm:max-w-[520px] shadow-2xl p-6">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-emerald-600" />
              Settle Expense
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Approve this expense request and pay it from a selected bank or cash account.
            </DialogDescription>
          </DialogHeader>

          {authTarget && (
            <div className="space-y-4 py-2 text-xs">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
                <div className="flex justify-between items-start">
                  <div>
                    <span className="font-mono font-bold text-[#0090FF]">
                      {authTarget.voucherNo}
                    </span>
                    <h4 className="font-bold text-slate-900 text-sm mt-0.5">
                      {authTarget.payeeName}
                    </h4>
                    <span className="text-[11px] text-slate-500">
                      {authTarget.category}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] text-slate-400 uppercase font-semibold">Amount</span>
                    <div className="font-mono text-base font-black text-emerald-700">
                      ৳{authTarget.amount.toLocaleString("en-IN")}
                    </div>
                  </div>
                </div>

                <div className="border-t border-slate-200/80 pt-2 flex flex-wrap justify-between gap-2 text-[11px] text-slate-600">
                  <span>Requested by: {authTarget.preparedBy || "—"}</span>
                  <span>Expense date: {authTarget.paymentDate}</span>
                </div>
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold text-slate-700">
                  Select Action *
                </Label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setAuthAction("disburse")}
                    className={`rounded-lg border p-2 text-center text-xs font-semibold transition-colors ${
                      authAction === "disburse"
                        ? "border-emerald-600 bg-emerald-50 text-emerald-800"
                        : "border-slate-200 bg-white text-slate-600"
                    }`}
                  >
                    Settle & Pay
                  </button>

                  <button
                    type="button"
                    onClick={() => setAuthAction("reject")}
                    className={`rounded-lg border p-2 text-center text-xs font-semibold transition-colors ${
                      authAction === "reject"
                        ? "border-rose-600 bg-rose-50 text-rose-800"
                        : "border-slate-200 bg-white text-slate-600"
                    }`}
                  >
                    Reject / Return
                  </button>
                </div>
              </div>

              {authAction === "disburse" && (
                <>
                  {accounts.length === 0 && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[11px] font-medium text-amber-800">
                      No bank or cash accounts are available. Configure a financial account before settling.
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label className="text-xs font-medium text-slate-700">
                        Paid From *
                      </Label>
                      <Select
                        value={authFundingSource}
                        onValueChange={(value) =>
                          handleAuthFundingSourceChange(value as "Bank Account" | "Cash Safe")
                        }
                      >
                        <SelectTrigger className="h-8 bg-white text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent className="text-xs">
                          <SelectItem value="Bank Account">Corporate Bank Account</SelectItem>
                          <SelectItem value="Cash Safe">Physical Cash Drawer / Safe</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-1">
                      <Label className="text-xs font-medium text-slate-700">
                        Expense Method *
                      </Label>
                      <Select
                        value={authPaymentMethod}
                        onValueChange={setAuthPaymentMethod}
                      >
                        <SelectTrigger className="h-8 bg-white text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent className="text-xs">
                          {authFundingSource === "Cash Safe" ? (
                            <>
                              <SelectItem value="Cash">Cash Handover</SelectItem>
                              <SelectItem value="Petty Cash Voucher">Petty Cash Voucher</SelectItem>
                            </>
                          ) : (
                            <>
                              <SelectItem value="BEFTN / RTGS">BEFTN / RTGS Online Transfer</SelectItem>
                              <SelectItem value="Cheque">Corporate Account Cheque</SelectItem>
                              <SelectItem value="Pay Order">Pay Order / Bank Draft</SelectItem>
                            </>
                          )}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div
                      className={`space-y-1 ${
                        authPaymentMethod === "Cash" ? "sm:col-span-2" : ""
                      }`}
                    >
                      <Label className="text-xs font-medium text-slate-700">
                        Account *
                      </Label>
                      <Select
                        value={authAccountId}
                        onValueChange={handleAuthAccountChange}
                      >
                        <SelectTrigger className="h-8 bg-white text-xs">
                          <SelectValue placeholder="Select bank or cash account" />
                        </SelectTrigger>
                        <SelectContent className="text-xs">
                          {accounts
                            .filter((account) =>
                              authFundingSource === "Cash Safe"
                                ? account.category === "CASH"
                                : account.category === "BANK"
                            )
                            .map((account) => (
                              <SelectItem key={account.id} value={account.id}>
                                {account.accountTitle}
                              </SelectItem>
                            ))}
                        </SelectContent>
                      </Select>
                    </div>

                    {authPaymentMethod !== "Cash" && (
                      <div className="space-y-1">
                        <Label className="text-xs font-medium text-slate-700">
                          Cheque / Bank Advice Reference
                        </Label>
                        <Input
                          placeholder="e.g. CQ-90214 / EBL-FT-9912"
                          value={authChequeNo}
                          onChange={(e) => setAuthChequeNo(e.target.value)}
                          className="h-8 font-mono"
                        />
                      </div>
                    )}
                  </div>

                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3 text-[11px] text-emerald-800">
                    <p className="flex items-start gap-1.5 font-semibold">
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      Settling posts an outflow from the selected account and marks this expense as Posted.
                    </p>
                  </div>
                </>
              )}

              {authAction === "reject" && (
                <div className="space-y-1">
                  <Label className="text-xs font-medium text-slate-700">
                    Rejection / Correction Reason *
                  </Label>
                  <Input
                    placeholder="Enter reason for rejecting this expense..."
                    value={authRejectionReason}
                    onChange={(e) => setAuthRejectionReason(e.target.value)}
                    className="h-8"
                  />
                </div>
              )}
            </div>
          )}

          <DialogFooter className="pt-2 flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsAuthOpen(false)}
              disabled={isAuthorizing}
              className="h-8 text-xs"
            >
              Cancel
            </Button>

            <Button
              type="button"
              onClick={handleExecuteAuthorization}
              disabled={isAuthorizing}
              className={`h-8 text-xs font-semibold text-white ${
                authAction === "disburse"
                  ? "bg-emerald-600 hover:bg-emerald-700"
                  : "bg-rose-600 hover:bg-rose-700"
              }`}
            >
              {isAuthorizing ? (
                <>
                  <RefreshCw className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  Processing...
                </>
              ) : authAction === "disburse" ? (
                "Confirm Settlement"
              ) : (
                "Confirm Rejection"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 7. Expense Voucher Preview & Print Dialog */}
      <Dialog
        open={isPrintOpen}
        onOpenChange={(open) => {
          setIsPrintOpen(open)
          if (!open) {
            setAutoPrint(false)
            setIsPrintLoading(false)
          }
        }}
      >
        <DialogContent
          id="expense-voucher-print-dialog"
          aria-describedby={undefined}
          showCloseButton={false}
          className="flex max-h-[96vh] w-[calc(100vw-2rem)] max-w-[1400px] flex-col overflow-hidden rounded-xl bg-white p-0"
        >
          {printTarget && (
            <>
              <div className="flex flex-col gap-3 border-b border-slate-100 bg-slate-50 p-4 print:hidden sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                <div>
                  <DialogTitle className="text-xs font-bold text-slate-700">
                    Expense Voucher Preview — {printTarget.voucherNo}
                  </DialogTitle>
                  <DialogDescription className="mt-0.5 text-[11px] text-slate-500">
                    {isPrintLoading
                      ? "Preparing voucher particulars..."
                      : "Two print copies: EXPENSE and OFFICE COPY."}
                  </DialogDescription>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    onClick={handleManualPrint}
                    disabled={isPrintLoading}
                    className="h-8 cursor-pointer gap-1.5 bg-[#0090FF] text-xs text-white hover:bg-[#0080e5]"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    Print / Save as PDF
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setIsPrintOpen(false)}
                    className="h-8 text-xs"
                  >
                    Close
                  </Button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto bg-slate-100 p-3 print:hidden sm:p-5">
                <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
                  {["EXPENSE", "OFFICE COPY"].map((copyLabel) => (
                    <div
                      key={copyLabel}
                      className="min-w-0 rounded-lg border border-slate-300 bg-white p-3 shadow-sm sm:p-5"
                    >
                      {renderExpenseCopy(copyLabel)}
                    </div>
                  ))}
                </div>
              </div>

              <div id="expense-voucher-print-pages" className="hidden">
                <div className="expense-voucher-page">
                  {renderExpenseCopy("EXPENSE")}
                </div>
                <div className="expense-voucher-page">
                  {renderExpenseCopy("OFFICE COPY")}
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* 8. Global Delete Confirmation Modal */}
      <DeleteConfirmationModal
        open={isDeleteModalOpen}
        onOpenChange={setIsDeleteModalOpen}
        onConfirm={handleConfirmDeleteVoucher}
        title="Delete this expense?"
        description="This expense will be removed. If it was already posted, the account balance is restored."
        itemName={
          voucherToDelete
            ? `Expense #${voucherToDelete.voucherNo} • Payee: ${voucherToDelete.payeeName} (৳${voucherToDelete.amount.toLocaleString("en-IN")})`
            : undefined
        }
        confirmText="Delete Expense"
        cancelText="Cancel"
        isDeleting={isDeletingVoucher}
      />
    </div>
  )
}
