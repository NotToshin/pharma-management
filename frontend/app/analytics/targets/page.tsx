"use client"

import PermissionGate from "@/components/permission-gate"
import { isMioUser } from "@/lib/auth"
import { usePermission } from "@/hooks/usePermission"

import * as React from "react"
import dynamic from "next/dynamic"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Progress } from "@/components/ui/progress"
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
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  SkeletonChart,
  SkeletonStatus,
  SkeletonTableRows,
} from "@/components/ui/skeleton"
import {
  ServerListPagination,
  ServerListToolbar,
  useServerListQuery,
} from "@/components/server-list-controls"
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
  Target,
  Trophy,
  AlertCircle,
  CalendarDays,
  ArrowUpRight,
  Plus,
  RefreshCw,
  MoreHorizontal,
  Pencil,
  Trash2,
  MapPin,
  UserCheck,
  CheckCircle2,
  Loader2,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
} from "lucide-react"
import { getEndpoint, apiFetch } from "@/lib/api"
import { toast } from "sonner"
import { DeleteConfirmationModal } from "@/components/ui/delete-confirmation-modal"
import { TerritorySearchSelect } from "@/components/territory-search-select"

export interface MasterTerritoryItem {
  id: string
  name: string
  division?: string | null
  status?: string
}

export interface TargetQuotaItem {
  id: string
  territoryId?: string | null
  territoryRef?: {
    id: string
    name: string
    division?: string | null
    status?: string
  } | null
  territory: string
  mio: string
  empId?: string | null
  phone?: string | null
  division?: string | null
  zone?: string | null
  fiscalYear?: string
  targetRaw: number
  achievedRaw: number
  baselineAchievedRaw?: number
  target: string
  achieved: string
  rate: number
  notes?: string | null
  matchingOrdersCount?: number
  createdAt?: string
  updatedAt?: string
}

export interface MioTargetItem {
  id: string
  mioKey?: string
  territoryId?: string | null
  territoryRef?: {
    id: string
    name: string
    division?: string | null
    status?: string
  } | null
  territory: string
  territories?: { id?: string | null; name: string; division?: string | null }[]
  quotas: TargetQuotaItem[]
  quotaCount?: number
  mio: string
  empId?: string | null
  phone?: string | null
  division?: string | null
  divisions?: string[]
  zone?: string | null
  targetRaw: number
  achievedRaw: number
  baselineAchievedRaw?: number
  target: string
  achieved: string
  rate: number
  status: "Surpassed" | "On Track" | "Behind"
  fiscalYear?: string
  notes?: string | null
  matchingOrdersCount?: number
  createdAt?: string
  updatedAt?: string
}

export interface TargetSummary {
  totalTarget: number
  totalAchieved: number
  totalBaseline: number
  overallRate: number
  topPerformingHub: string
  topPerforming: { mio: string; territory: string; rate: number } | null
  underperformingCount: number
  onTrackCount: number
  activeZonesCount: number
  totalCount: number
  filteredCount: number
  totalMatchingOrders: number
}

export interface TargetChartPoint {
  name: string
  fullName: string
  territory: string
  fiscalYear?: string
  Target: number
  Achieved: number
  rate: number
  ordersCount: number
}

export interface MioOption {
  id?: string
  name: string
  empId?: string
  territory?: string
  phone?: string
}

export interface TargetOptions {
  territories: string[]
  territoryList?: MasterTerritoryItem[]
  territoryIdMap?: Record<string, string>
  mios: MioOption[]
  territoryMioMap: Record<string, string>
  currentFiscalYear?: string
  fiscalYears?: string[]
}

type SortField = "territory" | "mio" | "targetRaw" | "achievedRaw" | "rate"

const currentFiscalYearLabel = () => `Fiscal Year ${new Date().getFullYear()}`

const TargetsBarChart = dynamic(() => import("@/components/charts/targets-bar-chart"), {
  ssr: false,
  loading: () => <div className="h-full w-full animate-pulse rounded-xl bg-slate-100" />,
})

export default function TargetVsAchievementPage() {
  const { user: sessionUser } = usePermission()
  const isMioSession = isMioUser(sessionUser)
  const [targets, setTargets] = React.useState<MioTargetItem[]>([])
  const [chartData, setChartData] = React.useState<TargetChartPoint[]>([])
  const [summary, setSummary] = React.useState<TargetSummary>({
    totalTarget: 0,
    totalAchieved: 0,
    totalBaseline: 0,
    overallRate: 0,
    topPerformingHub: "N/A",
    topPerforming: null,
    underperformingCount: 0,
    onTrackCount: 0,
    activeZonesCount: 0,
    totalCount: 0,
    filteredCount: 0,
    totalMatchingOrders: 0,
  })
  const [options, setOptions] = React.useState<TargetOptions>({
    territories: [],
    territoryList: [],
    territoryIdMap: {},
    mios: [],
    territoryMioMap: {},
    currentFiscalYear: "",
    fiscalYears: [],
  })

  const [isLoading, setIsLoading] = React.useState(true)
  const [isRefreshing, setIsRefreshing] = React.useState(false)
  const fetchRequest = React.useRef(0)
  const fetchInFlight = React.useRef(false)
  const defaultFiscalYear = React.useMemo(() => currentFiscalYearLabel(), [])

  // Server-driven list query: search, sort, filters, and pagination live on the backend
  const listQuery = useServerListQuery({
    initialLimit: 10,
    initialSortBy: "territory",
    initialSortOrder: "asc",
    initialFilters: {
      fiscalYear: defaultFiscalYear,
      division: "all",
      territory: "all",
      status: "all",
    },
  })
  const [totalPages, setTotalPages] = React.useState(1)
  const [totalCount, setTotalCount] = React.useState(0)
  const selectedFiscalYear = listQuery.filters.fiscalYear || defaultFiscalYear

  // Create Modal State
  const [isAddOpen, setIsAddOpen] = React.useState(false)
  const [isSubmitting, setIsSubmitting] = React.useState(false)
  const [newTerritory, setNewTerritory] = React.useState("")
  const [newTerritoryId, setNewTerritoryId] = React.useState("")
  const [customTerritory, setCustomTerritory] = React.useState("")
  const [isCustomTerritory, setIsCustomTerritory] = React.useState(false)

  const [newMio, setNewMio] = React.useState("")
  const [customMio, setCustomMio] = React.useState("")
  const [isCustomMio, setIsCustomMio] = React.useState(false)

  const [newTarget, setNewTarget] = React.useState("")
  const [newAchieved, setNewAchieved] = React.useState("")
  const [newNotes, setNewNotes] = React.useState("")

  // An MIO can only allocate a quota to their own name; the API enforces the
  // same rule and filters the returned rows.
  React.useEffect(() => {
    if (isAddOpen && isMioSession && sessionUser?.name) {
      setNewMio(sessionUser.name)
      setIsCustomMio(false)
      setCustomMio("")
    }
  }, [isAddOpen, isMioSession, sessionUser?.name])

  // Edit Modal State
  const [isEditOpen, setIsEditOpen] = React.useState(false)
  const [editingTarget, setEditingTarget] = React.useState<TargetQuotaItem | null>(null)
  const [editTerritory, setEditTerritory] = React.useState("")
  const [editTerritoryId, setEditTerritoryId] = React.useState("")
  const [isEditCustomTerritory, setIsEditCustomTerritory] = React.useState(false)
  const [editCustomTerritory, setEditCustomTerritory] = React.useState("")
  const [editMio, setEditMio] = React.useState("")
  const [editTargetAmount, setEditTargetAmount] = React.useState("")
  const [editAchievedAmount, setEditAchievedAmount] = React.useState("")
  const [editNotes, setEditNotes] = React.useState("")
  const [isUpdating, setIsUpdating] = React.useState(false)

  React.useEffect(() => {
    if (isEditOpen && isMioSession && sessionUser?.name) {
      setEditMio(sessionUser.name)
    }
  }, [isEditOpen, isMioSession, sessionUser?.name])

  // Delete Modal State
  const [deleteModal, setDeleteModal] = React.useState<{
    isOpen: boolean
    targetId: string | null
    itemName: string | null
    isDeleting: boolean
  }>({
    isOpen: false,
    targetId: null,
    itemName: null,
    isDeleting: false,
  })

  // Fetch targets and options from Backend (server-side search/sort/filter/pagination)
  const fetchData = React.useCallback(async (silent = false, background = false) => {
    if (background && fetchInFlight.current) return
    const requestId = ++fetchRequest.current
    fetchInFlight.current = true
    try {
      if (!background) {
        if (!silent) setIsLoading(true)
        else setIsRefreshing(true)
      }

      const [targetsRes, optionsRes] = await Promise.all([
        apiFetch(getEndpoint(`/targets?${listQuery.queryKey}`), { cache: "no-store" }),
        apiFetch(getEndpoint("/targets/options"), { cache: "no-store" }),
      ])
      if (requestId !== fetchRequest.current) return

      if (targetsRes.ok) {
        const json = await targetsRes.json()
        if (requestId !== fetchRequest.current) return
        const payload = json.data || json
        const meta = json.meta || {}
        if (payload.targets && Array.isArray(payload.targets)) {
          setTargets(payload.targets)
          setChartData(Array.isArray(payload.chart) ? payload.chart : [])
          if (payload.summary) {
            setSummary(payload.summary)
          }
          setTotalPages(meta.totalPages || meta.totalPage || 1)
          setTotalCount(meta.total ?? payload.targets.length)
        } else if (Array.isArray(payload)) {
          setTargets(payload)
          setChartData([])
          setTotalPages(1)
          setTotalCount(payload.length)
        }
      } else if (!background) {
        toast.error("Failed to fetch MIO targets from database.")
      }

      if (optionsRes.ok) {
        const optJson = await optionsRes.json()
        if (requestId !== fetchRequest.current) return
        const optData = optJson.data || optJson
        setOptions({
          territories: optData.territories || [],
          territoryList: optData.territoryList || [],
          territoryIdMap: optData.territoryIdMap || {},
          mios: optData.mios || [],
          territoryMioMap: optData.territoryMioMap || {},
          currentFiscalYear: optData.currentFiscalYear || "",
          fiscalYears: optData.fiscalYears || [],
        })
      }
    } catch (err) {
      console.error("Error loading targets from database:", err)
      if (!background) toast.error("Network error while connecting to backend server.")
    } finally {
      if (requestId === fetchRequest.current) {
        fetchInFlight.current = false
        setIsLoading(false)
        setIsRefreshing(false)
      }
    }
  }, [listQuery.queryKey])

  React.useEffect(() => {
    fetchData()
  }, [fetchData])

  React.useEffect(() => {
    const refreshAchievements = () => {
      if (document.visibilityState === "visible" && !isAddOpen && !isEditOpen && !deleteModal.isOpen) {
        void fetchData(true, true)
      }
    }
    const interval = window.setInterval(refreshAchievements, 30_000)
    window.addEventListener("focus", refreshAchievements)
    document.addEventListener("visibilitychange", refreshAchievements)
    return () => {
      window.clearInterval(interval)
      window.removeEventListener("focus", refreshAchievements)
      document.removeEventListener("visibilitychange", refreshAchievements)
    }
  }, [fetchData, isAddOpen, isEditOpen, deleteModal.isOpen])

  // Handle Territory selection in Add Modal (from Master Territory Collection)
  const handleTerritorySelection = (val: string) => {
    if (val === "CUSTOM_ENTRY") {
      setIsCustomTerritory(true)
      setNewTerritory("")
      setNewTerritoryId("")
    } else {
      setIsCustomTerritory(false)
      const matched = options.territoryList?.find((t) => t.id === val || t.name === val)
      const terrName = matched ? matched.name : val
      const terrId = matched ? matched.id : (options.territoryIdMap?.[val] || "")
      setNewTerritory(terrName)
      setNewTerritoryId(terrId)
      const suggestedMio = options.territoryMioMap[terrName]
      if (suggestedMio) {
        setIsCustomMio(false)
        setNewMio(suggestedMio)
      }
    }
  }

  // Handle MIO selection in Add Modal
  const handleMioSelection = (val: string) => {
    if (val === "CUSTOM_MIO_ENTRY") {
      setIsCustomMio(true)
      setNewMio("")
    } else {
      setIsCustomMio(false)
      setNewMio(val)
      if (!newTerritory && !isCustomTerritory) {
        const foundMio = options.mios.find((m) => m.name === val)
        if (foundMio && foundMio.territory) {
          const terrName = foundMio.territory
          const matched = options.territoryList?.find((t) => t.name.toLowerCase() === terrName.toLowerCase())
          setNewTerritory(terrName)
          if (matched) setNewTerritoryId(matched.id)
        }
      }
    }
  }

  // Toggle Sorting column (server-driven)
  const handleSortToggle = (field: SortField) => {
    if (listQuery.sortBy === field) {
      listQuery.setSort(field, listQuery.sortOrder === "asc" ? "desc" : "asc")
    } else {
      listQuery.setSort(field, "asc")
    }
  }

  // Custom entries create an explicit master record before assigning a quota.
  const createMasterTerritory = async (name: string) => {
    const existing = options.territoryList?.find(t => t.name.toLowerCase() === name.toLowerCase())
    if (existing) return existing.id
    const response = await apiFetch(getEndpoint("/territories"), {
      method: "POST", body: JSON.stringify({ name }),
    })
    const result = await response.json()
    if (!response.ok) throw new Error(result.message || "Could not create master territory")
    return result.data.id as string
  }

  // Handle Create Target Form Submission
  const handleAddTarget = async (e: React.FormEvent) => {
    e.preventDefault()

    const targetTerritoryName = isCustomTerritory ? customTerritory.trim() : newTerritory.trim()
    const targetMioName = isCustomMio ? customMio.trim() : newMio.trim()
    const targetNum = parseFloat(newTarget) || 0
    const achievedNum = parseFloat(newAchieved) || 0

    if (!targetMioName) {
      toast.error("Please select or enter an Assigned MIO.")
      return
    }

    if (!targetTerritoryName) {
      toast.error("Please select or enter a Territory Name.")
      return
    }

    if (targetNum <= 0) {
      toast.error("Quota Target must be greater than ৳0.")
      return
    }

    const toastId = toast.loading(`Saving quota target for MIO ${targetMioName}...`)
    setIsSubmitting(true)

    try {
      const territoryId = isCustomTerritory ? await createMasterTerritory(targetTerritoryName) : newTerritoryId
      const res = await apiFetch(getEndpoint("/targets"), {
        method: "POST",
        body: JSON.stringify({
          territoryId: territoryId || undefined,
          territory: targetTerritoryName,
          mioName: targetMioName,
          targetAmount: targetNum,
          achievedAmount: achievedNum,
          fiscalYear: selectedFiscalYear,
          notes: newNotes.trim() || undefined,
        }),
      })

      const json = await res.json()

      if (res.ok && json.success) {
        toast.success(`Quota for MIO "${targetMioName}" in ${targetTerritoryName} saved successfully!`, {
          id: toastId,
        })
        setIsAddOpen(false)
        setNewTerritory("")
        setNewTerritoryId("")
        setCustomTerritory("")
        setIsCustomTerritory(false)
        setNewMio("")
        setCustomMio("")
        setIsCustomMio(false)
        setNewTarget("")
        setNewAchieved("")
        setNewNotes("")
        if (listQuery.page === 1) await fetchData(true)
        else listQuery.setPage(1)
      } else {
        toast.error(json.message || "Failed to save target quota.", {
          id: toastId,
        })
      }
    } catch (err: any) {
      console.error("Error creating target:", err)
      toast.error(err.message || "Server error while creating quota target.", {
        id: toastId,
      })
    } finally {
      setIsSubmitting(false)
    }
  }

  // Open Edit Modal
  const openEditModal = (target: TargetQuotaItem) => {
    setEditingTarget(target)
    setEditTerritory(target.territory)
    const terrId = target.territoryId || target.territoryRef?.id || options.territoryIdMap?.[target.territory] || ""
    setEditTerritoryId(terrId)
    setIsEditCustomTerritory(false)
    setEditCustomTerritory("")
    setEditMio(target.mio)
    setEditTargetAmount(String(target.targetRaw))
    setEditAchievedAmount(String(target.baselineAchievedRaw ?? 0))
    setEditNotes(target.notes || "")
    setIsEditOpen(true)
  }

  // Handle Edit Target Form Submission
  const handleUpdateTarget = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editingTarget) return

    const targetNum = parseFloat(editTargetAmount) || 0
    const achievedNum = parseFloat(editAchievedAmount) || 0
    const finalTerritory = isEditCustomTerritory ? editCustomTerritory.trim() : editTerritory.trim()

    if (!editMio.trim()) {
      toast.error("MIO Name is required.")
      return
    }
    if (!finalTerritory) {
      toast.error("Territory Name is required.")
      return
    }
    if (targetNum <= 0) {
      toast.error("Target Quota must be greater than 0.")
      return
    }

    const toastId = toast.loading(`Updating quota for MIO ${editMio}...`)
    setIsUpdating(true)

    try {
      const territoryId = isEditCustomTerritory ? await createMasterTerritory(finalTerritory) : editTerritoryId
      const res = await apiFetch(getEndpoint(`/targets/${editingTarget.id}`), {
        method: "PUT",
        body: JSON.stringify({
          territoryId: territoryId || undefined,
          territory: finalTerritory,
          mioName: editMio.trim(),
          targetAmount: targetNum,
          achievedAmount: achievedNum,
          notes: editNotes.trim() || undefined,
        }),
      })

      const json = await res.json()

      if (res.ok && json.success) {
        toast.success(`Quota for MIO ${editMio} updated successfully!`, {
          id: toastId,
        })
        setIsEditOpen(false)
        setEditingTarget(null)
        await fetchData(true)
      } else {
        toast.error(json.message || "Failed to update target quota.", {
          id: toastId,
        })
      }
    } catch (err: any) {
      console.error("Error updating target quota:", err)
      toast.error(err.message || "Server error while updating quota.", {
        id: toastId,
      })
    } finally {
      setIsUpdating(false)
    }
  }

  // Open Delete Confirmation Modal
  const openDeleteModal = (target: TargetQuotaItem) => {
    setDeleteModal({
      isOpen: true,
      targetId: target.id,
      itemName: `${target.mio} — ${target.territory} Quota`,
      isDeleting: false,
    })
  }

  // Handle Delete Confirmation
  const confirmDeleteTarget = async () => {
    if (!deleteModal.targetId) return

    setDeleteModal((prev) => ({ ...prev, isDeleting: true }))
    const toastId = toast.loading(`Deleting quota for ${deleteModal.itemName}...`)

    try {
      const res = await apiFetch(getEndpoint(`/targets/${deleteModal.targetId}`), {
        method: "DELETE",
      })

      const json = await res.json()

      if (res.ok && json.success) {
        toast.success(`Quota record for ${deleteModal.itemName} deleted successfully!`, {
          id: toastId,
        })
        setDeleteModal({
          isOpen: false,
          targetId: null,
          itemName: null,
          isDeleting: false,
        })
        await fetchData(true)
      } else {
        toast.error(json.message || "Failed to delete target record.", {
          id: toastId,
        })
        setDeleteModal((prev) => ({ ...prev, isDeleting: false }))
      }
    } catch (err: any) {
      console.error("Error deleting target:", err)
      toast.error(err.message || "Server error while deleting target.", {
        id: toastId,
      })
      setDeleteModal((prev) => ({ ...prev, isDeleting: false }))
    }
  }

  // Search, sort, filters, and pagination are resolved on the server. The
  // aggregates below arrive in `summary`, computed over the whole filtered set
  // (not just the current page), so KPI cards and the chart stay intact.
  const isFiltered =
    (listQuery.filters.division && listQuery.filters.division !== "all") ||
    (listQuery.filters.territory && listQuery.filters.territory !== "all") ||
    (listQuery.filters.status && listQuery.filters.status !== "all") ||
    listQuery.debouncedSearch.trim() !== ""

  const totalTarget = summary.totalTarget
  const totalAchieved = summary.totalAchieved
  const totalBaseline = summary.totalBaseline || 0
  const totalMatchingOrders = summary.totalMatchingOrders
  const overallRate = summary.overallRate
  const topPerforming = summary.topPerforming
  const underperformingCount = summary.underperformingCount
  const onTrackCount = summary.onTrackCount
  const allMioCount = summary.totalCount ?? targets.length
  const shownFilteredCount = summary.filteredCount ?? targets.length

  const selectedDivision = listQuery.filters.division || "all"

  const fiscalYearOptions = React.useMemo(() => {
    const years = new Set<string>()
    options.fiscalYears?.forEach((year) => {
      if (year?.trim()) years.add(year.trim())
    })
    if (options.currentFiscalYear) years.add(options.currentFiscalYear)
    if (selectedFiscalYear) years.add(selectedFiscalYear)
    targets.forEach((target) => {
      if (target.fiscalYear?.trim()) years.add(target.fiscalYear.trim())
    })
    const yearNumber = (value: string) => Number(/\d{4}/.exec(value)?.[0] || 0)
    return Array.from(years).sort(
      (a, b) => yearNumber(b) - yearNumber(a) || b.localeCompare(a)
    )
  }, [
    options.fiscalYears,
    options.currentFiscalYear,
    selectedFiscalYear,
    targets,
  ])

  // Divisions come from the master Territory collection (plus any quota value
  // the master no longer carries); blank divisions are General Division.
  const divisionOptions = React.useMemo(() => {
    const set = new Set<string>()
    options.territoryList?.forEach((t) => {
      set.add((t.division || "General Division").trim())
    })
    targets.forEach((group) => {
      group.quotas?.forEach((quota) => {
        if (quota.division?.trim()) set.add(quota.division.trim())
      })
    })
    return Array.from(set).filter(Boolean).sort((a, b) => a.localeCompare(b))
  }, [options.territoryList, targets])

  // Territory dropdown is narrowed to the selected division; the master list
  // keeps every territory available, not only the current page's rows.
  const uniqueTerritories = React.useMemo(() => {
    const terrSet = new Set<string>()
    const inDivision = (division?: string | null) =>
      selectedDivision === "all" ||
      (division || "General Division").trim() === selectedDivision

    targets.forEach((group) => {
      group.quotas?.forEach((quota) => {
        if (quota.territory?.trim() && inDivision(quota.division)) {
          terrSet.add(quota.territory.trim())
        }
      })
    })
    options.territoryList?.forEach((t) => {
      if (t.name?.trim() && inDivision(t.division)) {
        terrSet.add(t.name.trim())
      }
    })
    if (selectedDivision === "all") {
      options.territories.forEach((t) => {
        if (t?.trim()) terrSet.add(t.trim())
      })
    }
    return Array.from(terrSet).sort((a, b) => a.localeCompare(b))
  }, [targets, options.territories, options.territoryList, selectedDivision])

  return (
    <div className="mx-auto max-w-[1360px] space-y-6 pb-12">
      {/* 1. Page Header with Refresh and "Add MIO Target" Button */}
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight text-slate-900">
              Target vs. Achievement
            </h1>
            <Badge
              variant="outline"
              className="border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700"
            >
              <CheckCircle2 className="mr-1 inline h-3 w-3 text-emerald-600" />
              Live Database Orders Synced
            </Badge>
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            Field Force sales, territory quotas, delivered and settled orders per MIO.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Badge
            variant="outline"
            className="rounded-lg border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800"
          >
            <CalendarDays className="mr-1.5 inline h-3.5 w-3.5 text-slate-600" />
            {selectedFiscalYear}
          </Badge>

          <Button
            variant="outline"
            size="sm"
            onClick={() => fetchData(true)}
            disabled={isRefreshing || isLoading}
            className="h-9 gap-1.5 rounded-lg border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${
                isRefreshing ? "animate-spin text-[#0090FF]" : "text-slate-500"
              }`}
            />
            Sync Live
          </Button>

          {/* Add MIO Target Modal */}
          <Dialog open={isAddOpen} onOpenChange={setIsAddOpen}>
            <PermissionGate feature="Target Vs Achievement" action="create">
<DialogTrigger asChild>
                <Button
                  size="sm"
                  className="h-9 gap-1.5 rounded-lg bg-[#0090FF] px-3.5 text-xs font-semibold text-white shadow-sm hover:bg-[#0080e5] transition-all"
                >
                  <Plus className="h-4 w-4" />
                  Add MIO Target
                </Button>
              </DialogTrigger>
</PermissionGate>
            <DialogContent className="rounded-2xl border border-slate-200 bg-white sm:max-w-[480px] shadow-xl">
              <DialogHeader>
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-[#0090FF]">
                  <Target className="h-5 w-5" />
                </div>
                <DialogTitle className="text-base font-bold text-slate-900 mt-2">
                  Assign MIO Sales Quota
                </DialogTitle>
                <DialogDescription className="text-xs text-slate-500">
                  Select a registered MIO officer and territory to allocate a quota for {selectedFiscalYear}.
                </DialogDescription>
              </DialogHeader>

              <form onSubmit={handleAddTarget} className="space-y-4 py-2">
                {/* MIO Select (From DB) */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label
                      htmlFor="mio-select"
                      className="text-xs font-semibold text-slate-700"
                    >
                      Assigned MIO Officer *
                    </Label>
                    <button
                      type="button"
                      onClick={() => setIsCustomMio(!isCustomMio)}
                      className="text-[11px] font-semibold text-[#0090FF] hover:underline"
                      hidden={isMioSession}
                    >
                      {isCustomMio ? "Pick from DB List" : "+ Enter Custom"}
                    </button>
                  </div>

                  {isCustomMio ? (
                    <Input
                      id="custom-mio"
                      placeholder="e.g. Md. Kabir Hossain"
                      value={customMio}
                      onChange={(e) => setCustomMio(e.target.value)}
                      required
                      className="h-9 text-xs"
                    />
                  ) : (
                    <Select value={newMio} onValueChange={handleMioSelection} disabled={isMioSession}>
                      <SelectTrigger id="mio-select" className="h-9 text-xs bg-white">
                        <SelectValue placeholder="Select MIO from Database..." />
                      </SelectTrigger>
                      <SelectContent className="max-h-56 text-xs">
                        {options.mios.map((mio) => (
                          <SelectItem key={mio.name} value={mio.name}>
                            <div className="flex items-center gap-1.5">
                              <UserCheck className="h-3.5 w-3.5 text-slate-400" />
                              <span className="font-semibold text-slate-900">
                                {mio.name}
                              </span>
                              {mio.empId && (
                                <Badge
                                  variant="outline"
                                  className="border-slate-200 bg-slate-50 px-1.5 py-0 text-[10px] text-slate-600 font-mono"
                                >
                                  {mio.empId}
                                </Badge>
                              )}
                              {mio.territory && (
                                <span className="text-[10px] text-[#0090FF]">
                                  • {mio.territory}
                                </span>
                              )}
                            </div>
                          </SelectItem>
                        ))}
                        <SelectItem
                          value="CUSTOM_MIO_ENTRY"
                          className="font-semibold text-[#0090FF]"
                        >
                          + Other (Type Custom MIO Name)
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                </div>

                {/* Search & Selectable Territory Field (From Master Territory Collection) */}
                <TerritorySearchSelect
                  label="Assigned Territory"
                  required
                  selectedTerritoryName={newTerritory}
                  selectedTerritoryId={newTerritoryId}
                  territories={(options.territoryList || []).filter(t => t.status === "Active" || t.id === editTerritoryId)}
                  territoryMioMap={options.territoryMioMap}
                  isCustom={isCustomTerritory}
                  customValue={customTerritory}
                  onCustomToggle={(custom) => {
                    setIsCustomTerritory(custom)
                    if (custom) {
                      setNewTerritoryId("")
                    }
                  }}
                  onCustomChange={setCustomTerritory}
                  onSelect={(terr) => {
                    handleTerritorySelection(terr.id || terr.name)
                  }}
                  placeholder="Search & select territory from Master Collection..."
                />

                {/* Quota Target & Baseline Achieved */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label
                      htmlFor="target"
                      className="text-xs font-semibold text-slate-700"
                    >
                      Quota Target (৳) *
                    </Label>
                    <Input
                      id="target"
                      type="number"
                      placeholder="1500000"
                      value={newTarget}
                      onChange={(e) => setNewTarget(e.target.value)}
                      required
                      className="h-9 font-mono text-xs"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label
                      htmlFor="achieved"
                      className="text-xs font-semibold text-slate-700"
                    >
                      Realized Baseline (৳)
                    </Label>
                    <Input
                      id="achieved"
                      type="number"
                      placeholder="0"
                      value={newAchieved}
                      onChange={(e) => setNewAchieved(e.target.value)}
                      className="h-9 font-mono text-xs"
                    />
                    <p className="text-[10px] leading-tight text-slate-400">
                      For reference only. Achievement counts delivered and settled orders once.
                    </p>
                  </div>
                </div>

                {/* Optional Notes */}
                <div className="space-y-1.5">
                  <Label
                    htmlFor="notes"
                    className="text-xs font-medium text-slate-600"
                  >
                    Allocation Justification / Operational Notes (Optional)
                  </Label>
                  <Input
                    id="notes"
                    placeholder="e.g. Q4 growth target for hospital distribution"
                    value={newNotes}
                    onChange={(e) => setNewNotes(e.target.value)}
                    className="h-8 text-xs"
                  />
                </div>

                <DialogFooter className="pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setIsAddOpen(false)}
                    disabled={isSubmitting}
                    className="h-9 text-xs font-semibold text-slate-700"
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    disabled={isSubmitting}
                    className="h-9 bg-[#0090FF] text-xs font-semibold text-white hover:bg-[#0080e5]"
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                        Saving to DB...
                      </>
                    ) : (
                      "Save MIO Quota"
                    )}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      {/* 2. Dynamic Real Database KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {/* Card 1: Gross Quota Target */}
<PermissionGate feature="Target Vs Achievement" action="overview:grossQuota">
<Card className="rounded-xl border border-slate-200/90 bg-white p-5 shadow-none transition-shadow hover:shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">
              Gross Quota Target
            </span>
            <div className="rounded-lg bg-blue-50 p-1.5 text-[#0090FF]">
              <Target className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-3 text-[26px] leading-none font-bold tracking-tight text-slate-900">
            ৳{totalTarget.toLocaleString("en-IN")}
          </div>
          <p className="mt-3 text-[11px] text-slate-400">
            {isFiltered
              ? `Filtered (${shownFilteredCount} of ${allMioCount} MIOs)`
              : `Across ${allMioCount} MIOs in ${selectedFiscalYear}`}
          </p>
        </Card>
</PermissionGate>

        {/* Card 2: Total Realized Achieved */}
<PermissionGate feature="Target Vs Achievement" action="overview:realizedAchieved">
<Card className="rounded-xl border border-slate-200/90 bg-white p-5 shadow-none transition-shadow hover:shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">
              Total Realized Achieved
            </span>
            <Badge
              variant="outline"
              className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                overallRate >= 100
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                  : overallRate >= 90
                  ? "border-blue-200 bg-blue-50 text-blue-700"
                  : "border-amber-200 bg-amber-50 text-amber-700"
              }`}
            >
              <TrendingUp className="mr-1 inline h-3 w-3" />
              {overallRate}%
            </Badge>
          </div>
          <div className="mt-3 text-[26px] leading-none font-bold tracking-tight text-slate-900">
            ৳{totalAchieved.toLocaleString("en-IN")}
          </div>
          <div className="mt-3 flex items-center gap-1.5 text-xs font-semibold text-slate-800">
            <span>{totalMatchingOrders} Verified Invoiced Orders</span>
            <ArrowUpRight className="h-3.5 w-3.5 text-slate-600" />
          </div>
          {totalBaseline > 0 && (
            <p className="mt-1 text-[10px] font-normal text-slate-400">
              Excludes historical ৳{totalBaseline.toLocaleString("en-IN")} entered baseline
            </p>
          )}
        </Card>
</PermissionGate>

        {/* Card 3: Top Performing MIO */}
<PermissionGate feature="Target Vs Achievement" action="overview:topMio">
<Card className="rounded-xl border border-slate-200/90 bg-white p-5 shadow-none transition-shadow hover:shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">
              Top Performing MIO
            </span>
            <div className="rounded-lg bg-emerald-50 p-1.5 text-emerald-600">
              <Trophy className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-3 truncate text-[20px] leading-none font-bold tracking-tight text-slate-900">
            {topPerforming ? topPerforming.mio : "N/A"}
          </div>
          <p className="mt-3 text-[11px] text-slate-500">
            {topPerforming
              ? `${topPerforming.rate}% achieved • ${topPerforming.territory}`
              : "No quota allocations yet"}
          </p>
        </Card>
</PermissionGate>

        {/* Card 4: Behind Quota Target */}
        <PermissionGate feature="Target Vs Achievement" action="overview:behindQuota">
<Card className="rounded-xl border border-slate-200/90 bg-white p-5 shadow-none transition-shadow hover:shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">
              Behind Quota Target
            </span>
            <div className="rounded-lg bg-amber-50 p-1.5 text-amber-600">
              <AlertCircle className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-3 text-[26px] leading-none font-bold tracking-tight text-slate-900">
            {underperformingCount} Officers
          </div>
          <p className="mt-3 text-[11px] font-medium text-amber-600">
            {underperformingCount === 0
              ? "All active officers meeting quota threshold"
              : `${onTrackCount} on track • ${underperformingCount} tracking below 90%`}
          </p>
        </Card>
</PermissionGate>
      </div>

      {/* 3. Bar Chart based on current real database MIO targets */}
<PermissionGate feature="Target Vs Achievement" action="overview:varianceChart">
<Card className="rounded-xl border border-slate-200/90 bg-white p-6 shadow-none">
        <div className="flex flex-col gap-2 border-b border-slate-100 pb-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              MIO Quota vs. Achievement Variance (in Lakh ৳)
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Audited comparison of assigned quotas, delivered and settled orders per MIO
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs font-semibold text-slate-600">
            <div className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-slate-300" />
              <span>Target Quota</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-[#0090FF]" />
              <span>Actual Realized</span>
            </div>
          </div>
        </div>

        <div className="h-[280px] w-full pt-4">
          {isLoading ? (
            <SkeletonStatus
              label="Loading MIO performance analytics from database..."
              className="h-full"
            >
              <SkeletonChart height={264} />
            </SkeletonStatus>
          ) : chartData.length === 0 ? (
            <div className="flex h-full items-center justify-center text-xs text-slate-400">
              No MIO quotas registered for {selectedFiscalYear}.
            </div>
          ) : (
            <TargetsBarChart data={chartData} />
          )}
        </div>
      </Card>
</PermissionGate>

      {/* 4. MIO Performance Ledger with server-side Sorting, Filtering & Search */}
      <Card className="rounded-xl border border-slate-200/90 bg-white p-6 shadow-none">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold tracking-tight text-slate-900 uppercase">
                MIO Performance Ledger
              </h3>
              <Badge
                variant="outline"
                className="border-slate-200 bg-slate-50 text-[10px] font-semibold text-slate-700"
              >
                Target vs. Achievement
              </Badge>
            </div>
            <span className="text-xs text-slate-400">
              Showing {targets.length} of {totalCount} MIOs in {selectedFiscalYear} (one row per MIO; territory quotas are grouped)
            </span>
          </div>
        </div>

        <ServerListToolbar
          search={listQuery.search}
          onSearchChange={listQuery.setSearch}
          searchPlaceholder="Search MIO or Territory..."
          loading={isLoading}
          sort={{
            value: `${listQuery.sortBy}:${listQuery.sortOrder}`,
            onValueChange: (value) => {
              const [field, order] = value.split(":")
              listQuery.setSort(field, order === "asc" ? "asc" : "desc")
            },
            widthClassName: "w-[180px]",
            options: [
              { value: "territory:asc", label: "Territory: A → Z" },
              { value: "territory:desc", label: "Territory: Z → A" },
              { value: "mio:asc", label: "MIO Name: A → Z" },
              { value: "mio:desc", label: "MIO Name: Z → A" },
              { value: "rate:desc", label: "Achievement: High → Low" },
              { value: "rate:asc", label: "Achievement: Low → High" },
              { value: "targetRaw:desc", label: "Target: High → Low" },
              { value: "targetRaw:asc", label: "Target: Low → High" },
              { value: "achievedRaw:desc", label: "Achieved: High → Low" },
            ],
          }}
          filters={[
            {
              id: "fiscalYear",
              value: selectedFiscalYear,
              onValueChange: (value) => listQuery.setFilter("fiscalYear", value),
              placeholder: "Fiscal Year",
              widthClassName: "w-[160px]",
              icon: <CalendarDays className="mr-1.5 h-3.5 w-3.5 text-slate-400" />,
              options: fiscalYearOptions.map((year) => ({
                value: year,
                label: year,
              })),
            },
            {
              id: "division",
              value: selectedDivision,
              onValueChange: (value) => {
                listQuery.setFilter("division", value)
                // A territory from the previous division would be invalid.
                if ((listQuery.filters.territory || "all") !== "all") {
                  listQuery.setFilter("territory", "all")
                }
              },
              placeholder: "All Divisions",
              widthClassName: "w-[190px]",
              options: [
                { value: "all", label: "All Divisions" },
                ...divisionOptions.map((division) => ({
                  value: division,
                  label: division,
                })),
              ],
            },
            {
              id: "territory",
              value: listQuery.filters.territory || "all",
              onValueChange: (value) => listQuery.setFilter("territory", value),
              placeholder: "All Territories",
              widthClassName: "w-[170px]",
              icon: <MapPin className="mr-1.5 h-3.5 w-3.5 text-slate-400" />,
              options: [
                { value: "all", label: "All Territories" },
                ...uniqueTerritories.map((terr) => ({ value: terr, label: terr })),
              ],
            },
            {
              id: "status",
              value: listQuery.filters.status || "all",
              onValueChange: (value) => listQuery.setFilter("status", value),
              placeholder: "All Status",
              widthClassName: "w-[150px]",
              options: [
                { value: "all", label: "All Status" },
                { value: "Surpassed", label: "Surpassed (≥100%)" },
                { value: "On Track", label: "On Track (90-99%)" },
                { value: "Behind", label: "Behind (<90%)" },
              ],
            },
          ]}
        />

        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="border-b border-slate-100 text-xs text-slate-600 hover:bg-transparent">
                {/* 1. MIO Column */}
                <TableHead
                  onClick={() => handleSortToggle("mio")}
                  className="pl-0 text-xs font-semibold text-slate-700 cursor-pointer select-none hover:text-[#0090FF] transition-colors"
                >
                  <div className="flex items-center gap-1.5">
                    <span>Medical Information Officer (MIO)</span>
                    {listQuery.sortBy === "mio" ? (
                      listQuery.sortOrder === "asc" ? (
                        <ArrowUp className="h-3.5 w-3.5 text-[#0090FF]" />
                      ) : (
                        <ArrowDown className="h-3.5 w-3.5 text-[#0090FF]" />
                      )
                    ) : (
                      <ArrowUpDown className="h-3 w-3 text-slate-400" />
                    )}
                  </div>
                </TableHead>

                {/* 2. Territory Column (User highlighted sorting by territory!) */}
                <TableHead
                  onClick={() => handleSortToggle("territory")}
                  className="text-xs font-semibold text-slate-700 cursor-pointer select-none hover:text-[#0090FF] transition-colors"
                >
                  <div className="flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 text-slate-400" />
                    <span>Territory</span>
                    {listQuery.sortBy === "territory" ? (
                      listQuery.sortOrder === "asc" ? (
                        <ArrowUp className="h-3.5 w-3.5 text-[#0090FF]" />
                      ) : (
                        <ArrowDown className="h-3.5 w-3.5 text-[#0090FF]" />
                      )
                    ) : (
                      <ArrowUpDown className="h-3 w-3 text-slate-400" />
                    )}
                  </div>
                </TableHead>

                {/* 3. Quota Target */}
                <TableHead
                  onClick={() => handleSortToggle("targetRaw")}
                  className="text-xs font-semibold text-slate-700 cursor-pointer select-none hover:text-[#0090FF] transition-colors"
                >
                  <div className="flex items-center gap-1.5">
                    <span>Quota Target</span>
                    {listQuery.sortBy === "targetRaw" ? (
                      listQuery.sortOrder === "asc" ? (
                        <ArrowUp className="h-3.5 w-3.5 text-[#0090FF]" />
                      ) : (
                        <ArrowDown className="h-3.5 w-3.5 text-[#0090FF]" />
                      )
                    ) : (
                      <ArrowUpDown className="h-3 w-3 text-slate-400" />
                    )}
                  </div>
                </TableHead>

                {/* 4. Actual Realized */}
                <TableHead
                  onClick={() => handleSortToggle("achievedRaw")}
                  className="text-xs font-semibold text-slate-700 cursor-pointer select-none hover:text-[#0090FF] transition-colors"
                >
                  <div className="flex items-center gap-1.5">
                    <span>Actual Realized</span>
                    {listQuery.sortBy === "achievedRaw" ? (
                      listQuery.sortOrder === "asc" ? (
                        <ArrowUp className="h-3.5 w-3.5 text-[#0090FF]" />
                      ) : (
                        <ArrowDown className="h-3.5 w-3.5 text-[#0090FF]" />
                      )
                    ) : (
                      <ArrowUpDown className="h-3 w-3 text-slate-400" />
                    )}
                  </div>
                </TableHead>

                {/* 5. Target vs Achievement Rate % */}
                <TableHead
                  onClick={() => handleSortToggle("rate")}
                  className="w-[190px] text-xs font-semibold text-slate-700 cursor-pointer select-none hover:text-[#0090FF] transition-colors"
                >
                  <div className="flex items-center gap-1.5">
                    <span>Target vs. Achievement</span>
                    {listQuery.sortBy === "rate" ? (
                      listQuery.sortOrder === "asc" ? (
                        <ArrowUp className="h-3.5 w-3.5 text-[#0090FF]" />
                      ) : (
                        <ArrowDown className="h-3.5 w-3.5 text-[#0090FF]" />
                      )
                    ) : (
                      <ArrowUpDown className="h-3 w-3 text-slate-400" />
                    )}
                  </div>
                </TableHead>

                {/* 6. Status */}
                <TableHead className="text-center text-xs font-semibold text-slate-600">
                  Status
                </TableHead>

                {/* 7. Actions */}
                <TableHead className="pr-0 text-right text-xs font-semibold text-slate-600">
                  Actions
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                <SkeletonTableRows
                  rows={8}
                  columns={7}
                  label="Loading MIO performance ledger from database..."
                />
              ) : targets.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={7}
                    className="h-32 text-center text-xs text-slate-400"
                  >
                    No matching MIO performance records found for {selectedFiscalYear}.
                  </TableCell>
                </TableRow>
              ) : (
                targets.map((row) => {
                  const singleQuota = row.quotas.length === 1 ? row.quotas[0] : null
                  return (
                  <TableRow
                    key={row.id}
                    className="border-b border-slate-50 hover:bg-slate-50/50 transition-colors"
                  >
                    {/* MIO Info */}
                    <TableCell className="py-3 pl-0 text-xs">
                      <div className="flex items-center gap-2.5">
                        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-50 font-bold text-[#0090FF] text-[11px]">
                          {row.mio
                            .split(" ")
                            .map((p) => p[0])
                            .slice(0, 2)
                            .join("")}
                        </div>
                        <div>
                          <div className="font-semibold text-slate-900">
                            {row.mio}
                          </div>
                          <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                            {row.empId ? (
                              <span className="font-mono text-slate-500 font-medium">
                                {row.empId}
                              </span>
                            ) : (
                              <span>Field Force</span>
                            )}
                            {row.phone && (
                              <span>• {row.phone}</span>
                            )}
                          </div>
                          {row.quotas.length > 1 && (
                            <div className="mt-0.5 text-[10px] text-slate-400">
                              {row.quotas.length} quota targets
                            </div>
                          )}
                        </div>
                      </div>
                    </TableCell>

                    {/* Territory */}
                    <TableCell className="py-3 text-xs text-slate-800">
                      {singleQuota ? (
                        <div className="flex items-center gap-1.5">
                          <MapPin className="h-3.5 w-3.5 text-[#0090FF] shrink-0" />
                          <div>
                            <div className="flex items-center gap-1.5">
                              <span className="font-medium text-slate-900">
                                {singleQuota.territory}
                              </span>
                              {singleQuota.division && (
                                <Badge
                                  variant="outline"
                                  className="border-slate-200 bg-slate-50 px-1 py-0 text-[9px] text-slate-500 font-normal"
                                >
                                  {singleQuota.division}
                                </Badge>
                              )}
                            </div>
                            {row.zone && (
                              <div className="text-[10px] text-slate-400 truncate max-w-[150px]">
                                {row.zone}
                              </div>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-1.5">
                            <MapPin className="h-3.5 w-3.5 text-[#0090FF] shrink-0" />
                            <span className="font-medium text-slate-900">
                              {(row.territories?.length || row.quotas.length) === 1
                                ? "1 territory"
                                : `${row.territories?.length || row.quotas.length} territories`}
                            </span>
                          </div>
                          <div className="ml-5 space-y-1">
                            {row.quotas.map((quota) => (
                              <div
                                key={quota.id}
                                className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600"
                              >
                                <span>{quota.territory}</span>
                                {quota.division && (
                                  <Badge
                                    variant="outline"
                                    className="border-slate-200 bg-slate-50 px-1 py-0 text-[9px] text-slate-500 font-normal"
                                  >
                                    {quota.division}
                                  </Badge>
                                )}
                                <span className="font-mono text-[10px] text-slate-400">
                                  {quota.target}
                                </span>
                              </div>
                            ))}
                          </div>
                          {row.zone && (
                            <div className="ml-5 text-[10px] text-slate-400 truncate max-w-[150px]">
                              {row.zone}
                            </div>
                          )}
                        </div>
                      )}
                    </TableCell>

                    {/* Quota Target */}
                    <TableCell className="py-3 font-mono text-xs text-slate-700">
                      {row.target}
                    </TableCell>

                    {/* Actual Realized */}
                    <TableCell className="py-3 font-mono text-xs font-semibold text-slate-900">
                      <div>
                        {row.achieved}
                        <div className="text-[10px] font-sans font-normal text-slate-400">
                          {row.matchingOrdersCount && row.matchingOrdersCount > 0
                            ? `${row.matchingOrdersCount} invoiced order${row.matchingOrdersCount > 1 ? "s" : ""}`
                            : "No live orders"}
                          {row.baselineAchievedRaw && row.baselineAchievedRaw > 0
                            ? ` • excludes historical ৳${row.baselineAchievedRaw.toLocaleString("en-IN")} baseline`
                            : ""}
                        </div>
                      </div>
                    </TableCell>

                    {/* Achievement Progress */}
                    <TableCell className="py-3 text-xs">
                      <div className="flex items-center gap-2.5">
                        <Progress
                          value={row.rate > 100 ? 100 : row.rate}
                          className={`h-1.5 flex-1 bg-slate-100 ${
                            row.rate >= 100
                              ? "[&>div]:bg-emerald-500"
                              : row.rate >= 90
                              ? "[&>div]:bg-[#0090FF]"
                              : "[&>div]:bg-amber-500"
                          }`}
                        />
                        <span
                          className={`w-10 text-right text-[11px] font-bold ${
                            row.rate >= 100
                              ? "text-emerald-700"
                              : row.rate >= 90
                              ? "text-blue-700"
                              : "text-amber-700"
                          }`}
                        >
                          {row.rate}%
                        </span>
                      </div>
                    </TableCell>

                    {/* Status */}
                    <TableCell className="py-3 text-center text-xs">
                      <Badge
                        variant="outline"
                        className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                          row.status === "Surpassed"
                            ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                            : row.status === "On Track"
                            ? "border-blue-200 bg-blue-50 text-blue-700"
                            : "border-amber-200 bg-amber-50 text-amber-700"
                        }`}
                      >
                        {row.status}
                      </Badge>
                    </TableCell>

                    {/* Actions */}
                    <TableCell className="py-3 pr-0 text-right text-xs">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-8 w-8 p-0 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg"
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        {singleQuota ? (
                          <DropdownMenuContent align="end" className="w-44 text-xs">
                            <DropdownMenuLabel className="text-[11px] text-slate-500">
                              Quota Actions
                            </DropdownMenuLabel>
                            <PermissionGate feature="Target Vs Achievement" action="edit" also="special">
                              <DropdownMenuItem
                                onClick={() => openEditModal(singleQuota)}
                                className="cursor-pointer gap-2 text-xs"
                              >
                                <Pencil className="h-3.5 w-3.5 text-slate-600" />
                                Edit Quota
                              </DropdownMenuItem>
                            </PermissionGate>
                            <DropdownMenuSeparator />
                            <PermissionGate feature="Target Vs Achievement" action="delete">
                              <DropdownMenuItem
                                onClick={() => openDeleteModal(singleQuota)}
                                className="cursor-pointer gap-2 text-xs text-rose-600 focus:text-rose-600"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                Delete Target
                              </DropdownMenuItem>
                            </PermissionGate>
                          </DropdownMenuContent>
                        ) : (
                          <DropdownMenuContent align="end" className="w-60 text-xs">
                            <DropdownMenuLabel className="text-[11px] text-slate-500">
                              Quota Actions ({row.quotas.length})
                            </DropdownMenuLabel>
                            {row.quotas.map((quota) => (
                              <DropdownMenuSub key={quota.id}>
                                <DropdownMenuSubTrigger className="gap-2 text-xs">
                                  <MapPin className="h-3.5 w-3.5 text-slate-400" />
                                  <span className="truncate">{quota.territory}</span>
                                </DropdownMenuSubTrigger>
                                <DropdownMenuSubContent className="w-44 text-xs">
                                  <DropdownMenuLabel className="text-[11px] text-slate-500">
                                    {quota.target}
                                  </DropdownMenuLabel>
                                  <PermissionGate feature="Target Vs Achievement" action="edit" also="special">
                                    <DropdownMenuItem
                                      onClick={() => openEditModal(quota)}
                                      className="cursor-pointer gap-2 text-xs"
                                    >
                                      <Pencil className="h-3.5 w-3.5 text-slate-600" />
                                      Edit Quota
                                    </DropdownMenuItem>
                                  </PermissionGate>
                                  <DropdownMenuSeparator />
                                  <PermissionGate feature="Target Vs Achievement" action="delete">
                                    <DropdownMenuItem
                                      onClick={() => openDeleteModal(quota)}
                                      className="cursor-pointer gap-2 text-xs text-rose-600 focus:text-rose-600"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                      Delete Target
                                    </DropdownMenuItem>
                                  </PermissionGate>
                                </DropdownMenuSubContent>
                              </DropdownMenuSub>
                            ))}
                          </DropdownMenuContent>
                        )}
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                  )
                })
              )}
            </TableBody>
          </Table>
        </div>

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

      {/* 5. Edit Target Modal */}
      <Dialog open={isEditOpen} onOpenChange={setIsEditOpen}>
        <DialogContent className="rounded-2xl border border-slate-200 bg-white sm:max-w-[460px] shadow-xl">
          <DialogHeader>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-[#0090FF]">
              <Pencil className="h-5 w-5" />
            </div>
            <DialogTitle className="text-base font-bold text-slate-900 mt-2">
              Edit MIO Quota Target
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Modify this quota&apos;s target, baseline, or territory. It remains in {editingTarget?.fiscalYear || selectedFiscalYear}.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleUpdateTarget} className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="edit-mio" className="text-xs font-semibold text-slate-700">
                Assigned MIO Officer *
              </Label>
              <Input
                id="edit-mio"
                value={editMio}
                onChange={(e) => setEditMio(e.target.value)}
                disabled={isMioSession}
                required
                className="h-9 text-xs"
              />
            </div>

            {/* Search & Selectable Territory Field in Edit Modal */}
            <TerritorySearchSelect
              label="Assigned Territory"
              required
              selectedTerritoryName={isEditCustomTerritory ? editCustomTerritory : editTerritory}
              selectedTerritoryId={editTerritoryId}
              territories={options.territoryList || []}
              territoryMioMap={options.territoryMioMap}
              isCustom={isEditCustomTerritory}
              customValue={editCustomTerritory}
              onCustomToggle={(custom) => {
                setIsEditCustomTerritory(custom)
                if (custom) {
                  setEditTerritoryId("")
                }
              }}
              onCustomChange={setEditCustomTerritory}
              onSelect={(terr) => {
                setIsEditCustomTerritory(false)
                setEditTerritory(terr.name)
                setEditTerritoryId(terr.id)
              }}
              placeholder="Search & select territory from Master Collection..."
            />

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="edit-target" className="text-xs font-semibold text-slate-700">
                  Quota Target (৳) *
                </Label>
                <Input
                  id="edit-target"
                  type="number"
                  value={editTargetAmount}
                  onChange={(e) => setEditTargetAmount(e.target.value)}
                  required
                  className="h-9 font-mono text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="edit-achieved" className="text-xs font-semibold text-slate-700">
                  Realized Baseline (৳)
                </Label>
                <Input
                  id="edit-achieved"
                  type="number"
                  value={editAchievedAmount}
                  onChange={(e) => setEditAchievedAmount(e.target.value)}
                  className="h-9 font-mono text-xs"
                />
                <p className="text-[10px] leading-tight text-slate-400">
                  For reference only. Achievement counts delivered and settled orders once.
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="edit-notes" className="text-xs font-medium text-slate-600">
                Adjustment Notes
              </Label>
              <Input
                id="edit-notes"
                placeholder="Reason for quota change"
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                className="h-8 text-xs"
              />
            </div>

            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setIsEditOpen(false)}
                disabled={isUpdating}
                className="h-9 text-xs font-semibold text-slate-700"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={isUpdating}
                className="h-9 bg-[#0090FF] text-xs font-semibold text-white hover:bg-[#0080e5]"
              >
                {isUpdating ? (
                  <>
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    Updating...
                  </>
                ) : (
                  "Update Quota"
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* 6. Global Delete Confirmation Modal */}
      <DeleteConfirmationModal
        open={deleteModal.isOpen}
        onOpenChange={(open) => {
          if (!deleteModal.isDeleting) {
            setDeleteModal((prev) => ({ ...prev, isOpen: open }))
          }
        }}
        onConfirm={confirmDeleteTarget}
        title="Delete MIO Quota Target"
        description="Are you sure you want to delete this sales quota target? This action will permanently remove the record from the database and log a 21 CFR Part 11 audit trail event."
        itemName={deleteModal.itemName || undefined}
        confirmText="Confirm Deletion"
        isDeleting={deleteModal.isDeleting}
      />
    </div>
  )
}
