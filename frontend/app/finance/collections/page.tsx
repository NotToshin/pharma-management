"use client"

import { printInvoice } from "@/lib/print-invoice"
import * as React from "react"
import { useSearchParams } from "next/navigation"
import { toast } from "sonner"
import PermissionGate from "@/components/permission-gate"
import {
  Skeleton,
  SkeletonKpiGrid,
  SkeletonStatus,
  SkeletonTable,
  SkeletonTableCard,
} from "@/components/ui/skeleton"
import { apiFetch } from "@/lib/api"
import { Card } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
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
import { ServerListPagination } from "@/components/server-list-controls"
import {
  OrderInvoiceSheet,
  type InvoiceItem,
} from "@/components/logistics/order-invoice"
import {
  Search,
  Download,
  Wallet,
  CheckCircle2,
  RotateCcw,
  Printer,
  Receipt,
  Clock,
  AlertCircle,
  Building2,
  Layers,
  ShieldCheck,
  CheckSquare,
  Square,
  XCircle,
  Landmark,
  FileText,
  Pencil,
  Eye,
} from "lucide-react"

export interface DeliveryCollection {
  id: string
  receiptNo: string
  invoiceNo: string
  orderStatus?: string
  orderId?: string | null
  clientCode?: string | null
  chemistName: string
  territory: string
  salesRepName: string
  totalInvoiceAmount: number
  amountCollected: number
  collectionDate: string
  paymentMethod: string
  status: "Pending Vault Clearance" | "Cleared & Deposited" | "Bounced / Rejected"
  destinationType?: "Cash Drawer" | "Bank Account" | null
  destinationName?: string | null
  financialAccountId?: string | null
  clearedBy?: string | null
  clearedAt?: string | null
  notes?: string | null
  createdAt?: string
  updatedAt?: string
}

export interface CollectionMetrics {
  totalReceipts: number
  totalInvoices: number
  totalRealizedBDT: number
  totalPendingClearanceBDT: number
  totalInvoicedBDT: number
  realizedCount: number
  pendingCount: number
  territoryBreakdown: Array<{ territory: string; count: number; amount: number }>
}

export interface FinancialAccount {
  id: string
  accountTitle: string
  category: "BANK" | "CASH"
  institution: string
  accountNumber: string
  branch: string
  balance: number
}

interface ClientOption {
  id: string
  clientCode: string
  pharmacyName: string
  territory: string
  assignedMio: string
  status: string
}

interface StaffOption {
  id: string
  fullName: string
  department: string
  designation: string
}

interface CollectionInvoiceOrder {
  id: string
  orderNumber: string
  orderDate: string
  pharmacyName: string
  contactNo?: string | null
  territory: string
  assignedMio: string
  itemsSummary?: string | null
  itemsDetail?: InvoiceItem[]
  totalBoxes?: number | null
  orderValue?: number | null
  discount?: number | null
  comments?: string | null
  paymentTerms?: string | null
  invoiceNumber?: string | null
  status: string
}

interface CollectionInvoiceClient {
  clientCode: string
  pharmacyName: string
  proprietor?: string | null
  address?: string | null
  phone?: string | null
  territory?: string | null
  creditTermDays?: number | null
}

interface CollectionInvoicePreview {
  collection: DeliveryCollection
  order: CollectionInvoiceOrder | null
  client: CollectionInvoiceClient | null
}

const INVOICE_PRINT_STYLES = `
@page {
  size: A4 portrait;
  margin: 8mm;
}

@media print {
  html:has(#collection-invoice-print-dialog),
  body:has(#collection-invoice-print-dialog) {
    height: auto !important;
    overflow: visible !important;
    background: #ffffff !important;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }

  body:has(#collection-invoice-print-dialog) > :not(#collection-invoice-print-dialog) {
    display: none !important;
  }

  #collection-invoice-print-dialog {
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

  #collection-invoice-print-dialog .print\\:hidden {
    display: none !important;
  }

  #collection-invoice-print-pages {
    display: block !important;
  }

  #collection-invoice-print-pages .collection-invoice-page {
    display: block !important;
    break-after: page;
    page-break-after: always;
    background: #ffffff !important;
  }

  #collection-invoice-print-pages .collection-invoice-page:last-child {
    break-after: auto;
    page-break-after: auto;
  }

  #collection-invoice-print-pages table {
    width: 100% !important;
    border-collapse: collapse !important;
  }

  #collection-invoice-print-pages tr {
    page-break-inside: avoid !important;
  }
}
`

function formatCurrency(value: number) {
  return `৳${Number(value || 0).toLocaleString("en-IN")}`
}

function statusLabel(record: DeliveryCollection) {
  if (record.orderStatus === "Cancelled") return { label: "Cancelled", className: "bg-slate-100 text-slate-700 border-slate-200" }
  if (record.status === "Cleared & Deposited") return { label: "Deposited", className: "bg-emerald-50 text-emerald-700 border-emerald-200" }
  if (record.status === "Pending Vault Clearance") return { label: "In Hand", className: "bg-amber-50 text-amber-700 border-amber-200" }
  return { label: "Bounced", className: "bg-rose-50 text-rose-700 border-rose-200" }
}

function DeliveryCollectionsContent() {
  const searchParams = useSearchParams()
  const invoiceQuery = searchParams.get("invoiceNo") || ""

  const [collections, setCollections] = React.useState<DeliveryCollection[]>([])
  const [metrics, setMetrics] = React.useState<CollectionMetrics | null>(null)
  const [accounts, setAccounts] = React.useState<FinancialAccount[]>([])
  const [clients, setClients] = React.useState<ClientOption[]>([])
  const [staffList, setStaffList] = React.useState<StaffOption[]>([])
  const [isLoading, setIsLoading] = React.useState(true)
  const [isRefreshing, setIsRefreshing] = React.useState(false)

  const [activeTab, setActiveTab] = React.useState<"all" | "pending" | "cleared">("all")
  const [searchQuery, setSearchQuery] = React.useState(invoiceQuery)
  const [debouncedSearch, setDebouncedSearch] = React.useState(invoiceQuery)
  const [currentPage, setCurrentPage] = React.useState(1)
  const [pageSize, setPageSize] = React.useState(10)
  const [totalItems, setTotalItems] = React.useState(0)
  const [totalPages, setTotalPages] = React.useState(1)
  const [selectedIds, setSelectedIds] = React.useState<string[]>([])

  const [detailsTarget, setDetailsTarget] = React.useState<DeliveryCollection | null>(null)
  const [editTarget, setEditTarget] = React.useState<DeliveryCollection | null>(null)
  const [isSavingEdit, setIsSavingEdit] = React.useState(false)
  const [isPrintOpen, setIsPrintOpen] = React.useState(false)
  const [isPrintLoading, setIsPrintLoading] = React.useState(false)
  const [printData, setPrintData] = React.useState<CollectionInvoicePreview | null>(null)
  const [clientSearch, setClientSearch] = React.useState("")
  const [repSearch, setRepSearch] = React.useState("")
  const [showClientSuggestions, setShowClientSuggestions] = React.useState(false)
  const [showRepSuggestions, setShowRepSuggestions] = React.useState(false)
  const [editForm, setEditForm] = React.useState({
    invoiceNo: "",
    chemistName: "",
    salesRepName: "",
    totalInvoiceAmount: 0,
    collectionDate: "",
    notes: "",
  })
  const [isSettlementOpen, setIsSettlementOpen] = React.useState(false)
  const settlementRetry = React.useRef<{ payload: string; key: string } | null>(null)
  const [settlementType, setSettlementType] = React.useState<"Bank Account" | "Cash Drawer">("Bank Account")
  const [settlementAccountId, setSettlementAccountId] = React.useState("")
  const [settlementDestinationName, setSettlementDestinationName] = React.useState("")
  const [isSettling, setIsSettling] = React.useState(false)

  React.useEffect(() => {
    if (!invoiceQuery) return
    setSearchQuery(invoiceQuery)
    setCurrentPage(1)
  }, [invoiceQuery])

  React.useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery)
      setCurrentPage(1)
    }, 300)
    return () => clearTimeout(timer)
  }, [searchQuery])

  React.useEffect(() => {
    setCurrentPage(1)
  }, [activeTab])

  React.useEffect(() => {
    setSelectedIds([])
  }, [debouncedSearch, activeTab, currentPage, pageSize])

  const fetchCollections = React.useCallback(
    async (targetPage = currentPage, targetLimit = pageSize) => {
      try {
        setIsLoading(true)
        const params = new URLSearchParams({
          page: String(targetPage),
          limit: String(targetLimit),
        })
        if (debouncedSearch.trim()) params.set("search", debouncedSearch.trim())
        if (activeTab !== "all") params.set("tab", activeTab)

        const response = await apiFetch(`/collections?${params.toString()}`)
        if (!response.ok) throw new Error("Unable to load invoices")
        const json = await response.json()
        const data: DeliveryCollection[] = json.data || []
        const meta = json.meta || {}
        setCollections(data)
        setTotalItems(meta.total ?? data.length)
        setTotalPages(meta.totalPages ?? 1)
      } catch (error) {
        console.error("Error loading invoice collections:", error)
        toast.error("Failed to load the invoice collection register.")
      } finally {
        setIsLoading(false)
        setIsRefreshing(false)
      }
    },
    [currentPage, pageSize, debouncedSearch, activeTab]
  )

  const fetchSupportingData = React.useCallback(async () => {
    try {
      const [metricsResponse, accountsResponse, clientsResponse, staffResponse] = await Promise.all([
        apiFetch("/collections/metrics"),
        apiFetch("/account-ledger/accounts/options"),
        apiFetch("/clients/options?limit=500"),
        apiFetch("/staff/options"),
      ])

      if (metricsResponse.ok) {
        const json = await metricsResponse.json()
        setMetrics(json.data || null)
      }
      if (accountsResponse.ok) {
        const json = await accountsResponse.json()
        setAccounts(json.data || [])
      }
      if (clientsResponse.ok) {
        const json = await clientsResponse.json()
        const rows = Array.isArray(json) ? json : json.data || []
        setClients(
          rows
            .filter((client: ClientOption) => client.status !== "Inactive")
            .map((client: any) => ({
              id: client.id,
              clientCode: client.clientCode,
              pharmacyName: client.pharmacyName,
              territory: client.territory || "",
              assignedMio: client.assignedMio || "",
              status: client.status || "Active / Healthy",
            }))
        )
      }
      if (staffResponse.ok) {
        const json = await staffResponse.json()
        const rows = Array.isArray(json) ? json : json.data || []
        setStaffList(
          rows.map((staff: any) => ({
            id: staff.id,
            fullName: staff.fullName,
            department: staff.department || "",
            designation: staff.roleName || staff.designation || staff.role?.name || "",
          }))
        )
      }
    } catch (error) {
      console.error("Error loading collection supporting data:", error)
    }
  }, [])

  const loadData = React.useCallback(
    async (quiet = false) => {
      if (quiet) setIsRefreshing(true)
      else setIsLoading(true)
      await Promise.all([fetchCollections(currentPage, pageSize), fetchSupportingData()])
      setIsLoading(false)
      setIsRefreshing(false)
    },
    [fetchCollections, fetchSupportingData, currentPage, pageSize]
  )

  React.useEffect(() => {
    void loadData()
  }, [loadData])

  const pendingCollections = React.useMemo(
    () => collections.filter((collection) => collection.status === "Pending Vault Clearance" && collection.orderStatus !== "Cancelled"),
    [collections]
  )

  const clientMatches = React.useMemo(() => {
    const query = clientSearch.trim().toLowerCase()
    const rows = query
      ? clients.filter((client) =>
          client.pharmacyName.toLowerCase().includes(query) ||
          client.clientCode.toLowerCase().includes(query)
        )
      : clients
    return rows.slice(0, 8)
  }, [clients, clientSearch])

  const repMatches = React.useMemo(() => {
    const query = repSearch.trim().toLowerCase()
    const rows = query
      ? staffList.filter((staff) =>
          staff.fullName.toLowerCase().includes(query) ||
          staff.designation.toLowerCase().includes(query) ||
          staff.department.toLowerCase().includes(query)
        )
      : staffList
    return rows.slice(0, 8)
  }, [staffList, repSearch])

  const selectedCollections = collections.filter((collection) => selectedIds.includes(collection.id))
  const selectedTotal = selectedCollections.reduce((sum, collection) => sum + Number(collection.totalInvoiceAmount || 0), 0)
  const allPendingSelected =
    pendingCollections.length > 0 && pendingCollections.every((collection) => selectedIds.includes(collection.id))

  const toggleSelectAll = () => {
    if (allPendingSelected) {
      setSelectedIds([])
      return
    }
    setSelectedIds(pendingCollections.map((collection) => collection.id))
  }

  const toggleSelectOne = (id: string) => {
    setSelectedIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
    )
  }

  const handleOpenSettleModal = (singleId?: string) => {
    const targetIds = singleId
      ? [singleId]
      : selectedIds.length > 0
        ? selectedIds
        : pendingCollections.map((collection) => collection.id)

    if (targetIds.length === 0) {
      toast.error("Select at least one In Hand invoice to settle.")
      return
    }

    setSelectedIds(targetIds)
    const bankAccount = accounts.find((account) => account.category === "BANK") || accounts[0]
    const type = bankAccount?.category === "CASH" ? "Cash Drawer" : "Bank Account"
    setSettlementType(type)
    setSettlementAccountId(bankAccount?.id || "")
    setSettlementDestinationName(bankAccount?.accountTitle || "")
    setIsSettlementOpen(true)
  }

  const handleSettlementTypeChange = (value: "Bank Account" | "Cash Drawer") => {
    setSettlementType(value)
    const account = accounts.find((item) => item.category === (value === "Bank Account" ? "BANK" : "CASH"))
    setSettlementAccountId(account?.id || "")
    setSettlementDestinationName(account?.accountTitle || "")
  }

  const handleConfirmSettlement = async (event: React.FormEvent) => {
    event.preventDefault()
    if (selectedIds.length === 0) {
      toast.error("No invoices selected for settlement.")
      return
    }
    if (!settlementAccountId || !settlementDestinationName.trim()) {
      toast.error("Select the bank or cash account that received the deposit.")
      return
    }

    setIsSettling(true)
    const toastId = toast.loading(`Settling ${selectedIds.length} invoice(s) into ${settlementDestinationName}...`)

    try {
      const body = JSON.stringify({
        collectionIds: selectedIds, destinationType: settlementType,
        destinationName: settlementDestinationName.trim(), financialAccountId: settlementAccountId,
      })
      if (settlementRetry.current?.payload !== body) {
        settlementRetry.current = { payload: body, key: crypto.randomUUID() }
      }
      const response = await apiFetch("/collections/settle", {
        method: "POST", headers: { "Idempotency-Key": settlementRetry.current.key }, body,
      })
      if (response.ok) settlementRetry.current = null
      const json = await response.json().catch(() => null)
      if (!response.ok) {
        throw new Error(json?.message || "Settlement failed.")
      }

      toast.success(
        `Deposited ${formatCurrency(json?.data?.totalSettlementBDT || selectedTotal)} into ${settlementDestinationName}.`,
        { id: toastId }
      )
      setIsSettlementOpen(false)
      setSelectedIds([])
      await loadData(true)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Settlement failed.", { id: toastId })
    } finally {
      setIsSettling(false)
    }
  }

  const handleOpenEdit = (record: DeliveryCollection) => {
    if (record.status !== "Pending Vault Clearance") {
      toast.error("Only In Hand invoices can be edited.")
      return
    }
    setEditTarget(record)
    setClientSearch(record.chemistName)
    setRepSearch(record.salesRepName)
    setShowClientSuggestions(false)
    setShowRepSuggestions(false)
    setEditForm({
      invoiceNo: record.invoiceNo,
      chemistName: record.chemistName,
      salesRepName: record.salesRepName,
      totalInvoiceAmount: record.totalInvoiceAmount,
      collectionDate: record.collectionDate,
      notes: record.notes || "",
    })
  }

  const handleSelectClient = (client: ClientOption) => {
    setEditForm((current) => ({
      ...current,
      chemistName: client.pharmacyName,
      salesRepName: client.assignedMio || current.salesRepName,
    }))
    setClientSearch(client.pharmacyName)
    if (client.assignedMio) setRepSearch(client.assignedMio)
    setShowClientSuggestions(false)
  }

  const handleSelectRep = (staff: StaffOption) => {
    setEditForm((current) => ({ ...current, salesRepName: staff.fullName }))
    setRepSearch(staff.fullName)
    setShowRepSuggestions(false)
  }

  const handleSaveEdit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!editTarget || isSavingEdit) return

    if (
      !editForm.invoiceNo.trim() ||
      !editForm.chemistName.trim() ||
      !editForm.salesRepName.trim() ||
      !editForm.collectionDate.trim()
    ) {
      toast.error("Fill in the invoice, client, sales representative and date.")
      return
    }
    const clientName = editForm.chemistName.trim().toLowerCase()
    const clientChanged = clientName !== (editTarget.chemistName || "").trim().toLowerCase()
    if (clientChanged && !clients.some((client) => client.pharmacyName.trim().toLowerCase() === clientName)) {
      toast.error("Select an existing client from the list.")
      return
    }
    const repName = editForm.salesRepName.trim().toLowerCase()
    const repChanged = repName !== (editTarget.salesRepName || "").trim().toLowerCase()
    if (repChanged && !staffList.some((staff) => staff.fullName.trim().toLowerCase() === repName)) {
      toast.error("Select a sales representative from the list.")
      return
    }
    if (!Number.isFinite(Number(editForm.totalInvoiceAmount)) || Number(editForm.totalInvoiceAmount) <= 0) {
      toast.error("Invoice amount must be greater than zero.")
      return
    }

    setIsSavingEdit(true)
    const toastId = toast.loading("Updating invoice collection...")
    try {
      const response = await apiFetch(`/collections/${editTarget.id}`, {
        method: "PUT",
        body: JSON.stringify({
          invoiceNo: editForm.invoiceNo.trim(),
          chemistName: editForm.chemistName.trim(),
          salesRepName: editForm.salesRepName.trim(),
          totalInvoiceAmount: Number(editForm.totalInvoiceAmount),
          collectionDate: editForm.collectionDate.trim(),
          notes: editForm.notes,
        }),
      })
      const json = await response.json().catch(() => null)
      if (!response.ok) {
        throw new Error(json?.message || "Could not update the invoice.")
      }
      toast.success("Invoice collection updated.", { id: toastId })
      setEditTarget(null)
      setDetailsTarget(null)
      await loadData(true)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update the invoice.", { id: toastId })
    } finally {
      setIsSavingEdit(false)
    }
  }

  const handleOpenPrint = async (record: DeliveryCollection) => {
    setIsPrintOpen(true)
    setIsPrintLoading(true)
    setPrintData(null)

    try {
      const response = await apiFetch(`/collections/${record.id}/invoice`, { cache: "no-store" })
      const json = await response.json().catch(() => ({}))
      if (!response.ok) {
        throw new Error(json.message || "Could not load invoice details.")
      }
      setPrintData(
        json.data || {
          collection: record,
          order: null,
          client: null,
        }
      )
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not prepare the invoice preview.")
      setIsPrintOpen(false)
    } finally {
      setIsPrintLoading(false)
    }
  }

  const handleExportExcel = async () => {

    const XLSX = await import("xlsx")
    const toastId = toast.loading("Preparing invoice register for export...")
    try {
      const params = new URLSearchParams({ limit: "all" })
      if (debouncedSearch.trim()) params.set("search", debouncedSearch.trim())
      if (activeTab !== "all") params.set("tab", activeTab)
      const response = await apiFetch(`/collections?${params.toString()}`)
      if (!response.ok) throw new Error("Could not load invoice register")
      const json = await response.json()
      const rows = (json.data || []).map((record: DeliveryCollection) => ({
        "Register Receipt": record.receiptNo,
        "Delivery Invoice": record.invoiceNo,
        "Collection Date": record.collectionDate,
        "Client Name": record.chemistName,
        Territory: record.territory,
        "Sales Representative": record.salesRepName,
        "Invoice Amount (BDT)": record.totalInvoiceAmount,
        Status: statusLabel(record).label,
        Destination: record.destinationName || "",
        "Cleared By": record.clearedBy || "",
        Notes: record.notes || "",
      }))
      const worksheet = XLSX.utils.json_to_sheet(rows)
      const workbook = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(workbook, worksheet, "Invoice Collections")
      XLSX.writeFile(workbook, `AK_Pharma_Invoice_Collections_${new Date().toISOString().slice(0, 10)}.xlsx`)
      toast.success("Invoice register exported.", { id: toastId })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Export failed.", { id: toastId })
    }
  }

  const printItems = printData?.order?.itemsDetail ?? []
  const itemSubtotal = printItems.reduce(
    (sum, item) =>
      sum +
      (Number(item.total) ||
        Number(item.quantity) * Number(item.unitCost) ||
        0),
    0
  )
  const printDiscount = Number(printData?.order?.discount) || 0
  const printGrandTotal =
    Number(printData?.collection.totalInvoiceAmount) ||
    Number(printData?.order?.orderValue) ||
    Math.max(0, itemSubtotal - printDiscount)
  const printSubtotal =
    itemSubtotal > 0 ? itemSubtotal : Math.max(0, printGrandTotal + printDiscount)
  const printOrder = printData
    ? {
        orderNumber: printData.order?.orderNumber || printData.collection.invoiceNo,
        orderDate: printData.order?.orderDate || printData.collection.collectionDate,
        pharmacyName: printData.order?.pharmacyName || printData.collection.chemistName,
        contactNo:
          printData.order?.contactNo || printData.client?.phone || "N/A",
        territory: printData.order?.territory || printData.collection.territory,
        assignedMio:
          printData.order?.assignedMio || printData.collection.salesRepName,
        invoiceNumber:
          printData.collection.invoiceNo || printData.order?.invoiceNumber || "",
        paymentTerms: printData.order?.paymentTerms || "Not recorded",
        status: printData.order?.status || printData.collection.status,
        comments: printData.order?.comments || "",
        itemsDetail: printItems,
        itemsSummary: printData.order?.itemsSummary || "",
        totalBoxes: Number(printData.order?.totalBoxes) || 0,
        orderValue: printGrandTotal,
        discountPercent: 0,
        discountAmount: printDiscount,
      }
    : null

  const printClient = printData?.client
    ? {
        clientCode: printData.client.clientCode,
        pharmacyName: printData.client.pharmacyName,
        proprietor: printData.client.proprietor ?? undefined,
        address: printData.client.address ?? undefined,
        phone: printData.client.phone ?? undefined,
        territory: printData.client.territory ?? undefined,
        creditTermDays: printData.client.creditTermDays ?? undefined,
      }
    : null

  const renderInvoiceCopy = (copyLabel: string) => {
    if (!printOrder) return null

    return (
      <OrderInvoiceSheet
        order={printOrder}
        client={printClient}
        items={printItems}
        subtotal={printSubtotal}
        discountAmount={printDiscount}
        grandTotal={printGrandTotal}
        copyLabel={copyLabel}
        logoSrc="/horizontal-logo-motto.svg"
      />
    )
  }

  return (
    <div className="mx-auto max-w-[1420px] space-y-6 pb-20 font-sans text-neutral-900">
      <style dangerouslySetInnerHTML={{ __html: INVOICE_PRINT_STYLES }} />
      <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-600" />
            <span className="text-[11px] font-bold tracking-wider text-slate-400 uppercase">
              Finance & Treasury • Cash & Bank Settlement
            </span>
          </div>
          <h1 className="mt-1 text-2xl font-black tracking-tight text-slate-900">
            Delivery Cash Collections
          </h1>
          <p className="mt-0.5 max-w-3xl text-xs text-slate-500">
            Every sales invoice appears here automatically In Hand. Select one or more invoices and settle them into a bank account or cash drawer.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => void loadData(true)}
            disabled={isRefreshing}
            className="h-9 gap-1.5 rounded-lg border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 shadow-none hover:bg-slate-50"
          >
            <RotateCcw className={`h-3.5 w-3.5 text-slate-500 ${isRefreshing ? "animate-spin" : ""}`} />
            Sync Register
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void handleExportExcel()}
            className="h-9 gap-1.5 rounded-lg border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 shadow-none hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5 text-emerald-600" /> Export Excel
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <PermissionGate feature="Delivery Cash Collections" action="overview:realized">
          <Card className="rounded-xl border border-emerald-200 bg-emerald-50/20 p-5 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold tracking-wider text-emerald-700 uppercase">Realized & Deposited</span>
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            </div>
            <div className="mt-2 font-mono text-2xl font-extrabold tracking-tight text-emerald-700">
              {formatCurrency(metrics?.totalRealizedBDT || 0)}
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              {metrics?.realizedCount || 0} invoice(s) settled
            </p>
          </Card>
        </PermissionGate>

        <PermissionGate feature="Delivery Cash Collections" action="overview:pending">
          <Card className="rounded-xl border border-amber-200 bg-amber-50/30 p-5 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold tracking-wider text-amber-700 uppercase">In Hand</span>
              <Clock className="h-4 w-4 text-amber-600" />
            </div>
            <div className="mt-2 font-mono text-2xl font-extrabold tracking-tight text-amber-700">
              {formatCurrency(metrics?.totalPendingClearanceBDT || 0)}
            </div>
            <p className="mt-1 text-[11px] font-medium text-amber-600/90">
              {metrics?.pendingCount || 0} invoice(s) awaiting settlement
            </p>
          </Card>
        </PermissionGate>

        <PermissionGate feature="Delivery Cash Collections" action="overview:invoiced">
          <Card className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold tracking-wider text-slate-400 uppercase">Total Invoiced BDT</span>
              <Layers className="h-4 w-4 text-slate-400" />
            </div>
            <div className="mt-2 font-mono text-2xl font-extrabold tracking-tight text-slate-900">
              {formatCurrency(metrics?.totalInvoicedBDT || 0)}
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              {metrics?.totalInvoices || 0} sales invoice(s)
            </p>
          </Card>
        </PermissionGate>

        <PermissionGate feature="Delivery Cash Collections" action="overview:destinations">
          <Card className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold tracking-wider text-slate-400 uppercase">Register Entries</span>
              <Receipt className="h-4 w-4 text-slate-400" />
            </div>
            <div className="mt-2 font-mono text-2xl font-extrabold tracking-tight text-slate-900">
              {metrics?.totalReceipts || 0}
            </div>
            <p className="mt-1 text-[11px] text-slate-500">Permanent sales invoice records</p>
          </Card>
        </PermissionGate>
      </div>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
          <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold">
            <button
              onClick={() => setActiveTab("all")}
              className={`rounded-lg px-3 py-1.5 transition-colors ${
                activeTab === "all" ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              All Invoices ({metrics?.totalReceipts ?? totalItems})
            </button>
            <button
              onClick={() => setActiveTab("pending")}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition-colors ${
                activeTab === "pending" ? "bg-amber-600 text-white" : "text-amber-700 hover:bg-amber-50"
              }`}
            >
              <Clock className="h-3 w-3" />
              In Hand
              {(metrics?.pendingCount || 0) > 0 && (
                <span className={`ml-0.5 rounded-full px-1.5 py-0.2 text-[10px] font-bold ${
                  activeTab === "pending" ? "bg-white text-amber-700" : "bg-amber-100 text-amber-800"
                }`}>
                  {metrics?.pendingCount}
                </span>
              )}
            </button>
            <button
              onClick={() => setActiveTab("cleared")}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition-colors ${
                activeTab === "cleared" ? "bg-emerald-700 text-white" : "text-emerald-700 hover:bg-emerald-50"
              }`}
            >
              <CheckCircle2 className="h-3 w-3" />
              Deposited
              {(metrics?.realizedCount || 0) > 0 && (
                <span className={`ml-0.5 rounded-full px-1.5 py-0.2 text-[10px] font-bold ${
                  activeTab === "cleared" ? "bg-white text-emerald-800" : "bg-emerald-100 text-emerald-800"
                }`}>
                  {metrics?.realizedCount}
                </span>
              )}
            </button>
          </div>

          {selectedIds.length > 0 ? (
            <PermissionGate feature="Delivery Cash Collections" action="special">
              <Button
                size="sm"
                onClick={() => handleOpenSettleModal()}
                className="h-8 animate-pulse gap-1.5 rounded-lg bg-emerald-600 text-xs font-semibold text-white shadow-none hover:bg-emerald-700"
              >
                <Wallet className="h-3.5 w-3.5" />
                Settle {selectedIds.length} Selected ({formatCurrency(selectedTotal)})
              </Button>
            </PermissionGate>
          ) : pendingCollections.length > 0 ? (
            <PermissionGate feature="Delivery Cash Collections" action="special">
              <Button
                size="sm"
                variant="outline"
                onClick={() => handleOpenSettleModal()}
                className="h-8 gap-1.5 rounded-lg border-amber-300 bg-amber-50/50 text-xs font-semibold text-amber-800 hover:bg-amber-100"
              >
                <ShieldCheck className="h-3.5 w-3.5 text-amber-600" />
                Settle All In Hand (Page)
              </Button>
            </PermissionGate>
          ) : null}
        </div>

        <div className="flex flex-col gap-2.5 rounded-xl border border-slate-200 bg-white p-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div className="relative max-w-md flex-1">
            <Search className="absolute top-2.5 left-2.5 h-3.5 w-3.5 text-slate-400" />
            <Input
              placeholder="Search invoice, client name, receipt, MIO or territory..."
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              className="h-8 border-slate-200 bg-slate-50/50 pl-8 text-xs"
            />
          </div>
          <p className="text-[11px] text-slate-500">
            Select In Hand invoices, then use Settle to record the bank/cash deposit.
          </p>
        </div>
      </div>

      <Card className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        {isLoading ? (
          <SkeletonStatus
            label="Loading invoice collection register..."
            className="p-6"
          >
            <SkeletonTable rows={6} columns={8} />
          </SkeletonStatus>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="border-slate-100 bg-slate-50/70 hover:bg-slate-50/70">
                <TableHead className="w-10 pl-4">
                  <button
                    type="button"
                    onClick={toggleSelectAll}
                    disabled={pendingCollections.length === 0}
                    aria-label="Select all In Hand invoices on this page"
                    className="flex items-center justify-center text-slate-500 disabled:opacity-40"
                  >
                    {allPendingSelected ? <CheckSquare className="h-4 w-4 text-emerald-600" /> : <Square className="h-4 w-4" />}
                  </button>
                </TableHead>
                <TableHead className="py-3 text-[11px] font-bold tracking-wide text-slate-500 uppercase">Invoice / Date</TableHead>
                <TableHead className="py-3 text-[11px] font-bold tracking-wide text-slate-500 uppercase">Client Name</TableHead>
                <TableHead className="py-3 text-[11px] font-bold tracking-wide text-slate-500 uppercase">Territory / MIO</TableHead>
                <TableHead className="py-3 text-right text-[11px] font-bold tracking-wide text-slate-500 uppercase">Invoice Amount</TableHead>
                <TableHead className="py-3 text-center text-[11px] font-bold tracking-wide text-slate-500 uppercase">Status</TableHead>
                <TableHead className="py-3 text-[11px] font-bold tracking-wide text-slate-500 uppercase">Settled To</TableHead>
                <TableHead className="py-3 pr-4 text-right text-[11px] font-bold tracking-wide text-slate-500 uppercase">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {collections.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="py-14 text-center text-xs text-slate-400">
                    <FileText className="mx-auto mb-2 h-6 w-6 text-slate-300" />
                    No sales invoices match the current filter.
                  </TableCell>
                </TableRow>
              ) : (
                collections.map((record) => {
                  const status = statusLabel(record)
                  const isPending = record.status === "Pending Vault Clearance" && record.orderStatus !== "Cancelled"
                  const isSelected = selectedIds.includes(record.id)
                  return (
                    <TableRow
                      key={record.id}
                      tabIndex={0}
                      onClick={(event) => {
                        if ((event.target as HTMLElement).closest("button, a, input")) return
                        setDetailsTarget(record)
                      }}
                      onKeyDown={(event) => {
                        if (event.target !== event.currentTarget) return
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault()
                          setDetailsTarget(record)
                        }
                      }}
                      className={`cursor-pointer border-b border-slate-50 text-xs transition-colors hover:bg-slate-50/60 ${
                        isSelected ? "bg-blue-50/40" : ""
                      }`}
                    >
                      <TableCell className="py-3.5 pl-4 align-top">
                        {isPending ? (
                          <button
                            type="button"
                            onClick={() => toggleSelectOne(record.id)}
                            aria-label={`Select invoice ${record.invoiceNo}`}
                            className="flex items-center justify-center text-slate-500"
                          >
                            {isSelected ? <CheckSquare className="h-4 w-4 text-emerald-600" /> : <Square className="h-4 w-4 text-slate-300 hover:text-slate-600" />}
                          </button>
                        ) : (
                          <CheckCircle2 className={`h-4 w-4 ${record.status === "Cleared & Deposited" ? "text-emerald-500/70" : "text-slate-300"}`} />
                        )}
                      </TableCell>

                      <TableCell className="py-3.5 align-top">
                        <span className="block font-mono text-[11px] font-bold text-[#0090FF]">{record.receiptNo}</span>
                        <span className="mt-0.5 block text-[11px] text-slate-400">{record.collectionDate}</span>
                      </TableCell>

                      <TableCell className="max-w-[260px] py-3.5 align-top">
                        <div className="flex items-center gap-1.5">
                          <Building2 className="h-3.5 w-3.5 shrink-0 text-blue-600" />
                          <strong className="truncate font-semibold text-slate-900">{record.chemistName}</strong>
                        </div>
                        <span className="mt-0.5 inline-block rounded bg-slate-100 px-1.5 py-0.2 font-mono text-[10px] font-bold text-slate-700">
                          Inv: {record.invoiceNo}
                        </span>
                      </TableCell>

                      <TableCell className="py-3.5 align-top">
                        <span className="block font-medium text-slate-800">{record.territory}</span>
                        <span className="mt-0.5 block text-[11px] text-slate-500">{record.salesRepName}</span>
                      </TableCell>

                      <TableCell className="py-3.5 text-right align-top font-mono text-sm font-extrabold text-slate-800">
                        {formatCurrency(record.totalInvoiceAmount)}
                      </TableCell>

                      <TableCell className="py-3.5 text-center align-top">
                        <Badge variant="outline" className={`text-[10px] font-bold ${status.className}`}>
                          {status.label === "In Hand" && <Clock className="mr-1 h-3 w-3" />}
                          {status.label === "Deposited" && <CheckCircle2 className="mr-1 h-3 w-3" />}
                          {status.label === "Cancelled" && <XCircle className="mr-1 h-3 w-3" />}
                          {status.label}
                        </Badge>
                      </TableCell>

                      <TableCell className="max-w-[170px] py-3.5 align-top">
                        {record.status === "Cleared & Deposited" ? (
                          <div>
                            <span className="block truncate text-[11px] font-semibold text-emerald-700">{record.destinationName}</span>
                            <span className="text-[10px] text-slate-400">{record.clearedBy || "Finance"}</span>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400">Awaiting settlement</span>
                        )}
                      </TableCell>

                      <TableCell className="py-3.5 pr-4 text-right align-top">
                        <div className="flex items-center justify-end gap-1.5">
                          {isPending && (
                            <PermissionGate feature="Delivery Cash Collections" action="special">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleOpenSettleModal(record.id)}
                                className="h-7 gap-1 border-emerald-300 bg-emerald-50/60 px-2 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                              >
                                <Wallet className="h-3 w-3 text-emerald-600" /> Settle
                              </Button>
                            </PermissionGate>
                          )}
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setDetailsTarget(record)}
                            aria-label={`View invoice ${record.invoiceNo}`}
                            className="h-7 px-2 text-slate-700 hover:bg-slate-50"
                          >
                            <Eye className="h-3.5 w-3.5 text-[#0090FF]" />
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void handleOpenPrint(record)}
                            aria-label={`Preview and print invoice ${record.invoiceNo}`}
                            className="h-7 cursor-pointer px-2 text-slate-700 hover:bg-slate-50"
                          >
                            <Printer className="h-3.5 w-3.5 text-slate-500" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })
              )}
            </TableBody>
          </Table>
        )}

        <div className="rounded-b-xl bg-white px-4 pb-4">
          <ServerListPagination
            page={currentPage}
            totalPages={totalPages}
            total={totalItems}
            limit={pageSize}
            loading={isLoading}
            onPageChange={(page) => setCurrentPage(page)}
            onLimitChange={(limit) => {
              setPageSize(limit)
              setCurrentPage(1)
            }}
          />
        </div>
      </Card>

      <Dialog open={Boolean(detailsTarget)} onOpenChange={(open) => !open && setDetailsTarget(null)}>
        <DialogContent className="max-h-[92vh] overflow-y-auto rounded-2xl bg-white p-5 sm:max-w-[620px] sm:p-6">
          {detailsTarget && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-base font-bold text-slate-900">
                  <Receipt className="h-4 w-4 text-[#0090FF]" />
                  Invoice Collection Details
                </DialogTitle>
                <DialogDescription className="text-xs text-slate-500">
                  {detailsTarget.receiptNo} · Invoice {detailsTarget.invoiceNo}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4 py-3 text-xs">
                <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div>
                    <p className="text-[10px] font-bold tracking-wide text-slate-400 uppercase">Invoice Amount</p>
                    <p className="mt-1 font-mono text-xl font-extrabold text-slate-900">{formatCurrency(detailsTarget.totalInvoiceAmount)}</p>
                  </div>
                  <Badge variant="outline" className={`text-[10px] font-bold ${statusLabel(detailsTarget).className}`}>
                    {statusLabel(detailsTarget).label}
                  </Badge>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="rounded-lg border border-slate-200 p-3">
                    <p className="text-[10px] font-bold text-slate-400 uppercase">Client Name</p>
                    <p className="mt-1 font-semibold text-slate-900">{detailsTarget.chemistName}</p>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3">
                    <p className="text-[10px] font-bold text-slate-400 uppercase">Collection Date</p>
                    <p className="mt-1 font-semibold text-slate-900">{detailsTarget.collectionDate}</p>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3">
                    <p className="text-[10px] font-bold text-slate-400 uppercase">Territory / MIO</p>
                    <p className="mt-1 font-semibold text-slate-900">{detailsTarget.territory}</p>
                    <p className="text-[11px] text-slate-500">{detailsTarget.salesRepName}</p>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3">
                    <p className="text-[10px] font-bold text-slate-400 uppercase">Settled To</p>
                    <p className="mt-1 font-semibold text-slate-900">{detailsTarget.destinationName || "Not deposited yet"}</p>
                    {detailsTarget.clearedBy && <p className="text-[11px] text-slate-500">By {detailsTarget.clearedBy}</p>}
                  </div>
                </div>

                {detailsTarget.notes && (
                  <div className="rounded-lg border border-slate-200 p-3">
                    <p className="text-[10px] font-bold text-slate-400 uppercase">Notes</p>
                    <p className="mt-1 text-slate-600">{detailsTarget.notes}</p>
                  </div>
                )}
              </div>

              <DialogFooter className="gap-2">
                <Button variant="outline" size="sm" onClick={() => setDetailsTarget(null)} className="gap-1.5 text-xs">
                  Close
                </Button>
                <Button variant="outline" size="sm" onClick={() => void handleOpenPrint(detailsTarget)} className="cursor-pointer gap-1.5 text-xs">
                  <Printer className="h-3.5 w-3.5" /> Print Preview
                </Button>
                {detailsTarget.status === "Pending Vault Clearance" && detailsTarget.orderStatus !== "Cancelled" && (
                  <>
                    <PermissionGate feature="Delivery Cash Collections" action="edit">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setDetailsTarget(null)
                          handleOpenEdit(detailsTarget)
                        }}
                        className="gap-1.5 text-xs"
                      >
                        <Pencil className="h-3.5 w-3.5 text-amber-600" /> Edit Invoice
                      </Button>
                    </PermissionGate>
                    <PermissionGate feature="Delivery Cash Collections" action="special">
                      <Button
                        size="sm"
                        onClick={() => {
                          setDetailsTarget(null)
                          handleOpenSettleModal(detailsTarget.id)
                        }}
                        className="gap-1.5 bg-emerald-600 text-xs text-white hover:bg-emerald-700"
                      >
                        <Wallet className="h-3.5 w-3.5" /> Settle Invoice
                      </Button>
                    </PermissionGate>
                  </>
                )}
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(editTarget)}
        onOpenChange={(open) => {
          if (!open && !isSavingEdit) setEditTarget(null)
        }}
      >
        <DialogContent className="max-h-[92vh] overflow-y-auto rounded-2xl bg-white p-5 sm:max-w-[560px] sm:p-6">
          {editTarget && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-base font-bold text-slate-900">
                  <Pencil className="h-4 w-4 text-amber-600" />
                  Edit In Hand Invoice
                </DialogTitle>
                <DialogDescription className="text-xs text-slate-500">
                  {editTarget.receiptNo} · {editTarget.invoiceNo}. Corrections are allowed before bank/cash settlement.
                </DialogDescription>
              </DialogHeader>

              <form onSubmit={handleSaveEdit} className="space-y-4 py-2 text-xs">
                <fieldset disabled={isSavingEdit} className="space-y-4">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label className="font-semibold text-slate-700">Invoice Number</Label>
                      <Input
                        value={editForm.invoiceNo}
                        onChange={(event) => setEditForm((current) => ({ ...current, invoiceNo: event.target.value }))}
                        className="h-8 font-mono text-xs"
                        required
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="font-semibold text-slate-700">Invoice Amount (৳)</Label>
                      <Input
                        type="number"
                        min="0.01"
                        step="any"
                        value={editForm.totalInvoiceAmount}
                        onChange={(event) => setEditForm((current) => ({ ...current, totalInvoiceAmount: Number(event.target.value) }))}
                        className="h-8 font-mono text-xs font-bold text-emerald-700"
                        required
                      />
                    </div>
                    <div className="relative space-y-1">
                      <Label className="font-semibold text-slate-700">Client Name</Label>
                      <Input
                        value={clientSearch}
                        onChange={(event) => {
                          setClientSearch(event.target.value)
                          setEditForm((current) => ({ ...current, chemistName: event.target.value }))
                          setShowClientSuggestions(true)
                        }}
                        onFocus={() => setShowClientSuggestions(true)}
                        onBlur={() => setTimeout(() => setShowClientSuggestions(false), 150)}
                        placeholder="Search active client..."
                        autoComplete="off"
                        className="h-8 text-xs"
                        required
                      />
                      {showClientSuggestions && clientMatches.length > 0 && (
                        <div className="absolute top-full right-0 left-0 z-50 mt-1 max-h-48 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg">
                          {clientMatches.map((client) => (
                            <button
                              key={client.id}
                              type="button"
                              onMouseDown={(event) => {
                                event.preventDefault()
                                handleSelectClient(client)
                              }}
                              className="flex w-full items-center justify-between gap-2 border-b border-slate-50 px-3 py-2 text-left text-xs last:border-0 hover:bg-blue-50"
                            >
                              <span className="min-w-0">
                                <strong className="block truncate text-slate-900">{client.pharmacyName}</strong>
                                <span className="text-[10px] text-slate-400">
                                  {client.clientCode} · {client.territory || "No territory"}
                                </span>
                              </span>
                              <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[9px] font-semibold text-slate-600">
                                {client.status}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="relative space-y-1">
                      <Label className="font-semibold text-slate-700">Sales Representative (MIO)</Label>
                      <Input
                        value={repSearch}
                        onChange={(event) => {
                          setRepSearch(event.target.value)
                          setEditForm((current) => ({ ...current, salesRepName: event.target.value }))
                          setShowRepSuggestions(true)
                        }}
                        onFocus={() => setShowRepSuggestions(true)}
                        onBlur={() => setTimeout(() => setShowRepSuggestions(false), 150)}
                        placeholder="Search sales representative..."
                        autoComplete="off"
                        className="h-8 text-xs"
                        required
                      />
                      {showRepSuggestions && repMatches.length > 0 && (
                        <div className="absolute top-full right-0 left-0 z-50 mt-1 max-h-48 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg">
                          {repMatches.map((staff) => (
                            <button
                              key={staff.id}
                              type="button"
                              onMouseDown={(event) => {
                                event.preventDefault()
                                handleSelectRep(staff)
                              }}
                              className="flex w-full flex-col border-b border-slate-50 px-3 py-2 text-left text-xs last:border-0 hover:bg-blue-50"
                            >
                              <strong className="text-slate-900">{staff.fullName}</strong>
                              <span className="text-[10px] text-slate-400">
                                {staff.designation || staff.department || "Field Force"}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="space-y-1 sm:col-span-2">
                      <GlobalCalendar
                        id="edit-collection-date"
                        name="collectionDate"
                        label="Collection Date"
                        value={editForm.collectionDate}
                        onValueChange={(collectionDate) =>
                          setEditForm((current) => ({ ...current, collectionDate }))
                        }
                        formatStr="dd MMM yyyy"
                        size="sm"
                        required
                        clearable={false}
                        className="font-mono"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <Label className="font-semibold text-slate-700">Notes</Label>
                    <Textarea
                      value={editForm.notes}
                      onChange={(event) => setEditForm((current) => ({ ...current, notes: event.target.value }))}
                      className="min-h-16 text-xs"
                      placeholder="Optional correction note for finance..."
                    />
                  </div>
                </fieldset>

                <DialogFooter>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setEditTarget(null)}
                    disabled={isSavingEdit}
                    className="h-8 text-xs"
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    disabled={isSavingEdit}
                    className="h-8 gap-1.5 bg-[#0090FF] text-xs text-white hover:bg-[#0080e5]"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    {isSavingEdit ? "Saving..." : "Save Invoice"}
                  </Button>
                </DialogFooter>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={isSettlementOpen} onOpenChange={setIsSettlementOpen}>
        <DialogContent className="rounded-2xl bg-white p-5 sm:max-w-[520px] sm:p-6">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-bold text-slate-900">
              <Landmark className="h-4 w-4 text-emerald-600" />
              Settle In Hand Invoices
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Deposit {selectedIds.length} selected invoice(s) totaling {formatCurrency(selectedTotal)} into a bank account or cash drawer.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleConfirmSettlement} className="space-y-4 py-2 text-xs">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[10px] font-bold tracking-wide text-emerald-700 uppercase">
                    Settlement Amount
                  </p>
                  <p className="mt-0.5 text-[11px] text-emerald-700/80">
                    {selectedIds.length} invoice(s) selected
                  </p>
                </div>
                <p className="font-mono text-2xl font-extrabold text-emerald-800">
                  {formatCurrency(selectedTotal)}
                </p>
              </div>
              {selectedCollections.length > 0 && (
                <div className="mt-3 max-h-28 space-y-1 overflow-y-auto border-t border-emerald-200/70 pt-2">
                  {selectedCollections.map((invoice) => (
                    <div key={invoice.id} className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="truncate font-medium text-emerald-900">
                        {invoice.invoiceNo} · {invoice.chemistName}
                      </span>
                      <span className="shrink-0 font-mono font-semibold text-emerald-800">
                        {formatCurrency(invoice.totalInvoiceAmount)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3 text-emerald-800">
              <p className="flex items-center gap-1.5 font-semibold">
                <AlertCircle className="h-3.5 w-3.5" />
                This posts an inflow to the selected financial account and marks the invoices Deposited.
              </p>
            </div>

            <div className="space-y-1">
              <Label className="font-semibold text-slate-700">Settlement Type</Label>
              <Select value={settlementType} onValueChange={(value) => handleSettlementTypeChange(value as "Bank Account" | "Cash Drawer")}>
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="text-xs">
                  <SelectItem value="Bank Account">Bank Account</SelectItem>
                  <SelectItem value="Cash Drawer">Cash Drawer</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <Label className="font-semibold text-slate-700">Destination Account</Label>
              <Select
                value={settlementAccountId}
                onValueChange={(accountId) => {
                  setSettlementAccountId(accountId)
                  const account = accounts.find((item) => item.id === accountId)
                  setSettlementDestinationName(account?.accountTitle || "")
                }}
              >
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue placeholder="Select an account..." />
                </SelectTrigger>
                <SelectContent className="text-xs">
                  {accounts
                    .filter((account) => account.category === (settlementType === "Bank Account" ? "BANK" : "CASH"))
                    .map((account) => (
                      <SelectItem key={account.id} value={account.id}>
                        {account.accountTitle} · {account.institution || account.branch || account.category}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <Label className="font-semibold text-slate-700">Destination Name</Label>
              <Input
                value={settlementDestinationName}
                onChange={(event) => setSettlementDestinationName(event.target.value)}
                placeholder="Bank or cash drawer name"
                className="h-8 text-xs"
                required
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setIsSettlementOpen(false)} disabled={isSettling} className="h-8 text-xs">
                Cancel
              </Button>
              <Button type="submit" disabled={isSettling} className="h-8 gap-1.5 bg-emerald-600 text-xs text-white hover:bg-emerald-700">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {isSettling ? "Settling..." : "Confirm Settlement"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={isPrintOpen}
        onOpenChange={(open) => {
          setIsPrintOpen(open)
          if (!open) setPrintData(null)
        }}
      >
        <DialogContent
          id="collection-invoice-print-dialog"
          aria-describedby={undefined}
          showCloseButton={false}
          className="flex max-h-[96vh] w-[calc(100vw-2rem)] max-w-[1400px] flex-col overflow-hidden rounded-xl bg-white p-0"
        >
          <div className="flex flex-col gap-3 border-b border-slate-100 bg-slate-50 p-4 print:hidden sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <div>
              <DialogTitle className="text-xs font-bold text-slate-700">
                Invoice Preview — {printData?.collection.invoiceNo || "Loading..."}
              </DialogTitle>
              <DialogDescription className="mt-0.5 text-[11px] text-slate-500">
                Two print copies: INVOICE and OFFICE COPY.
              </DialogDescription>
            </div>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                onClick={() => printInvoice(printData?.collection.invoiceNo || printData?.order?.invoiceNumber)}
                disabled={isPrintLoading || !printOrder}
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
            {isPrintLoading || !printData || !printOrder ? (
              <SkeletonStatus
                label="Preparing invoice copies..."
                className="mx-auto w-full max-w-[680px] rounded-lg border border-slate-300 bg-white p-4 sm:p-6"
              >
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="space-y-2">
                      <Skeleton className="h-5 w-40 max-w-full" />
                      <Skeleton className="h-3 w-56 max-w-full" />
                    </div>
                    <div className="space-y-2">
                      <Skeleton className="ml-auto h-5 w-28" />
                      <Skeleton className="ml-auto h-3 w-40" />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {Array.from({ length: 4 }).map((_, index) => (
                      <div key={index} className="space-y-1.5">
                        <Skeleton className="h-3 w-16" />
                        <Skeleton className="h-3.5 w-24 max-w-full" />
                      </div>
                    ))}
                  </div>
                  <SkeletonTable rows={4} columns={4} />
                  <div className="ml-auto w-full max-w-xs space-y-2 border-t border-slate-100 pt-3">
                    <div className="flex items-center justify-between gap-4">
                      <Skeleton className="h-3 w-24" />
                      <Skeleton className="h-3 w-20" />
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <Skeleton className="h-3 w-28" />
                      <Skeleton className="h-3 w-24" />
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <Skeleton className="h-4 w-24" />
                      <Skeleton className="h-4 w-28" />
                    </div>
                  </div>
                </div>
              </SkeletonStatus>
            ) : (
              <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
                {["INVOICE", "OFFICE COPY"].map((copyLabel) => (
                  <div
                    key={copyLabel}
                    className="min-w-0 rounded-lg border border-slate-300 bg-white p-3 shadow-sm sm:p-5"
                  >
                    {renderInvoiceCopy(copyLabel)}
                  </div>
                ))}
              </div>
            )}
          </div>

          {printData && printOrder && (
            <div id="collection-invoice-print-pages" className="hidden">
              <div className="collection-invoice-page">
                {renderInvoiceCopy("INVOICE")}
              </div>
              <div className="collection-invoice-page">
                {renderInvoiceCopy("OFFICE COPY")}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

export default function DeliveryCashCollectionsPage() {
  return (
    <React.Suspense
      fallback={
        <SkeletonStatus
          label="Loading invoice collection register..."
          className="mx-auto max-w-[1420px]"
          contentClassName="space-y-6"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-2">
              <Skeleton className="h-6 w-64 max-w-full" />
              <Skeleton className="h-3 w-80 max-w-full" />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Skeleton className="h-9 w-36 rounded-lg" />
              <Skeleton className="h-9 w-40 rounded-lg" />
            </div>
          </div>
          <SkeletonKpiGrid count={4} />
          <SkeletonTableCard columns={8} rows={6} toolbar pagination />
        </SkeletonStatus>
      }
    >
      <DeliveryCollectionsContent />
    </React.Suspense>
  )
}
