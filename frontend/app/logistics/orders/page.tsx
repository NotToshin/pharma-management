"use client"

import { printInvoice } from "@/lib/print-invoice"
import PermissionGate from "@/components/permission-gate"

import * as React from "react"
import { DivisionTerritoryFields } from "@/components/division-territory-fields"
import { groupTerritories, useTerritories } from "@/hooks/use-territories"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { API_URL, apiFetch } from "@/lib/api"
import { isMioUser } from "@/lib/auth"
import { usePermission } from "@/hooks/usePermission"
import { toast } from "sonner"
import { DeleteConfirmationModal } from "@/components/ui/delete-confirmation-modal"
import {
  Skeleton,
  SkeletonKpiGrid,
  SkeletonStatus,
  SkeletonTableCard,
  SkeletonTableRows,
} from "@/components/ui/skeleton"
import {
  ServerListPagination,
  ServerListToolbar,
  useServerListQuery,
} from "@/components/server-list-controls"
import { useSearchParams } from "next/navigation"
import { Card } from "@/components/ui/card"
import { GlobalCalendar } from "@/components/ui/global-calendar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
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
  DialogTrigger,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  Filter,
  Plus,
  ChevronDown,
  Download,
  CheckCircle2,
  AlertTriangle,
  FileText,
  Boxes,
  MoreHorizontal,
  Store,
  Printer,
  Pencil,
  ShieldAlert,
  Trash2,
  UserCheck,
  PackageCheck,
  Wallet,
} from "lucide-react"
import { OrderInvoiceSheet } from "@/components/logistics/order-invoice"

function defaultOrderDateValue() {
  return new Date().toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  })
}

interface InvoiceItem {
  no: number
  description: string
  quantity: number
  unitCost: number
  total: number
}

type DiscountMethod = "percent" | "amount"

interface SalesOrder {
  id: string
  orderNumber: string
  orderDate: string
  pharmacyName: string
  contactNo?: string | null
  territory: string
  territoryId?: string | null
  assignedMio: string
  itemsSummary: string
  itemsDetail: InvoiceItem[]
  totalBoxes: number
  orderValue: number
  paidAmount?: number
  paymentStatus?: string
  discountPercent: number
  discountAmount: number
  comments: string
  deliveryMethod:
    | "Sales Representative"
    | "Medical Information Officer"
    | "Third Party Courier"
  status:
    | "Pending Credit Check"
    | "FEFO Allocated"
    | "Out for Delivery"
    | "Delivered & Invoiced"
    | "Cancelled"
  invoiceNumber: string
  paymentTerms?: string | null
}

interface ClientOption {
  id: string
  clientCode: string
  pharmacyName: string
  territory: string
  assignedMio: string
  status: string
  creditLimitBDT: number
  outstandingBalanceBDT: number
  address?: string
  phone?: string
  proprietor?: string
  creditTermDays?: number
}

interface StaffOption {
  id: string
  fullName: string
  department: string
  designation: string
}

interface StockProduct {
  id: string
  name: string
  skuCode: string
  stockQty: number
  unitPrice: number
}

function parseSummaryToRows(
  summary: string,
  totalVal: number,
  totalBoxes: number
): InvoiceItem[] {
  if (!summary)
    return [
      {
        no: 1,
        description: "Pharmaceutical Products",
        quantity: 1,
        unitCost: totalVal,
        total: totalVal,
      },
    ]

  const parts = summary
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
  if (parts.length <= 1 && !summary.includes("(")) {
    return [
      {
        no: 1,
        description: summary,
        quantity: totalBoxes || 1,
        unitCost: totalBoxes ? Math.round(totalVal / totalBoxes) : totalVal,
        total: totalVal,
      },
    ]
  }

  const parsed: InvoiceItem[] = []
  let remainingVal = totalVal

  parts.forEach((part, index) => {
    const match = part.match(/^(.*?)(?:\s*\((\d+)\))?$/)
    const desc = match ? match[1].trim() : part
    const qty = match && match[2] ? parseInt(match[2], 10) : 1
    const approxUnit = Math.round(totalVal / (totalBoxes || parts.length || 1))
    const lineTotal =
      index === parts.length - 1 ? remainingVal : approxUnit * qty
    remainingVal -= lineTotal

    parsed.push({
      no: index + 1,
      description: desc,
      quantity: qty,
      unitCost: qty > 0 ? Math.round(lineTotal / qty) : 0,
      total: lineTotal,
    })
  })

  return parsed
}

function mapSalesOrder(item: any, idx: number): SalesOrder {
  let parsedItems: InvoiceItem[] = []
  if (
    Array.isArray(item.itemsDetail) &&
    item.itemsDetail.length > 0
  ) {
    parsedItems = item.itemsDetail.map((it: any) => ({
      no: Number(it.no) || 1,
      description: it.description,
      quantity: Number(it.quantity) || 1,
      unitCost: Number(it.unitCost) || 0,
      total: Number(it.total) || 0,
    }))
  } else if (typeof item.itemsDetail === "string") {
    try {
      parsedItems = JSON.parse(item.itemsDetail)
    } catch {
      parsedItems = parseSummaryToRows(
        item.itemsSummary,
        Number(item.orderValue) || 0,
        Number(item.totalBoxes) || 1
      )
    }
  } else {
    parsedItems = parseSummaryToRows(
      item.itemsSummary,
      Number(item.orderValue) || 0,
      Number(item.totalBoxes) || 1
    )
  }

  const sequentialInvoiceNo = item.invoiceNumber || ""
  const computedSubtotal = parsedItems.reduce(
    (acc, curr) => acc + (curr.total || 0),
    0
  )

  // The backend's discount field stores a monetary amount.
  const monetaryDiscount = Number(item.discountAmount ?? item.discount ??
    Math.round((computedSubtotal * Number(item.discountPercent ?? 0)) / 100))
  const rawPct = Number(item.discountPercent ??
    (computedSubtotal > 0 ? (monetaryDiscount / computedSubtotal) * 100 : 0))
  // Keep edit recalculation exact while trimming binary float noise for display.
  const pct = Math.max(0, Math.round(rawPct * 1e6) / 1e6)

  return {
    id: item.id,
    orderNumber:
      item.orderNumber ||
      `SO-2026-${String(idx + 1).padStart(4, "0")}`,
    orderDate: item.orderDate || "",
    pharmacyName: item.pharmacyName,
    contactNo: item.contactNo ?? null,
    territory: item.territory || "",
    territoryId: item.territoryId || null,
    assignedMio: item.assignedMio || "",
    paymentTerms: item.paymentTerms ?? null,
    itemsSummary: item.itemsSummary || "General Formulations",
    itemsDetail: parsedItems,
    totalBoxes: Number(item.totalBoxes) || 1,
    orderValue:
      Number(item.orderValue ?? Math.max(0, computedSubtotal - monetaryDiscount)),
    paidAmount: Number(item.paidAmount) || 0,
    paymentStatus: item.paymentStatus || "UNPAID",
    discountPercent: pct,
    discountAmount: monetaryDiscount,
    comments: item.comments || "",
    deliveryMethod: item.deliveryMethod || "Sales Representative",
    status: item.status || "FEFO Allocated",
    invoiceNumber: sequentialInvoiceNo,
  }
}

function numberToWordsBDT(num: number): string {
  if (num === 0) return "Zero Taka Only"
  const a = [
    "",
    "One",
    "Two",
    "Three",
    "Four",
    "Five",
    "Six",
    "Seven",
    "Eight",
    "Nine",
    "Ten",
    "Eleven",
    "Twelve",
    "Thirteen",
    "Fourteen",
    "Fifteen",
    "Sixteen",
    "Seventeen",
    "Eighteen",
    "Nineteen",
  ]
  const b = [
    "",
    "",
    "Twenty",
    "Thirty",
    "Forty",
    "Fifty",
    "Sixty",
    "Seventy",
    "Eighty",
    "Ninety",
  ]

  function inWords(n: number): string {
    if (n < 20) return a[n]
    if (n < 100)
      return b[Math.floor(n / 10)] + (n % 10 !== 0 ? " " + a[n % 10] : "")
    if (n < 1000)
      return (
        a[Math.floor(n / 100)] +
        " Hundred" +
        (n % 100 !== 0 ? " and " + inWords(n % 100) : "")
      )
    if (n < 100000)
      return (
        inWords(Math.floor(n / 1000)) +
        " Thousand" +
        (n % 1000 !== 0 ? " " + inWords(n % 1000) : "")
      )
    if (n < 10000000)
      return (
        inWords(Math.floor(n / 100000)) +
        " Lakh" +
        (n % 100000 !== 0 ? " " + inWords(n % 100000) : "")
      )
    return (
      inWords(Math.floor(n / 10000000)) +
      " Crore" +
      (n % 10000000 !== 0 ? " " + inWords(n % 10000000) : "")
    )
  }

  const rounded = Math.round(Math.abs(num))
  return inWords(rounded).trim() + " Taka Only"
}

function StockProductPicker({
  lineNumber,
  value,
  open,
  products,
  onValueChange,
  onOpenChange,
  onSelect,
  inputClassName,
}: {
  lineNumber: number
  value: string
  open: boolean
  products: StockProduct[]
  onValueChange: (value: string) => void
  onOpenChange: (open: boolean) => void
  onSelect: (product: StockProduct) => void
  inputClassName?: string
}) {
  const query = value.trim().toLowerCase()
  const isExactMatch = products.some(
    (product) => product.name.toLowerCase() === query
  )
  const filtered =
    !query || isExactMatch
      ? products
      : products.filter((product) =>
          product.name.toLowerCase().includes(query) || product.skuCode.toLowerCase().includes(query)
        )

  return (
    <div className="relative" data-product-dropdown="true">
      <Input
        aria-label={`Product or medicine for line ${lineNumber}`}
        placeholder="Choose or search stock product..."
        value={value}
        onChange={(event) => {
          onValueChange(event.target.value)
          onOpenChange(true)
        }}
        onFocus={() => onOpenChange(true)}
        onClick={() => onOpenChange(true)}
        className={inputClassName}
        autoComplete="off"
      />
      <button
        type="button"
        tabIndex={-1}
        aria-label={open ? "Close stock products" : "Show stock products"}
        aria-expanded={open}
        onClick={() => onOpenChange(!open)}
        className="absolute top-1/2 right-1 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-slate-400 hover:text-slate-600 focus:outline-none"
      >
        <ChevronDown className="h-3.5 w-3.5" />
      </button>

      {open && (
        <div className="absolute inset-x-0 top-full z-50 mt-1 max-h-60 overflow-y-auto overscroll-contain rounded-lg border border-slate-200 bg-white shadow-xl">
          {filtered.map((product) => {
            const isSelected = product.name.toLowerCase() === query
            return (
              <button
                type="button"
                key={product.id}
                onClick={() => onSelect(product)}
                className={`flex w-full items-center justify-between gap-3 border-b border-slate-100 px-3 py-2 text-left text-xs last:border-0 hover:bg-blue-50 ${
                  isSelected ? "bg-blue-50/60 font-semibold" : ""
                }`}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-bold text-slate-900">
                    {product.name}
                  </span>
                  <span className="mt-0.5 block font-mono text-[10px] font-semibold text-emerald-600">
                  {product.skuCode} · Stock: {product.stockQty} boxes
                  </span>
                </span>
                <span className="shrink-0 font-mono text-xs font-bold whitespace-nowrap text-slate-700">
                  {product.unitPrice > 0
                    ? `৳${product.unitPrice.toLocaleString("en-IN")}`
                    : "Rate on entry"}
                </span>
              </button>
            )
          })}
          {filtered.length === 0 && (
            <div className="px-3 py-2 text-xs text-slate-400 italic">
              {products.length === 0
                ? "No inventory products available"
                : "No matching inventory products found"}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function LogisticsOrdersContent() {
  const { user: sessionUser } = usePermission()
  const isMioSession = isMioUser(sessionUser)
  const searchParams = useSearchParams()
  const router = useRouter()

  const [orders, setOrders] = React.useState<SalesOrder[]>([])
  const [loading, setLoading] = React.useState(true)

  const listQuery = useServerListQuery({
    initialLimit: 10,
    initialSortBy: "createdAt",
    initialSortOrder: "desc",
    initialFilters: { status: "all", territory: "all" },
  })
  const [totalPages, setTotalPages] = React.useState(1)
  const [totalCount, setTotalCount] = React.useState(0)
  const [orderStats, setOrderStats] = React.useState<{
    totalOrders: number
    grossValue: number
    activeReps: number
    pendingCredit: number
    delivered: number
    nonCancelled: number
    otifRate: number
  } | null>(null)

  const [clientList, setClientList] = React.useState<ClientOption[]>([])
  const [staffList, setStaffList] = React.useState<StaffOption[]>([])
  const [productCatalog, setProductCatalog] = React.useState<StockProduct[]>([])

  const [pharmacyInput, setPharmacyInput] = React.useState("")
  const [contactNo, setContactNo] = React.useState("")
  const [orderDate, setOrderDate] = React.useState(defaultOrderDateValue)
  const [pharmacySuggestions, setPharmacySuggestions] = React.useState<
    ClientOption[]
  >([])
  const [activeSuggestionRow, setActiveSuggestionRow] = React.useState<
    number | null
  >(null)

  React.useEffect(() => {
    if (activeSuggestionRow === null) return
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement
      if (!target.closest("[data-product-dropdown]")) {
        setActiveSuggestionRow(null)
      }
    }
    document.addEventListener("mousedown", handleClickOutside)
    return () => {
      document.removeEventListener("mousedown", handleClickOutside)
    }
  }, [activeSuggestionRow])

  const [isNewOrderOpen, setIsNewOrderOpen] = React.useState(false)
  const [editingOrder, setEditingOrder] = React.useState<SalesOrder | null>(null)
  const [cancelTarget, setCancelTarget] = React.useState<SalesOrder | null>(null)
  const [isCancelling, setIsCancelling] = React.useState(false)
  const orderRetry = React.useRef<{ payload: string; key: string } | null>(null)
  const [isSavingOrder, setIsSavingOrder] = React.useState(false)
  const { territories: masterTerritories, loading: territoriesLoading, error: territoriesError } = useTerritories()
  const [territory, setTerritory] = React.useState("")
  const [orderTerritoryId, setOrderTerritoryId] = React.useState("")
  const [assignedMio, setAssignedMio] = React.useState("")
  const [deliveryMethod, setDeliveryMethod] = React.useState<
    SalesOrder["deliveryMethod"]
  >("Sales Representative")
  const [orderComments, setOrderComments] = React.useState("")
  const [discountMethod, setDiscountMethod] = React.useState<DiscountMethod>("percent")
  const [discountPercent, setDiscountPercent] = React.useState<number>(0)
  const [discountAmount, setDiscountAmount] = React.useState<number>(0)

  const orderTerritoryGroups = React.useMemo(() => groupTerritories(
    masterTerritories,
    territory
  ), [masterTerritories, territory])

  const selectedOrderTerritory = React.useMemo(() => (
    Object.values(orderTerritoryGroups).flat().find((t) => t.id === orderTerritoryId) ??
    Object.values(orderTerritoryGroups).flat().find(
      (t) => t.name.toLowerCase() === territory.trim().toLowerCase()
    )
  ), [orderTerritoryGroups, orderTerritoryId, territory])

  const [lineItems, setLineItems] = React.useState<InvoiceItem[]>([
    { no: 1, description: "", quantity: 1, unitCost: 0, total: 0 },
  ])

  const [clientCreditNotice, setClientCreditNotice] = React.useState<{
    status: string
    avail: string
  } | null>(null)
  const [selectedOrder, setSelectedOrder] = React.useState<SalesOrder | null>(null)
  const [isInspectOpen, setIsInspectOpen] = React.useState(false)

  const fetchOrders = React.useCallback(async (queryString = listQuery.queryKey) => {
    try {
      setLoading(true)
      const ordRes = await apiFetch(`${API_URL}/orders?${queryString}`, { cache: "no-store" })
      if (!ordRes.ok) {
        throw new Error(`Unable to load current orders: ${ordRes.statusText}`)
      }
      const ordData = await ordRes.json()
      const rawOrders = Array.isArray(ordData) ? ordData : ordData?.data || []
      const meta = ordData.meta || {}

      const mappedOrders = rawOrders.map((item: any, idx: number) => mapSalesOrder(item, idx))
      setOrders(mappedOrders)
      setTotalPages(meta.totalPages || meta.totalPage || 1)
      setTotalCount(meta.total ?? rawOrders.length)

      setLoading(false)
      return mappedOrders as SalesOrder[]
    } catch (err) {
      console.error("Error loading logistics records:", err)
      setLoading(false)
      return false
    }
  }, [listQuery.queryKey])

  const fetchOrderStats = React.useCallback(async () => {
    try {
      const res = await apiFetch(`${API_URL}/orders/stats`)
      if (res.ok) {
        const json = await res.json()
        setOrderStats(json.data)
      }
    } catch (err) {
      console.warn("Could not fetch order statistics:", err)
    }
  }, [])

  const fetchSupportData = React.useCallback(async () => {
    try {
      const [clientRes, staffRes, invRes] = await Promise.all([
        apiFetch(`${API_URL}/clients/options`, { cache: "no-store" }).catch(() => ({
          ok: false,
          json: async () => [],
        })),
        apiFetch(`${API_URL}/staff/options`).catch(() => ({
          ok: false,
          json: async () => [],
        })),
        // Connected directly to the live inventory batch ledger
        apiFetch(`${API_URL}/inventory/options`).catch(() => ({
          ok: false,
          json: async () => [],
        })),
      ])

      // Dynamic Product Catalog mapped from live inventory batches
      if (invRes.ok) {
        const batchData = await invRes.json()
        const rawBatches = Array.isArray(batchData) ? batchData : batchData?.data || []
        if (Array.isArray(rawBatches) && rawBatches.length > 0) {
          // Keep variants separate. The server rechecks identity, expiry and stock at booking.
          const groupedMap = new Map<string, StockProduct>()

          rawBatches.forEach((b: any) => {
            const name = (b.brandName || b.name || "Medicine").trim()
            const skuCode = String(b.skuCode || "").trim()
            const bin = String(b.warehouseBin || "").trim()
            const expiry = String(b.expiryDate || "")
            if (!skuCode || /quarantine|^Q-/i.test(bin) || !/^\d{4}-\d{2}-\d{2}$/.test(expiry) ||
              !(Date.parse(expiry) > Date.now()) || new Date(expiry).toISOString().slice(0, 10) !== expiry) return
            const units = Number(b.availableUnits ?? b.stockQty ?? 0)
            if (!(units > 0)) return
            const price = Number(b.unitPrice ?? 0)

            if (!groupedMap.has(skuCode)) {
              groupedMap.set(skuCode, {
                skuCode,
                id: b.id,
                name: name,
                stockQty: units,
                unitPrice: price,
              })
            } else {
              const current = groupedMap.get(skuCode)!
              current.stockQty += units
              // Keep latest unit price if available
              if (price > 0) current.unitPrice = price
            }
          })

          setProductCatalog(Array.from(groupedMap.values()))
        } else {
          setProductCatalog([])
        }
      }

      if (clientRes.ok) {
        const clientData = await clientRes.json()
        const rawClients = Array.isArray(clientData) ? clientData : clientData?.data || []
        setClientList(rawClients)
      }

      if (staffRes.ok) {
        const staffData = await staffRes.json()
        const rawStaff = Array.isArray(staffData) ? staffData : staffData?.data || []
        setStaffList(rawStaff)
      }
    } catch (err) {
      console.error("Error loading logistics supporting records:", err)
    }
  }, [])

  React.useEffect(() => {
    fetchOrders(listQuery.queryKey)
  }, [fetchOrders, listQuery.queryKey])

  React.useEffect(() => {
    fetchSupportData()
    fetchOrderStats()
  }, [fetchSupportData, fetchOrderStats])

  // An MIO books every order under their own name; the API also forces this on
  // write and filters the list on read.
  React.useEffect(() => {
    if (isNewOrderOpen && !editingOrder && isMioSession && sessionUser?.name) {
      setAssignedMio(sessionUser.name)
    }
  }, [isNewOrderOpen, editingOrder, isMioSession, sessionUser?.name])

  React.useEffect(() => {
    const incomingPharmacy = searchParams.get("pharmacy")
    const incomingTerritory = searchParams.get("territory")
    const incomingMio = searchParams.get("mio")
    const incomingCredit = searchParams.get("creditStatus")
    const incomingAvail = searchParams.get("availableCredit")

    if (incomingPharmacy) {
      setPharmacyInput(incomingPharmacy)
      if (incomingTerritory) setTerritory(incomingTerritory)
      if (isMioSession && sessionUser?.name) setAssignedMio(sessionUser.name)
      else if (incomingMio) setAssignedMio(incomingMio)
      if (incomingCredit) {
        setClientCreditNotice({
          status: incomingCredit,
          avail: incomingAvail || "0",
        })
      }
      setIsNewOrderOpen(true)
    }
  }, [searchParams, isMioSession, sessionUser?.name])

  const handlePharmacyTyping = (val: string) => {
    setPharmacyInput(val)
    if (!val.trim()) {
      setPharmacySuggestions([])
      return
    }
    const query = val.toLowerCase()
    const matches = clientList.filter(
      (c) =>
        c.pharmacyName.toLowerCase().includes(query) ||
        c.clientCode.toLowerCase().includes(query)
    )
    setPharmacySuggestions(matches)
  }

  const handleSelectPharmacy = (client: ClientOption) => {
    setPharmacyInput(client.pharmacyName)
    setContactNo(client.phone || "")
    setTerritory(client.territory || "")
    setOrderTerritoryId("")
    setAssignedMio(
      isMioSession && sessionUser?.name ? sessionUser.name : (client.assignedMio || "")
    )
    const creditLimit = Number(client.creditLimitBDT)
    const outstanding = Number(client.outstandingBalanceBDT)
    const hasCredit = Number.isFinite(creditLimit) && Number.isFinite(outstanding)
    setClientCreditNotice({
      status: client.status,
      avail: hasCredit ? String(Math.max(0, creditLimit - outstanding)) : "",
    })
    setPharmacySuggestions([])
  }

  const handleRemoveLineItem = (index: number) => {
    if (lineItems.length === 1) {
      setLineItems([
        { no: 1, description: "", quantity: 1, unitCost: 0, total: 0 },
      ])
      return
    }
    setLineItems((prev) =>
      prev
        .filter((_, i) => i !== index)
        .map((item, idx) => ({
          ...item,
          no: idx + 1,
        }))
    )
  }

  const handleAddLineItem = () => {
    setLineItems((prev) => [
      ...prev,
      {
        no: prev.length + 1,
        description: "",
        quantity: 1,
        unitCost: 0,
        total: 0,
      },
    ])
  }

  const handleUpdateLineItem = (
    index: number,
    field: keyof InvoiceItem,
    value: any
  ) => {
    setLineItems((prev) =>
      prev.map((item, i) => {
        if (i === index) {
          const updated = { ...item, [field]: field === "quantity" || field === "unitCost" ? Number(value) : value }
          if (field === "quantity" || field === "unitCost") {
            const qty =
              field === "quantity" ? Number(value) || 0 : item.quantity
            const cost =
              field === "unitCost" ? Number(value) || 0 : item.unitCost
            updated.total = Math.round(qty * cost * 100) / 100
          }
          return updated
        }
        return item
      })
    )
  }

  const handleSelectStockProduct = (index: number, prod: StockProduct) => {
    setLineItems((prev) =>
      prev.map((item, i) => {
        if (i === index) {
          return {
            ...item,
            description: productCatalog.some(other =>
              other.name.toLowerCase() === prod.name.toLowerCase() && other.skuCode !== prod.skuCode
            ) ? prod.skuCode : prod.name,
            unitCost: prod.unitPrice,
            total: (item.quantity || 1) * prod.unitPrice,
          }
        }
        return item
      })
    )
    setActiveSuggestionRow(null)
  }

  const validLineItems = React.useMemo(
    () => lineItems.filter((item) => item.description.trim() !== ""),
    [lineItems]
  )

  const calculatedSubtotal = React.useMemo(
    () => validLineItems.reduce((acc, curr) => acc + curr.total, 0),
    [validLineItems]
  )

  // Global Delete Modal State
  const [orderToDelete, setOrderToDelete] = React.useState<SalesOrder | null>(null)
  const [isDeleteModalOpen, setIsDeleteModalOpen] = React.useState(false)
  const [isDeletingOrder, setIsDeletingOrder] = React.useState(false)

  const calculatedDiscountAmount = React.useMemo(() => {
    if (discountMethod === "amount") {
      return Math.min(calculatedSubtotal, Math.max(0, Math.round(discountAmount || 0)))
    }
    return Math.min(
      calculatedSubtotal,
      Math.round((calculatedSubtotal * (discountPercent || 0)) / 100)
    )
  }, [calculatedSubtotal, discountAmount, discountMethod, discountPercent])

  // The inactive method mirrors the active one so both boxes show the same deduction.
  const effectiveDiscountPercent = calculatedSubtotal > 0
    ? Math.round((calculatedDiscountAmount / calculatedSubtotal) * 10000) / 100
    : 0
  const discountPercentDisplay = discountMethod === "percent"
    ? (Number.isFinite(discountPercent) ? Number(discountPercent.toFixed(2)) : 0)
    : effectiveDiscountPercent

  const calculatedGrandTotal = Math.max(
    0,
    calculatedSubtotal - calculatedDiscountAmount
  )

  const handleDiscountMethodChange = (method: DiscountMethod) => {
    if (method === discountMethod) return
    if (method === "amount") {
      setDiscountAmount(calculatedDiscountAmount)
    } else {
      setDiscountPercent(effectiveDiscountPercent)
    }
    setDiscountMethod(method)
  }

  const totalBoxesCalculated = React.useMemo(
    () =>
      validLineItems.reduce(
        (acc, curr) => acc + (Number(curr.quantity) || 0),
        0
      ),
    [validLineItems]
  )

  const itemsSummaryString = React.useMemo(
    () =>
      validLineItems
        .map((i) => `${i.description} (${i.quantity})`)
        .join(", ") || "General Pharmaceuticals",
    [validLineItems]
  )

  const nextSerialInvoiceNo = `INV-2026-${String(totalCount + 1).padStart(4, "0")}`

  const resetOrderForm = () => {
    setPharmacyInput("")
    setContactNo("")
    setOrderDate(defaultOrderDateValue())
    setPharmacySuggestions([])
    setAssignedMio("")
    setTerritory("")
    setOrderTerritoryId("")
    setLineItems([{ no: 1, description: "", quantity: 1, unitCost: 0, total: 0 }])
    setDiscountMethod("percent")
    setDiscountPercent(0)
    setDiscountAmount(0)
    setOrderComments("")
    setDeliveryMethod("Sales Representative")
    setClientCreditNotice(null)
    setActiveSuggestionRow(null)
  }

  const handleOrderDialogChange = (open: boolean) => {
    if (isSavingOrder) return
    setIsNewOrderOpen(open)
    if (!open && editingOrder) {
      setEditingOrder(null)
      resetOrderForm()
    }
  }

  const handleEditOrder = async (order: SalesOrder) => {
    if (isSavingOrder || order.status === "Cancelled") return
    const toastId = toast.loading("Loading current order details...")
    const currentOrders = await fetchOrders(listQuery.queryKey)
    const currentOrder = currentOrders && currentOrders.find((item) => item.id === order.id)
    if (!currentOrder) {
      toast.error("Unable to load current order details. Please try again.", { id: toastId })
      return
    }
    if (currentOrder.status === "Cancelled") {
      toast.error("Cancelled orders cannot be edited.", { id: toastId })
      return
    }
    toast.dismiss(toastId)
    setEditingOrder(currentOrder)
    setPharmacyInput(currentOrder.pharmacyName)
    const matchingClients = clientList.filter((client) =>
      client.pharmacyName.trim().toLowerCase() === currentOrder.pharmacyName.trim().toLowerCase())
    setContactNo(currentOrder.contactNo || (matchingClients.length === 1 ? matchingClients[0].phone || "" : ""))
    setPharmacySuggestions([])
    setAssignedMio(
      isMioSession && sessionUser?.name ? sessionUser.name : currentOrder.assignedMio
    )
    setTerritory(currentOrder.territory)
    setOrderTerritoryId(currentOrder.territoryId || "")
    setLineItems(currentOrder.itemsDetail.map((item) => ({ ...item })))
    setDiscountMethod("percent")
    setDiscountPercent(currentOrder.discountPercent)
    setDiscountAmount(currentOrder.discountAmount)
    setOrderComments(currentOrder.comments)
    setDeliveryMethod(currentOrder.deliveryMethod)
    setClientCreditNotice(null)
    setActiveSuggestionRow(null)
    setIsInspectOpen(false)
    setIsNewOrderOpen(true)
    void fetchSupportData()
  }

  const handleSaveOrder = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isSavingOrder) return
    if (!pharmacyInput.trim()) {
      toast.error("Please specify a pharmacy or chemist name.")
      return
    }
    if (!contactNo.trim()) {
      toast.error("Please enter a contact number.")
      return
    }
    if (!editingOrder && !orderDate.trim()) {
      toast.error("Please select an order date.")
      return
    }
    if (territoriesLoading || territoriesError || !territory.trim() || !selectedOrderTerritory) {
      const message = territoriesError || "Please select a division and territory station."
      toast.error(message)
      return
    }
    if (validLineItems.length === 0) {
      toast.error("Please specify at least one product description.")
      return
    }
    if (validLineItems.some((item) => !Number.isInteger(item.quantity) || item.quantity <= 0 || !Number.isFinite(item.unitCost) || item.unitCost <= 0)) {
      toast.error("Enter positive whole quantities and a unit rate greater than zero.")
      return
    }
    if (discountMethod === "amount" && discountAmount > calculatedSubtotal) {
      toast.error("Discount amount cannot exceed the order subtotal.")
      return
    }

    const toastId = toast.loading(editingOrder ? "Saving sales order..." : "Submitting sales order to warehouse...")
    setIsSavingOrder(true)
    try {
      const isHold = clientCreditNotice?.status === "Credit Hold"

      const payload = {
        orderNumber: `SO-2026-${String(totalCount + 1).padStart(4, "0")}`,
        orderDate,
        pharmacyName: pharmacyInput.trim(),
        contactNo: contactNo.trim(),
        territory: selectedOrderTerritory?.name || territory.trim(),
        territoryId: selectedOrderTerritory?.id,
        assignedMio,
        itemsSummary: itemsSummaryString,
        itemsDetail: validLineItems,
        totalBoxes: totalBoxesCalculated,
        orderValue: calculatedGrandTotal,
        discountPercent: discountMethod === "percent" ? discountPercent : effectiveDiscountPercent,
        discountAmount: calculatedDiscountAmount,
        comments: orderComments,
        deliveryMethod,
        status: isHold ? "Pending Credit Check" : "FEFO Allocated",
        invoiceNumber: nextSerialInvoiceNo,
      }

      const editPayload = {
        pharmacyName: payload.pharmacyName,
        contactNo: payload.contactNo,
        territory: payload.territory,
        territoryId: payload.territoryId,
        assignedMio,
        itemsDetail: validLineItems,
        ...(discountMethod === "percent"
          ? { discountPercent }
          : { discountAmount: calculatedDiscountAmount }),
        comments: orderComments,
        deliveryMethod,
      }
      const body = JSON.stringify(editingOrder ? editPayload : payload)
      if (!editingOrder && orderRetry.current?.payload !== body) {
        orderRetry.current = { payload: body, key: crypto.randomUUID() }
      }
      const res = await apiFetch(editingOrder ? `${API_URL}/orders/${editingOrder.id}` : `${API_URL}/orders`, {
        method: editingOrder ? "PATCH" : "POST",
        headers: !editingOrder && orderRetry.current ? { "Idempotency-Key": orderRetry.current.key } : {},
        body,
      })

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}))
        throw new Error(errJson.message || "Failed to save sales order")
      }

      orderRetry.current = null
      if (editingOrder) {
        const { data } = await res.json()
        const saved = mapSalesOrder(data, 0)
        setSelectedOrder(saved)
        setOrders((previous) => previous.map((order) => order.id === saved.id ? saved : order))
        setEditingOrder(null)
        setIsInspectOpen(true)
      }
      toast.success(editingOrder ? "Order updated. The invoice is ready to print." : "Sales order submitted successfully!", { id: toastId })
      setIsNewOrderOpen(false)
      resetOrderForm()
      if (editingOrder || listQuery.page === 1) {
        fetchOrders(listQuery.queryKey)
      } else {
        listQuery.setPage(1)
      }
      fetchOrderStats()
      void fetchSupportData()
    } catch (error: any) {
      toast.error(error.message || "Failed to save sales order.", { id: toastId })
    } finally {
      setIsSavingOrder(false)
    }
  }

  const handleUpdateStatus = async (
    id: string,
    newStatus: SalesOrder["status"]
  ) => {
    const toastId = toast.loading(`Updating order status to ${newStatus}...`)
    try {
      const res = await apiFetch(`${API_URL}/orders/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: newStatus }),
      })

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}))
        throw new Error(errJson.message || "Failed to update status")
      }

      toast.success(
        newStatus === "Cancelled"
          ? "Order cancelled. It remains in Sales Orders for audit; it is excluded from profit/loss and its delivery invoice is marked cancelled."
          : `Order status updated to ${newStatus}`,
        { id: toastId }
      )
      fetchOrders(listQuery.queryKey)
      fetchOrderStats()
    } catch (error: any) {
      console.error("Error updating order status:", error)
      toast.error(error.message || "Failed to update order status.", { id: toastId })
    }
  }

  const handleOpenInvoice = async (order: SalesOrder) => {
    const toastId = toast.loading("Loading current invoice details...")
    const currentOrders = await fetchOrders(listQuery.queryKey)
    const currentOrder = currentOrders && currentOrders.find((item) => item.id === order.id)
    if (currentOrder) {
      setSelectedOrder(currentOrder)
      setIsInspectOpen(true)
      toast.dismiss(toastId)
    } else {
      toast.error("Unable to load current invoice details. Please try again.", { id: toastId })
    }
  }

  const handleOpenDeleteModal = (order: SalesOrder) => {
    setOrderToDelete(order)
    setIsDeleteModalOpen(true)
  }

  const handleConfirmDeleteOrder = async () => {
    if (!orderToDelete) return
    const toastId = toast.loading(`Deleting sales order ${orderToDelete.orderNumber}...`)
    try {
      setIsDeletingOrder(true)
      const res = await apiFetch(`${API_URL}/orders/${orderToDelete.id}`, {
        method: "DELETE",
      })

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}))
        throw new Error(errData.message || "Failed to delete order")
      }

      toast.success(`Sales order ${orderToDelete.orderNumber} deleted successfully.`, { id: toastId })
      setIsDeleteModalOpen(false)
      setOrderToDelete(null)
      fetchOrders(listQuery.queryKey)
      fetchOrderStats()
    } catch (error: any) {
      console.error("Error deleting order:", error)
      toast.error(error.message || "Failed to delete order record.", { id: toastId })
    } finally {
      setIsDeletingOrder(false)
    }
  }

  const handleExportExcel = async () => {

    const XLSX = await import("xlsx")
    if (totalCount === 0 && orders.length === 0) {
      toast.error("No orders available to export.")
      return
    }

    const toastId = toast.loading("Preparing order roster export...")
    try {
      const params = new URLSearchParams(listQuery.params)
      params.set("page", "1")
      params.set("limit", "0")
      const res = await apiFetch(`${API_URL}/orders?${params.toString()}`, { cache: "no-store" })
      if (!res.ok) throw new Error("Failed to load the full order roster")
      const json = await res.json()
      const raw = Array.isArray(json) ? json : json?.data || []
      const exportRows: SalesOrder[] = raw.map((item: any, idx: number) => mapSalesOrder(item, idx))

      const exportData = exportRows.map((o) => ({
        "Order Number": o.orderNumber,
        "Order Date": o.orderDate,
        "Chemist / Pharmacy": o.pharmacyName,
        Territory: o.territory,
        "Assigned MIO": o.assignedMio,
        "Item Breakdown": o.itemsSummary,
        Boxes: o.totalBoxes,
        "Discount (%)": Number(o.discountPercent.toFixed(2)),
        "Discount Value (৳)": o.discountAmount,
        "Total Amount (৳)": o.orderValue,
        "Logistics Method": o.deliveryMethod,
        "Fulfillment Status": o.status,
        "Invoice Number": o.invoiceNumber,
      }))

      const worksheet = XLSX.utils.json_to_sheet(exportData)
      const workbook = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(workbook, worksheet, "Logistics Orders")
      XLSX.writeFile(
        workbook,
        `AK_Pharma_Logistics_Orders_${new Date().toISOString().slice(0, 10)}.xlsx`
      )
      toast.success(`Exported ${exportRows.length} order records to Excel.`, { id: toastId })
    } catch (err: any) {
      console.error("Export failed:", err)
      toast.error("Failed to export order roster.", { id: toastId })
    }
  }

  const totalRevenue = React.useMemo(
    () => orderStats?.grossValue ?? orders.reduce((acc, curr) => acc + (curr.status === "Cancelled" ? 0 : curr.orderValue), 0),
    [orderStats, orders]
  )

  const activeRepsCount = React.useMemo(() => {
    if (orderStats) return orderStats.activeReps
    const reps = new Set(
      orders.map((o) => o.assignedMio).filter((m) => m && m !== "Unassigned")
    )
    return reps.size
  }, [orderStats, orders])

  const pendingCreditCount = React.useMemo(
    () =>
      orderStats?.pendingCredit ??
      orders.filter((o) => o.status === "Pending Credit Check").length,
    [orderStats, orders]
  )

  // Dynamic OTIF Calculation (Delivered & Invoiced / Total non-cancelled orders)
  const otifMetrics = React.useMemo(() => {
    const nonCancelled = orderStats?.nonCancelled ?? orders.filter((o) => o.status !== "Cancelled").length
    if (nonCancelled === 0) {
      return { percentage: "100.0%", isTargetMet: true }
    }
    const delivered =
      orderStats?.delivered ??
      orders.filter((o) => o.status === "Delivered & Invoiced").length
    const rate = ((delivered / nonCancelled) * 100).toFixed(1)
    return {
      percentage: `${rate}%`,
      isTargetMet: parseFloat(rate) >= 95,
    }
  }, [orderStats, orders])

  const matchedClient = React.useMemo(
    () =>
      selectedOrder
        ? clientList.find((c) => c.pharmacyName.trim().toLowerCase() === selectedOrder.pharmacyName.trim().toLowerCase())
        : null,
    [clientList, selectedOrder]
  )

  const activeInvoiceRows = React.useMemo(() => {
    if (!selectedOrder) return []
    if (
      selectedOrder.itemsDetail &&
      Array.isArray(selectedOrder.itemsDetail) &&
      selectedOrder.itemsDetail.length > 0
    ) {
      const valid = selectedOrder.itemsDetail.filter(
        (i) => i.description && i.description.trim() !== ""
      )
      if (valid.length > 0) return valid
    }
    return parseSummaryToRows(
      selectedOrder.itemsSummary,
      selectedOrder.orderValue,
      selectedOrder.totalBoxes
    )
  }, [selectedOrder])

  const inspectSubtotal = React.useMemo(
    () => activeInvoiceRows.reduce((sum, item) => sum + item.total, 0),
    [activeInvoiceRows]
  )

  const inspectDiscountPercent = selectedOrder?.discountPercent || 0
  const inspectDiscountAmount =
    selectedOrder?.discountAmount ??
    Math.round((inspectSubtotal * inspectDiscountPercent) / 100)
  const inspectGrandTotal =
    selectedOrder?.orderValue ??
    Math.max(0, inspectSubtotal - inspectDiscountAmount)

  const renderInvoiceCopy = (copyLabel: string) => {
    if (!selectedOrder) return null
    return (
      <OrderInvoiceSheet
        order={selectedOrder}
        client={matchedClient}
        items={activeInvoiceRows}
        subtotal={inspectSubtotal}
        discountAmount={inspectDiscountAmount}
        grandTotal={inspectGrandTotal}
        copyLabel={copyLabel}
        logoSrc="/horizontal-logo-motto.svg"
      />
    )
  }

  return (
    <div className="mx-auto max-w-[1360px] space-y-6 pb-10">
      <style jsx global>{`
        @page {
          size: A4 portrait;
          margin: 8mm;
        }
        @media print {
          html:has(#sales-order-invoice-print-dialog),
          body:has(#sales-order-invoice-print-dialog) {
            height: auto !important;
            overflow: visible !important;
            background: #ffffff !important;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
          }

          body:has(#sales-order-invoice-print-dialog) > :not(#sales-order-invoice-print-dialog) {
            display: none !important;
          }

          #sales-order-invoice-print-dialog {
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

          #sales-order-invoice-print-dialog .print\\:hidden {
            display: none !important;
          }

          #sales-order-invoice-print-pages {
            display: block !important;
          }

          #sales-order-invoice-print-pages .sales-order-invoice-page {
            display: block !important;
            break-after: page;
            page-break-after: always;
            background: #ffffff !important;
          }

          #sales-order-invoice-print-pages .sales-order-invoice-page:last-child {
            break-after: auto;
            page-break-after: auto;
          }

          #sales-order-invoice-print-pages table {
            width: 100% !important;
            border-collapse: collapse !important;
          }

          #sales-order-invoice-print-pages tr {
            page-break-inside: avoid !important;
          }
        }
      `}</style>

      {/* 1. Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between print:hidden">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            Order Fulfillment & Logistics Dispatch
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Process pharmacy orders, allocate warehouse FEFO batches, and
            trigger serial invoices.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            size="sm"
            variant="outline"
            onClick={handleExportExcel}
            className="h-9 gap-1.5 rounded-lg border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 shadow-none hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5 text-emerald-600" />
            Export Order Roster
          </Button>

          <Button
            asChild
            size="sm"
            variant="outline"
            className="h-9 gap-1.5 rounded-lg border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 shadow-none hover:bg-slate-50"
          >
            <Link href="/finance/collections">
              <Wallet className="h-3.5 w-3.5 text-emerald-600" />
              Delivery Collections
            </Link>
          </Button>

          <Dialog open={isNewOrderOpen} onOpenChange={handleOrderDialogChange}>
            <PermissionGate feature="Sales Orders" action="create">
<DialogTrigger asChild>
                <Button
                  size="sm"
                  className="h-9 gap-1.5 rounded-lg bg-[#0090FF] px-3.5 text-xs font-semibold text-white shadow-none hover:bg-[#0080e5]"
                >
                  <Plus className="h-4 w-4" />
                  Create Sales Order
                </Button>
              </DialogTrigger>
</PermissionGate>
            <DialogContent className="max-h-[calc(100dvh-1rem)] gap-3 overflow-y-auto rounded-2xl bg-white p-4 sm:max-h-[92vh] sm:max-w-[800px] sm:gap-4 sm:p-6">
              <DialogHeader>
                <DialogTitle className="pr-8 text-base font-bold text-slate-900">
                  {editingOrder ? `Edit Order — ${editingOrder.orderNumber}` : "Book New Commercial Order & Invoice"}
                </DialogTitle>
                <DialogDescription className="pr-6 text-xs text-slate-500">
                  {editingOrder
                    ? "Update the order, then save to preview and print the revised invoice."
                    : "Select destination chemist, pick formulations from inventory, and generate sequential invoice."}
                </DialogDescription>
              </DialogHeader>

              {clientCreditNotice && (
                <div
                  className={`my-1 flex items-center justify-between rounded-xl border p-3 text-xs ${
                    clientCreditNotice.status === "Credit Hold"
                      ? "border-rose-200 bg-rose-50 text-rose-800"
                      : "border-blue-200 bg-blue-50 text-blue-800"
                  }`}
                >
                  <div className="flex items-center gap-2">
                    {clientCreditNotice.status === "Credit Hold" ? (
                      <ShieldAlert className="h-4 w-4 shrink-0 text-rose-600" />
                    ) : (
                      <Store className="h-4 w-4 shrink-0 text-[#0090FF]" />
                    )}
                    <div>
                      <span className="block font-bold">
                        Linked from Client Master:
                      </span>
                      <span className="text-[11px]">
                        Available Headroom: ৳
                        {Number(clientCreditNotice.avail).toLocaleString(
                          "en-IN"
                        )}
                      </span>
                    </div>
                  </div>
                  <Badge
                    variant="outline"
                    className={
                      clientCreditNotice.status === "Credit Hold"
                        ? "border-rose-300 bg-white font-bold text-rose-700"
                        : "border-blue-300 bg-white font-bold text-blue-700"
                    }
                  >
                    {clientCreditNotice.status}
                  </Badge>
                </div>
              )}

              <form onSubmit={handleSaveOrder} className="py-2">
                <fieldset disabled={isSavingOrder} className="min-w-0 space-y-4">
                {/* Row 1: Client Name, Contact No. & Sales Representative */}
                <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-3">
                  <div className="relative space-y-1.5">
                    <Label
                      htmlFor="pharmacy"
                      className="text-xs font-semibold text-slate-700"
                    >
                      Client Name *
                    </Label>
                    <Input
                      id="pharmacy"
                      placeholder="Type client name or code (e.g. Al-Madina)..."
                      value={pharmacyInput}
                      disabled={!!editingOrder && (editingOrder.paidAmount || 0) > 0}
                      onChange={(e) => handlePharmacyTyping(e.target.value)}
                      required
                      className="h-8 text-xs font-semibold"
                      autoComplete="off"
                    />
                    {pharmacySuggestions.length > 0 && (
                      <div className="absolute right-0 left-0 z-50 mt-1 max-h-48 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg">
                        {pharmacySuggestions.map((c) => (
                          <div
                            key={c.id}
                            onClick={() => handleSelectPharmacy(c)}
                            className="flex cursor-pointer items-center justify-between border-b border-slate-50 px-3 py-2 text-xs last:border-0 hover:bg-blue-50"
                          >
                            <div>
                              <strong className="block text-slate-900">
                                {c.pharmacyName}
                              </strong>
                              <span className="text-[10px] text-slate-400">
                                {c.territory} • Code: {c.clientCode}
                              </span>
                            </div>
                            <Badge variant="outline" className="text-[9px]">
                              {c.status}
                            </Badge>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="order-contact-no" className="text-xs font-semibold text-slate-700">
                      Contact No. *
                    </Label>
                    <Input
                      id="order-contact-no"
                      type="tel"
                      autoComplete="tel"
                      placeholder="Enter contact number"
                      value={contactNo}
                      onChange={(e) => setContactNo(e.target.value)}
                      required
                      className="h-8 text-xs"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label
                      htmlFor="mio"
                      className="text-xs font-semibold text-slate-700"
                    >
                      Sales Representative
                    </Label>
                    <Select
                      value={assignedMio}
                      onValueChange={setAssignedMio}
                      disabled={isMioSession}
                    >
                      <SelectTrigger id="mio" className="h-8 bg-white text-xs">
                        <SelectValue placeholder="Select Sales Rep" />
                      </SelectTrigger>
                      <SelectContent className="max-h-48 text-xs">
                        {assignedMio && !staffList.some((s) => s.fullName === assignedMio) && (
                          <SelectItem value={assignedMio}>{assignedMio} (you)</SelectItem>
                        )}
                        {staffList.map((staff) => (
                          <SelectItem key={staff.id} value={staff.fullName}>
                            {staff.fullName} (
                            {staff.designation ||
                              staff.department ||
                              "Field Force"}
                            )
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {isMioSession && (
                      <p className="text-[10px] text-slate-500">
                        Locked to your MIO account.
                      </p>
                    )}
                  </div>
                </div>

                {/* Row 2: Division, Territory Station & Logistics Fleet (3 fields) */}
                <DivisionTerritoryFields
                  groups={orderTerritoryGroups}
                  value={territory}
                  selectedTerritoryId={orderTerritoryId}
                  onValueChange={(terr) => {
                    setTerritory(terr.name)
                    setOrderTerritoryId(terr.id)
                  }}
                  loading={territoriesLoading}
                  error={territoriesError}
                  idPrefix="order"
                >
                  <div className="space-y-1">
                    <Label
                      htmlFor="delivery-method"
                      className="text-xs font-semibold text-slate-700"
                    >
                      Logistics Fleet
                    </Label>
                    <Select
                      value={deliveryMethod}
                      onValueChange={(val) =>
                        setDeliveryMethod(val as SalesOrder["deliveryMethod"])
                      }
                    >
                      <SelectTrigger id="delivery-method" className="h-8 bg-white text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="text-xs">
                        <SelectItem value="Sales Representative">
                          Sales Representative
                        </SelectItem>
                        <SelectItem value="Medical Information Officer">
                          Medical Information Officer
                        </SelectItem>
                        <SelectItem value="Third Party Courier">
                          Third Party Courier
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </DivisionTerritoryFields>

                {!editingOrder && (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <GlobalCalendar
                      id="commercial-order-date"
                      name="orderDate"
                      label="Order Date"
                      value={orderDate}
                      onValueChange={setOrderDate}
                      formatStr="dd MMM yyyy"
                      size="sm"
                      placeholder="Select order date"
                      required
                      clearable={false}
                      showPresets
                      className="font-mono"
                    />
                    <p className="self-center text-[11px] leading-5 text-slate-500">
                      Printed on the invoice and used for profit/loss reporting.
                    </p>
                  </div>
                )}

                <div className="space-y-2 pt-1">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <Label className="text-xs font-bold tracking-wide text-slate-900 uppercase">
                        Invoice Line Items & Products (Connected with Stock
                        Management)
                      </Label>
                      <p className="text-[10px] text-slate-400">
                        Pick formulations from inventory to allocate FEFO stock and populate unit costs.
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleAddLineItem}
                      className="h-9 w-full shrink-0 gap-1 border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 sm:h-7 sm:w-auto sm:text-[11px]"
                    >
                      <Plus className="h-3.5 w-3.5 text-[#0090FF]" />
                      Add Row
                    </Button>
                  </div>

                  {/* Mobile: one card per line item so the product picker and numbers never squash. */}
                  <div className="space-y-2 sm:hidden">
                    {lineItems.map((item, idx) => (
                      <div
                        key={idx}
                        className="rounded-lg border border-slate-200 bg-slate-50/60 p-2.5"
                      >
                        <div className="mb-2 flex items-center justify-between">
                          <span className="rounded bg-black px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                            ITEM {item.no}
                          </span>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => handleRemoveLineItem(idx)}
                            disabled={lineItems.length === 1}
                            aria-label={`Remove line ${item.no}`}
                            className="h-8 w-8 p-0 text-slate-400 hover:text-rose-600"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>

                        <StockProductPicker
                          lineNumber={item.no}
                          value={item.description}
                          open={activeSuggestionRow === idx}
                          products={productCatalog}
                          onValueChange={(value) =>
                            handleUpdateLineItem(idx, "description", value)
                          }
                          onOpenChange={(open) =>
                            setActiveSuggestionRow(open ? idx : null)
                          }
                          onSelect={(product) =>
                            handleSelectStockProduct(idx, product)
                          }
                          inputClassName="h-9 border-slate-200 bg-white pr-8 text-sm font-medium"
                        />

                        <div className="mt-2 grid grid-cols-2 gap-2">
                          <div className="space-y-1">
                            <Label
                              htmlFor={`order-line-${idx}-boxes`}
                              className="text-[10px] font-semibold tracking-wide text-slate-500 uppercase"
                            >
                              Boxes
                            </Label>
                            <Input
                              id={`order-line-${idx}-boxes`}
                              type="number"
                              min="1"
                              inputMode="numeric"
                              aria-label={`Boxes for line ${item.no}`}
                              value={item.quantity}
                              onChange={(e) =>
                                handleUpdateLineItem(idx, "quantity", e.target.value)
                              }
                              className="h-9 border-slate-200 bg-white text-center font-mono text-sm"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label
                              htmlFor={`order-line-${idx}-unit-price`}
                              className="text-[10px] font-semibold tracking-wide text-slate-500 uppercase"
                            >
                              Unit Price (৳)
                            </Label>
                            <Input
                              id={`order-line-${idx}-unit-price`}
                              type="number"
                              min="0"
                              step="0.01"
                              inputMode="decimal"
                              aria-label={`Unit price for line ${item.no}`}
                              value={item.unitCost}
                              onChange={(e) =>
                                handleUpdateLineItem(idx, "unitCost", e.target.value)
                              }
                              className="h-9 border-slate-200 bg-white text-right font-mono text-sm"
                            />
                          </div>
                        </div>

                        <div className="mt-2 flex items-center justify-between rounded-md border border-slate-200 bg-white px-2 py-1.5">
                          <span className="text-[10px] font-bold tracking-wide text-slate-500 uppercase">
                            Total
                          </span>
                          <span className="font-mono text-sm font-bold text-slate-900">
                            ৳{item.total.toLocaleString("en-IN")}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Tablet / desktop: keep the compact table. */}
                  <div className="hidden overflow-visible rounded-lg border border-black sm:block">
                    <table className="w-full border-collapse text-center text-xs">
                      <thead>
                        <tr className="bg-black text-[10px] font-bold tracking-wider text-white uppercase">
                          <th className="w-10 border-r border-neutral-700 py-2">
                            No.
                          </th>
                          <th className="border-r border-neutral-700 px-3 py-2 text-left">
                            Product / Medicine
                          </th>
                          <th className="w-20 border-r border-neutral-700 py-2">
                            Boxes
                          </th>
                          <th className="w-28 border-r border-neutral-700 py-2">
                            Unit Price (৳)
                          </th>
                          <th className="w-28 border-r border-neutral-700 py-2">
                            Total (৳)
                          </th>
                          <th className="w-10 py-2"></th>
                        </tr>
                      </thead>
                      <tbody>
                        {lineItems.map((item, idx) => (
                          <tr
                            key={idx}
                            className="relative border-b border-slate-200 last:border-0"
                          >
                            <td className="border-r border-slate-200 py-1.5 font-mono font-bold text-slate-600">
                              {item.no}
                            </td>
                            <td className="relative border-r border-slate-200 px-2 py-1.5 text-left">
                              <StockProductPicker
                                lineNumber={item.no}
                                value={item.description}
                                open={activeSuggestionRow === idx}
                                products={productCatalog}
                                onValueChange={(value) =>
                                  handleUpdateLineItem(idx, "description", value)
                                }
                                onOpenChange={(open) =>
                                  setActiveSuggestionRow(open ? idx : null)
                                }
                                onSelect={(product) =>
                                  handleSelectStockProduct(idx, product)
                                }
                                inputClassName="h-7 border-slate-200 pr-7 text-xs font-medium"
                              />
                            </td>
                            <td className="border-r border-slate-200 px-2 py-1.5">
                              <Input
                                type="number"
                                min="1"
                                value={item.quantity}
                                onChange={(e) =>
                                  handleUpdateLineItem(
                                    idx,
                                    "quantity",
                                    e.target.value
                                  )
                                }
                                className="h-7 border-slate-200 text-center font-mono text-xs"
                              />
                            </td>
                            <td className="border-r border-slate-200 px-2 py-1.5">
                              <Input
                                type="number"
                                min="0"
                                step="0.01"
                                value={item.unitCost}
                                onChange={(e) =>
                                  handleUpdateLineItem(
                                    idx,
                                    "unitCost",
                                    e.target.value
                                  )
                                }
                                className="h-7 border-slate-200 text-right font-mono text-xs"
                              />
                            </td>
                            <td className="border-r border-slate-200 px-2 py-1.5 text-right font-mono font-bold text-slate-900">
                              ৳{item.total.toLocaleString("en-IN")}
                            </td>
                            <td className="px-1 py-1.5">
                              <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => handleRemoveLineItem(idx)}
                                  disabled={lineItems.length === 1}
                                  className="h-6 w-6 p-0 text-slate-400 hover:text-rose-600"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="grid grid-cols-1 items-start gap-4 pt-2 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label className="text-xs font-medium text-slate-700">
                      Comments / Logistics Notes
                    </Label>
                    <Input
                      placeholder="Special delivery instructions or comments..."
                      value={orderComments}
                      onChange={(e) => setOrderComments(e.target.value)}
                      className="h-8 text-xs"
                    />
                  </div>

                  <div className="overflow-hidden rounded-lg border border-black text-xs">
                    <div className="flex border-b border-black">
                      <div className="flex w-24 shrink-0 items-center bg-black px-2 py-2 text-[10px] leading-tight font-bold text-white uppercase sm:w-28 sm:py-1.5">
                        SUBTOTAL
                      </div>
                      <div className="flex min-w-0 flex-1 items-center justify-end p-2 text-right font-mono font-bold whitespace-nowrap sm:p-1.5">
                        ৳{calculatedSubtotal.toLocaleString("en-IN")}
                      </div>
                    </div>

                    {/* Discount: choose percentage or fixed amount */}
                    <div className="flex border-b border-black">
                      <div className="flex w-24 shrink-0 items-center bg-black px-2 py-2 text-[10px] leading-tight font-bold text-white uppercase sm:w-28 sm:py-1.5">
                        DISCOUNT
                      </div>
                      <div className="min-w-0 flex-1 space-y-2 px-2 py-2 sm:space-y-1.5 sm:py-1.5">
                        <label className="flex cursor-pointer flex-wrap items-center justify-between gap-x-2 gap-y-1">
                          <span className="flex items-center gap-1.5 text-[11px] font-semibold whitespace-nowrap text-slate-700">
                            <input
                              type="radio"
                              name="discount-method"
                              value="percent"
                              checked={discountMethod === "percent"}
                              onChange={() => handleDiscountMethodChange("percent")}
                              className="h-3 w-3 shrink-0 accent-[#0090FF]"
                            />
                            Percentage
                          </span>
                          <span className="ml-auto flex shrink-0 items-center gap-1">
                            <Input
                              type="number"
                              min="0"
                              max="100"
                              step="any"
                              aria-label="Discount percentage"
                              value={discountPercentDisplay}
                              disabled={discountMethod !== "percent"}
                              onChange={(e) =>
                                setDiscountPercent(
                                  Math.min(
                                    100,
                                    Math.max(0, Number(e.target.value) || 0)
                                  )
                                )
                              }
                              className="h-8 w-14 border-slate-200 bg-white px-1.5 py-0 text-right font-mono text-xs sm:h-6 sm:w-16"
                            />
                            <span className="w-3 shrink-0 font-bold text-slate-700">%</span>
                          </span>
                        </label>
                        <label className="flex cursor-pointer flex-wrap items-center justify-between gap-x-2 gap-y-1">
                          <span className="flex items-center gap-1.5 text-[11px] font-semibold whitespace-nowrap text-slate-700">
                            <input
                              type="radio"
                              name="discount-method"
                              value="amount"
                              checked={discountMethod === "amount"}
                              onChange={() => handleDiscountMethodChange("amount")}
                              className="h-3 w-3 shrink-0 accent-[#0090FF]"
                            />
                            Fixed amount
                          </span>
                          <span className="ml-auto flex shrink-0 items-center gap-1">
                            <Input
                              type="number"
                              min="0"
                              step="1"
                              aria-label="Discount amount"
                              aria-invalid={discountMethod === "amount" && discountAmount > calculatedSubtotal}
                              value={discountMethod === "amount" ? discountAmount : calculatedDiscountAmount}
                              disabled={discountMethod !== "amount"}
                              onChange={(e) =>
                                setDiscountAmount(
                                  Math.max(0, Math.round(Number(e.target.value) || 0))
                                )
                              }
                              className="h-8 w-16 border-slate-200 bg-white px-1.5 py-0 text-right font-mono text-xs sm:h-6 sm:w-20"
                            />
                            <span className="w-3 shrink-0 font-bold text-slate-700">৳</span>
                          </span>
                        </label>
                        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t border-slate-200 pt-1 text-[10px] text-slate-500">
                          <span className="whitespace-nowrap">Applied discount</span>
                          <span className="font-mono font-semibold whitespace-nowrap text-slate-600">
                            -৳{calculatedDiscountAmount.toLocaleString("en-IN")}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex bg-slate-50">
                      <div className="flex w-24 shrink-0 items-center bg-black px-2 py-2 text-[10px] leading-tight font-bold text-white uppercase sm:w-28 sm:py-1.5">
                        GRAND TOTAL
                      </div>
                      <div className="flex min-w-0 flex-1 items-center justify-end p-2 text-right font-mono text-sm font-extrabold whitespace-nowrap text-[#0090FF] sm:p-1.5">
                        ৳{calculatedGrandTotal.toLocaleString("en-IN")}
                      </div>
                    </div>
                  </div>
                </div>

                <DialogFooter className="pt-3 sm:-mx-6 sm:-mb-6">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => handleOrderDialogChange(false)}
                    className="h-9 text-xs sm:h-8"
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    className="h-9 bg-[#0090FF] text-xs text-white hover:bg-[#0080e5] sm:h-8"
                  >
                    {isSavingOrder ? "Saving..." : editingOrder ? "Save Order & Preview Invoice" : "Submit Order & Deduct Stock"}
                  </Button>
                </DialogFooter>
                </fieldset>
              </form>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      {/* 2. Top Summary KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4 print:hidden">
<PermissionGate feature="Sales Orders" action="overview:pipeline">
<Card className="rounded-xl border border-slate-200/90 bg-white p-5 shadow-none">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">
              Pipeline Order Volume
            </span>
            <div className="rounded-lg bg-slate-100 p-1.5 text-slate-700">
              <Boxes className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-3 font-mono text-[28px] leading-none font-bold tracking-tight text-slate-900">
            {orderStats?.totalOrders ?? orders.length} Orders
          </div>
          <p className="mt-3 text-[11px] text-slate-400">
            ৳{totalRevenue.toLocaleString("en-IN")} Gross Billed Value
          </p>
        </Card>
</PermissionGate>

        <PermissionGate feature="Sales Orders" action="overview:salesReps">
        <Card className="rounded-xl border border-slate-200/90 bg-white p-5 shadow-none">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">
              Sales Representative
            </span>
            <div className="rounded-lg bg-blue-50 p-1.5 text-[#0090FF]">
              <UserCheck className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-3 font-mono text-[28px] leading-none font-bold tracking-tight text-slate-900">
            {activeRepsCount} Active
          </div>
          <p className="mt-3 text-[11px] text-slate-400">
            Assigned across territorial field routes
          </p>
        </Card>
        </PermissionGate>

<PermissionGate feature="Sales Orders" action="overview:creditHold">
<Card className="rounded-xl border border-slate-200/90 bg-white p-5 shadow-none">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">
              Credit Hold Approvals
            </span>
            <div className="rounded-lg bg-amber-50 p-1.5 text-amber-600">
              <AlertTriangle className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-3 font-mono text-[28px] leading-none font-bold tracking-tight text-slate-900">
            {pendingCreditCount} Orders
          </div>
          <p className="mt-3 text-[11px] font-medium text-amber-600">
            Awaiting credit clearance from Finance
          </p>
        </Card>
</PermissionGate>

        {/* Dynamic Fulfillment Efficiency (OTIF) */}
        <PermissionGate feature="Sales Orders" action="overview:otif">
<Card className="rounded-xl border border-slate-200/90 bg-white p-5 shadow-none">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">
              Fulfillment Efficiency (OTIF)
            </span>
            <Badge
              variant="outline"
              className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                otifMetrics.isTargetMet
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                  : "border-amber-200 bg-amber-50 text-amber-700"
              }`}
            >
              Target: 95%
            </Badge>
          </div>
          <div className="mt-3 font-mono text-[28px] leading-none font-bold tracking-tight text-slate-900">
            {otifMetrics.percentage}
          </div>
          <p className="mt-3 text-[11px] text-slate-400">
            On-Time & In-Full delivery index
          </p>
        </Card>
</PermissionGate>
      </div>

      {/* 3. Search & Filter Bar */}
      <ServerListToolbar
        search={listQuery.search}
        onSearchChange={listQuery.setSearch}
        searchPlaceholder="Search order #, pharmacy, invoice #, or MIO..."
        loading={loading}
        sort={{
          value: `${listQuery.sortBy}:${listQuery.sortOrder}`,
          onValueChange: (value) => {
            const [field, order] = value.split(":")
            listQuery.setSort(field, order === "asc" ? "asc" : "desc")
          },
          widthClassName: "w-[170px]",
          options: [
            { value: "createdAt:desc", label: "Newest first" },
            { value: "createdAt:asc", label: "Oldest first" },
            { value: "orderValue:desc", label: "Value: High to Low" },
            { value: "orderValue:asc", label: "Value: Low to High" },
            { value: "pharmacyName:asc", label: "Pharmacy A–Z" },
          ],
        }}
        filters={[
          {
            id: "status",
            value: listQuery.filters.status || "all",
            onValueChange: (value) => listQuery.setFilter("status", value),
            placeholder: "All Order Stages",
            widthClassName: "w-[190px]",
            icon: <Filter className="mr-1.5 h-3.5 w-3.5 text-slate-400" />,
            options: [
              { value: "all", label: "All Stages" },
              { value: "Pending Credit Check", label: "Pending Credit Check" },
              { value: "FEFO Allocated", label: "FEFO Allocated" },
              { value: "Out for Delivery", label: "Out for Delivery" },
              { value: "Delivered & Invoiced", label: "Delivered & Invoiced" },
              { value: "Cancelled", label: "Cancelled" },
            ],
          },
          {
            id: "territory",
            value: listQuery.filters.territory || "all",
            onValueChange: (value) => listQuery.setFilter("territory", value),
            placeholder: "All Territories",
            widthClassName: "w-[190px]",
            options: [
              { value: "all", label: "All Territories" },
              ...masterTerritories.map((t) => ({ value: t.name, label: t.name })),
            ],
          },
        ]}
      />

      {/* 4. Main Order Ledger Table */}
      <Card className="rounded-xl border border-slate-200/90 bg-white p-6 shadow-none print:hidden">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h3 className="text-xs font-bold tracking-wide text-slate-900 uppercase">
              COMMERCIAL SALES ORDER REGISTER
            </h3>
            <p className="mt-0.5 text-xs text-slate-400">
              Live batch picking and sequential commercial sales invoice
              generation
            </p>
          </div>
          <span className="text-xs font-medium text-slate-400">
            Showing {orders.length} of {totalCount} Orders
          </span>
        </div>

        <Table>
          <TableHeader>
            <TableRow className="border-b border-slate-100 text-xs text-slate-600 hover:bg-transparent">
              <TableHead className="pl-0 text-xs font-medium text-slate-600">
                Order Ref & Date
              </TableHead>
              <TableHead className="text-xs font-medium text-slate-600">
                Destination Chemist
              </TableHead>
              <TableHead className="text-xs font-medium text-slate-600">
                Items / Formulations
              </TableHead>
              <TableHead className="text-xs font-medium text-slate-600">
                Delivery Fleet
              </TableHead>
              <TableHead className="text-center text-xs font-medium text-slate-600">
                Boxes
              </TableHead>
              <TableHead className="text-right text-xs font-medium text-slate-600">
                Order Value
              </TableHead>
              <TableHead className="text-xs font-medium text-slate-600">
                Invoice No.
              </TableHead>
              <TableHead className="text-xs font-medium text-slate-600">
                Fulfillment Status
              </TableHead>
              <TableHead className="pr-0 text-right text-xs font-medium text-slate-600">
                Actions
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <SkeletonTableRows
                rows={6}
                columns={9}
                label="Loading order register from database..."
              />
            ) : orders.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={9}
                  className="py-8 text-center text-xs text-slate-400"
                >
                  No sales orders found. Click "Create Sales Order" to book a
                  dispatch.
                </TableCell>
              </TableRow>
            ) : (
              orders.map((ord) => (
                <TableRow
                  key={ord.id}
                  className="border-b border-slate-50 hover:bg-slate-50/50"
                >
                  <TableCell className="py-3 pl-0">
                    <div className="leading-tight">
                      <span className="block font-mono text-xs font-bold text-[#0090FF]">
                        {ord.orderNumber}
                      </span>
                      <span className="mt-0.5 text-[10px] text-slate-400">
                        {ord.orderDate}
                      </span>
                    </div>
                  </TableCell>

                  <TableCell className="py-3 text-xs text-slate-800">
                    <div>
                      <span className="block font-semibold text-slate-900">
                        {ord.pharmacyName}
                      </span>
                      <span className="text-[10px] text-slate-400">
                        {ord.territory} • MIO: {ord.assignedMio}
                      </span>
                    </div>
                  </TableCell>

                  <TableCell className="max-w-[210px] truncate py-3 text-xs text-slate-600">
                    {ord.itemsSummary}
                  </TableCell>

                  <TableCell className="py-3 text-xs text-slate-700">
                    <div className="flex items-center gap-1.5">
                      <span className="max-w-[140px] truncate font-medium">
                        {ord.deliveryMethod}
                      </span>
                    </div>
                  </TableCell>

                  <TableCell className="py-3 text-center font-mono text-xs font-medium text-slate-700">
                    {ord.totalBoxes}
                  </TableCell>

                  <TableCell className="py-3 text-right font-mono text-xs font-bold text-slate-900">
                    <div>
                      <span>৳{ord.orderValue.toLocaleString("en-IN")}</span>
                      {ord.paymentStatus && ord.paymentStatus !== "UNPAID" && (
                        <span className="block text-[10px] font-normal text-slate-400">
                          {ord.paymentStatus.replace("_", " ")} · ৳{(ord.paidAmount || 0).toLocaleString("en-IN")}
                        </span>
                      )}
                      {ord.discountPercent > 0 && (
                        <span className="block text-[10px] font-normal text-emerald-600">
                          {Number(ord.discountPercent.toFixed(2))}% OFF
                        </span>
                      )}
                    </div>
                  </TableCell>

                  <TableCell className="py-3 text-xs">
                    <button
                      type="button"
                      onClick={() => void handleOpenInvoice(ord)}
                      className="block font-mono text-xs font-bold text-emerald-700 hover:text-emerald-900 hover:underline cursor-pointer text-left"
                      title="Click to view / print invoice"
                    >
                      {ord.invoiceNumber || "View invoice"}
                    </button>
                  </TableCell>

                  <TableCell className="py-3 text-xs">
                    <Badge
                      variant="outline"
                      className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                        ord.status === "Cancelled"
                          ? "border-slate-300 bg-slate-100 text-slate-600"
                          : ord.status === "Delivered & Invoiced"
                            ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                            : ord.status === "Out for Delivery"
                              ? "border-blue-200 bg-blue-50 text-blue-700"
                              : ord.status === "FEFO Allocated"
                                ? "border-purple-200 bg-purple-50 text-purple-700"
                                : "border-amber-200 bg-amber-50 text-amber-700"
                      }`}
                    >
                      {ord.status}
                    </Badge>
                  </TableCell>

                  <TableCell className="py-3 pr-0 text-right text-xs">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          className="h-7 w-7 p-0 text-slate-500 hover:text-slate-900"
                        >
                          <MoreHorizontal className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent
                        align="end"
                        className="w-52 bg-white"
                      >
                        <DropdownMenuLabel className="text-[10px] tracking-wider text-slate-400 uppercase">
                          Workflow Transitions
                        </DropdownMenuLabel>
                        <DropdownMenuItem
                          onClick={() => void handleOpenInvoice(ord)}
                          className="cursor-pointer text-xs font-semibold text-slate-700"
                        >
                          <FileText className="mr-2 h-3.5 w-3.5 text-slate-500" />
                          View / Print Invoice
                        </DropdownMenuItem>
                        <PermissionGate feature="Sales Orders" action="edit">
                          <DropdownMenuItem
                            onClick={() => void handleEditOrder(ord)}
                            disabled={loading || isSavingOrder || ord.status === "Cancelled"}
                            className="cursor-pointer text-xs font-semibold text-amber-700"
                          >
                            <Pencil className="mr-2 h-3.5 w-3.5 text-amber-600" />
                            Edit Order
                          </DropdownMenuItem>
                        </PermissionGate>
                        <DropdownMenuSeparator />

                        <PermissionGate feature="Delivery Cash Collections" action="view">
                          <DropdownMenuItem
                            onClick={() =>
                              router.push(
                                `/finance/collections?invoiceNo=${encodeURIComponent(ord.invoiceNumber || ord.orderNumber)}`
                              )
                            }
                            className="cursor-pointer text-xs font-semibold text-emerald-700"
                          >
                            <Wallet className="mr-2 h-3.5 w-3.5 text-emerald-600" />
                            View Cash Collection
                          </DropdownMenuItem>
                        </PermissionGate>

                        {ord.status === "Pending Credit Check" && (
                          <PermissionGate feature="Sales Orders" action="special">
<DropdownMenuItem
                              onClick={() =>
                                handleUpdateStatus(ord.id, "FEFO Allocated")
                              }
                              className="cursor-pointer text-xs text-emerald-600"
                            >
                              <CheckCircle2 className="mr-2 h-3.5 w-3.5" />
                              Approve Credit & Allocate Batches
                            </DropdownMenuItem>
</PermissionGate>
                        )}

                        <PermissionGate feature="Sales Orders" action="edit">
                          {ord.status === "FEFO Allocated" && (
                            <DropdownMenuItem
                              onClick={() =>
                                handleUpdateStatus(ord.id, "Out for Delivery")
                              }
                              className="cursor-pointer text-xs text-[#0090FF]"
                            >
                              <CheckCircle2 className="mr-2 h-3.5 w-3.5" />
                              Dispatch on Route
                            </DropdownMenuItem>
                          )}

                          {ord.status === "Out for Delivery" && (
                            <DropdownMenuItem
                              onClick={() =>
                                handleUpdateStatus(ord.id, "Delivered & Invoiced")
                              }
                              className="cursor-pointer text-xs font-semibold text-emerald-600"
                            >
                              <PackageCheck className="mr-2 h-3.5 w-3.5" />
                              Mark Delivered & Invoiced
                            </DropdownMenuItem>
                          )}

                          {ord.status !== "Cancelled" && (
                            <DropdownMenuItem
                              onClick={() =>
                                setCancelTarget(ord)
                              }
                              className="cursor-pointer text-xs text-amber-600"
                            >
                              <AlertTriangle className="mr-2 h-3.5 w-3.5" />
                              Cancel Order
                            </DropdownMenuItem>
                          )}
                        </PermissionGate>

                        <DropdownMenuSeparator />
                        <PermissionGate feature="Sales Orders" action="delete">
<DropdownMenuItem
                            onClick={() => handleOpenDeleteModal(ord)}
                            className="cursor-pointer text-xs text-rose-600 focus:bg-rose-50 focus:text-rose-600"
                          >
                            <Trash2 className="mr-2 h-3.5 w-3.5 text-rose-600" />
                            Delete Order Record
                          </DropdownMenuItem>
</PermissionGate>
                      </DropdownMenuContent>
                    </DropdownMenu>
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
          loading={loading}
          onPageChange={listQuery.setPage}
          onLimitChange={listQuery.setLimit}
        />
      </Card>

      {/* 5. Invoice Preview & Actions Dialog */}
      <Dialog open={isInspectOpen} onOpenChange={setIsInspectOpen}>
        <DialogContent
          id="sales-order-invoice-print-dialog"
          aria-describedby={undefined}
          showCloseButton={false}
          className="flex max-h-[96vh] w-[calc(100vw-2rem)] max-w-[1400px] flex-col overflow-hidden rounded-xl bg-white p-0"
        >
          {selectedOrder && (
            <>
              <div className="flex flex-col gap-3 border-b border-slate-100 bg-slate-50 p-4 print:hidden sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                <div>
                  <DialogTitle className="text-xs font-bold text-slate-700">
                    Invoice Preview — {selectedOrder.invoiceNumber}
                  </DialogTitle>
                  <DialogDescription className="mt-0.5 text-[11px] text-slate-500">
                    Two print copies: INVOICE and OFFICE COPY.
                  </DialogDescription>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    disabled={isSavingOrder}
                    onClick={() => printInvoice(selectedOrder.invoiceNumber || selectedOrder.orderNumber)}
                    className="h-8 cursor-pointer gap-1.5 bg-[#0090FF] text-xs font-semibold text-white shadow-none hover:bg-[#0080e5]"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    Print / Save as PDF
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setIsInspectOpen(false)}
                    className="h-8 text-xs"
                  >
                    Close
                  </Button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto bg-slate-100 p-3 print:hidden sm:p-5">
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
              </div>

              {selectedOrder.status !== "Delivered & Invoiced" &&
                selectedOrder.status !== "Cancelled" && (
                  <PermissionGate feature="Sales Orders" action="edit">
                    <div className="flex justify-end border-t border-slate-200 bg-slate-50 p-3 print:hidden">
                      <Button
                        size="sm"
                        onClick={() => {
                          handleUpdateStatus(
                            selectedOrder.id,
                            "Delivered & Invoiced"
                          )
                          setIsInspectOpen(false)
                        }}
                        className="h-8 bg-emerald-600 text-xs font-semibold text-white hover:bg-emerald-700"
                      >
                        Confirm Delivery & Complete Invoice
                      </Button>
                    </div>
                  </PermissionGate>
                )}

              <div id="sales-order-invoice-print-pages" className="hidden">
                <div className="sales-order-invoice-page">
                  {renderInvoiceCopy("INVOICE")}
                </div>
                <div className="sales-order-invoice-page">
                  {renderInvoiceCopy("OFFICE COPY")}
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Global Delete Confirmation Modal */}
      <DeleteConfirmationModal
        open={!!cancelTarget}
        onOpenChange={(open) => { if (!open && !isCancelling) setCancelTarget(null) }}
        title="Cancel order and reverse invoice?"
        itemName={cancelTarget?.invoiceNumber || cancelTarget?.orderNumber}
        description="This returns the issued lots and reverses the invoice. If deposited, the original account is debited for this invoice only. No external transfer is sent."
        confirmText="Cancel and reverse"
        cancelText="Keep order"
        isDeleting={isCancelling}
        onConfirm={async () => {
          if (!cancelTarget || isCancelling) return
          setIsCancelling(true)
          try { await handleUpdateStatus(cancelTarget.id, "Cancelled") }
          finally { setIsCancelling(false); setCancelTarget(null) }
        }}
      />
      <DeleteConfirmationModal
        open={isDeleteModalOpen}
        onOpenChange={setIsDeleteModalOpen}
        onConfirm={handleConfirmDeleteOrder}
        title="Delete Sales Order"
        description="Are you sure you want to delete this commercial sales order? This database operation will remove the order record."
        itemName={orderToDelete ? `Order ${orderToDelete.orderNumber} - ${orderToDelete.pharmacyName} (৳${orderToDelete.orderValue.toLocaleString("en-IN")})` : undefined}
        confirmText="Delete Sales Order"
        cancelText="Cancel"
        isDeleting={isDeletingOrder}
      />
    </div>
  )
}

export default function LogisticsOrdersPage() {
  return (
    <React.Suspense
      fallback={
        <SkeletonStatus
          label="Loading Logistics Dispatch..."
          className="mx-auto max-w-[1360px] pb-10"
          contentClassName="space-y-6"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-2">
              <Skeleton className="h-6 w-56 max-w-full" />
              <Skeleton className="h-3 w-80 max-w-full" />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Skeleton className="h-9 w-32 rounded-lg" />
              <Skeleton className="h-9 w-36 rounded-lg" />
            </div>
          </div>
          <SkeletonKpiGrid count={4} />
          <SkeletonTableCard columns={9} rows={6} toolbar pagination />
        </SkeletonStatus>
      }
    >
      <LogisticsOrdersContent />
    </React.Suspense>
  )
}
