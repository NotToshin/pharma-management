"use client"

import PermissionGate from "@/components/permission-gate"

import * as React from "react"
import { API_URL, apiFetch } from "@/lib/api"
import { toast } from "sonner"
import { DeleteConfirmationModal } from "@/components/ui/delete-confirmation-modal"
import {
  EmployeeFormDialog,
  EMPLOYEE_ID_PREFIX,
  type EmployeeFormValues,
  type SupervisorOption,
} from "@/components/hr/employee-form-dialog"
import { Card } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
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
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { SkeletonTableRows } from "@/components/ui/skeleton"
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
import { PersonAvatar } from "@/components/ui/person-avatar"
import { ImageUploader } from "@/components/image-uploader"
import {
  Users2,
  Plus,
  Download,
  Briefcase,
  CheckCircle2,
  MoreHorizontal,
  Pencil,
  Trash2,
  FileText,
  Printer,
  Shield,
} from "lucide-react"

const PRINT_STYLES = `
@page {
  size: A4;
  margin: 12mm;
}

@media print {
  html:has(#staff-dossier-print-dialog),
  body:has(#staff-dossier-print-dialog) {
    height: auto !important;
    overflow: visible !important;
    background: #ffffff !important;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }

  body:has(#staff-dossier-print-dialog) > :not(#staff-dossier-print-dialog) {
    display: none !important;
  }

  #staff-dossier-print-dialog {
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
  }

  #staff-dossier-printable {
    width: 100% !important;
    max-height: none !important;
    overflow: visible !important;
    margin: 0 !important;
    padding: 0 !important;
    background: #ffffff !important;
  }

  #staff-dossier-printable > div {
    break-inside: avoid;
  }

  #staff-dossier-printable .staff-dossier-sheet {
    min-height: 255mm !important;
    max-width: none !important;
    margin: 0 !important;
    padding: 0 !important;
    border: 0 !important;
    box-shadow: none !important;
  }

  #staff-dossier-print-dialog .print\\:hidden {
    display: none !important;
  }
}
`

export interface RoleItem {
  id: string
  name: string
  permissions?: string[]
}

export interface Employee {
  id: string
  empId: string
  fullName: string
  avatar?: string
  phone: string
  fathersName: string
  mothersName: string
  address: string
  nidNumber: string
  email: string
  roleId?: string
  roleName: string
  designation: string
  department: string
  startDate: string
  employmentStatus: "Active" | "Probationary" | "On Leave" | "Suspended"
  workLocation: string
  salary: number
  supervisor: string
  workSchedule: string
  emergencyName: string
  emergencyRelationship: string
  emergencyPhone: string
}

interface StaffRecord {
  id: string
  empId: string
  fullName: string
  avatar?: string | null
  phone: string
  fathersName?: string | null
  mothersName?: string | null
  address?: string | null
  nidNumber?: string | null
  email?: string | null
  roleId?: string | null
  role?: RoleItem | null
  designation?: string | null
  department?: string | null
  territory?: string | null
  joiningDate?: string | null
  status: string
  salaryDetails?: { baseSalary: number | string }
  salaries?: { baseSalary: number | string }[]
  supervisor?: string | null
  workSchedule?: string | null
  emergencyName?: string | null
  emergencyRelationship?: string | null
  emergencyPhone?: string | null
}

function formatEmployee(item: StaffRecord): Employee {
  const resolvedRoleName = item.role?.name || item.designation || "Staff Member"
  return {
    id: item.id,
    empId: item.empId,
    fullName: item.fullName,
    avatar: item.avatar || "",
    phone: item.phone,
    fathersName: item.fathersName || "N/A",
    mothersName: item.mothersName || "N/A",
    address: item.address || "N/A",
    nidNumber: item.nidNumber || "N/A",
    email: item.email || "",
    roleId: item.roleId || item.role?.id || "",
    roleName: resolvedRoleName,
    designation: resolvedRoleName,
    department: item.department || "General",
    startDate: item.joiningDate
      ? new Date(item.joiningDate).toLocaleDateString("en-US", {
          month: "long",
          day: "2-digit",
          year: "numeric",
        })
      : "",
    employmentStatus:
      item.status === "PROBATION" ? "Probationary"
        : item.status === "ON_LEAVE" ? "On Leave"
          : item.status === "SUSPENDED" ? "Suspended" : "Active",
    workLocation: item.territory || "—",
    salary: Number(item.salaryDetails?.baseSalary || item.salaries?.[0]?.baseSalary) || 20000,
    supervisor: item.supervisor || "",
    workSchedule: item.workSchedule ?? "",
    emergencyName: item.emergencyName ?? "",
    emergencyRelationship: item.emergencyRelationship ?? "",
    emergencyPhone: item.emergencyPhone ?? "",
  }
}

function formatDossierDate() {
  return new Date().toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  })
}

function DossierField({
  label,
  value,
}: {
  label: string
  value: React.ReactNode
}) {
  return (
    <div className="min-w-0">
      <p className="text-[13px] font-bold leading-tight text-slate-900">{label}</p>
      <p className="mt-1 break-words text-[14px] leading-snug text-slate-900">
        {value || "—"}
      </p>
    </div>
  )
}

const createEmployeeFormState = () => ({
  empId: EMPLOYEE_ID_PREFIX,
  fullName: "",
  phone: "",
  fathersName: "",
  mothersName: "",
  address: "",
  nidNumber: "",
  email: "",
  roleId: "",
  roleName: "",
  department: "",
  startDate: new Date().toLocaleDateString("en-US", {
    month: "long",
    day: "2-digit",
    year: "numeric",
  }),
  employmentStatus: "Active" as Employee["employmentStatus"],
  salary: "",
  supervisor: "",
  workSchedule: "Sat - Thu (8:30 AM - 5:30 PM)",
  emergencyName: "",
  emergencyRelationship: "",
  emergencyPhone: "",
})

export default function StaffDirectoryPage() {
  const [employees, setEmployees] = React.useState<Employee[]>([])
  const [staffStats, setStaffStats] = React.useState({ total: 0, activeCount: 0, payrollLiability: 0 })
  const [rolesList, setRolesList] = React.useState<RoleItem[]>([])
  const [supervisors, setSupervisors] = React.useState<SupervisorOption[]>([])
  const [isLoadingSupervisors, setIsLoadingSupervisors] = React.useState(false)
  const [loading, setLoading] = React.useState(true)

  const listQuery = useServerListQuery({
    initialLimit: 10,
    initialFilters: { department: "all", status: "all" },
  })
  const [totalPages, setTotalPages] = React.useState(1)
  const [totalCount, setTotalCount] = React.useState(0)

  // Departments dropdown list
  const [departments, setDepartments] = React.useState([
    "Field Force",
    "Administrative",
    "Accounts",
    "Management",
    "Supply Chain",
    "Marketing",
  ])

  // Portfolio Sheet State
  const [selectedEmp, setSelectedEmp] = React.useState<Employee | null>(null)
  const [isPortfolioOpen, setIsPortfolioOpen] = React.useState(false)

  // Printable Dossier Modal State
  const [printProfile, setPrintProfile] = React.useState<Employee | null>(null)
  const [isPrintOpen, setIsPrintOpen] = React.useState(false)

  // Create Role Modal State (Super Admin)
  const [isCreateRoleOpen, setIsCreateRoleOpen] = React.useState(false)
  const [newRoleTitle, setNewRoleTitle] = React.useState("")
  const [isCreatingRole, setIsCreatingRole] = React.useState(false)

  // Onboard New Staff Modal State
  const [isAddOpen, setIsAddOpen] = React.useState(false)
  const [formState, setFormState] = React.useState(createEmployeeFormState)
  const [employeeIdPreview, setEmployeeIdPreview] = React.useState({
    value: "", loading: true, error: "",
  })
  const [employeeIdPreviewRetry, setEmployeeIdPreviewRetry] = React.useState(0)

  React.useEffect(() => {
    if (!isAddOpen) return
    const controller = new AbortController()
    setEmployeeIdPreview({ value: "", loading: true, error: "" })
    const loadPreview = async () => {
      try {
        const response = await apiFetch(`${API_URL}/staff/next-employee-id`, {
          signal: controller.signal,
          cache: "no-store",
        })
        const json = await response.json()
        if (!response.ok) throw new Error(json.message || "Could not load the next employee ID.")
        if (typeof json.data?.empId !== "string" || !json.data.empId.startsWith(EMPLOYEE_ID_PREFIX)) {
          throw new Error("Could not load the next employee ID.")
        }
        if (!controller.signal.aborted) {
          setEmployeeIdPreview({ value: json.data.empId, loading: false, error: "" })
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          setEmployeeIdPreview({
            value: "", loading: false,
            error: error instanceof Error ? error.message : "Could not load the next employee ID.",
          })
        }
      }
    }
    void loadPreview()
    return () => controller.abort()
  }, [isAddOpen, employeeIdPreviewRetry])

  // Edit Staff Modal State
  const [isEditOpen, setIsEditOpen] = React.useState(false)
  const [editingEmp, setEditingEmp] = React.useState<Employee | null>(null)
  const [isSavingStaff, setIsSavingStaff] = React.useState(false)

  // Global Delete Modal State
  const [staffToDelete, setStaffToDelete] = React.useState<Employee | null>(null)
  const [isDeleteModalOpen, setIsDeleteModalOpen] = React.useState(false)
  const [isDeletingStaff, setIsDeletingStaff] = React.useState(false)

  const fetchRolesData = React.useCallback(async () => {
    try {
      const res = await apiFetch(`${API_URL}/roles`)
      if (!res.ok) throw new Error("Failed to fetch roles")
      const json = await res.json()
      const dataArr = Array.isArray(json) ? json : json.data || []
      setRolesList(dataArr)
    } catch (err) {
      console.error("Error loading roles data:", err)
    }
  }, [])

  const fetchSupervisors = React.useCallback(async () => {
    setIsLoadingSupervisors(true)
    try {
      const res = await apiFetch(`${API_URL}/staff/supervisors`, { cache: "no-store" })
      if (!res.ok) throw new Error("Failed to fetch administrator supervisors")
      const json = await res.json()
      setSupervisors(Array.isArray(json) ? json : json.data || [])
    } catch (err) {
      console.error("Error loading administrator supervisors:", err)
      setSupervisors([])
      toast.error("Failed to load administrator supervisors.")
    } finally {
      setIsLoadingSupervisors(false)
    }
  }, [])

  // Server-side KPI counters; the full roster is fetched only when exporting.
  const fetchStaffStats = React.useCallback(async () => {
    try {
      const res = await apiFetch(`${API_URL}/staff/stats`)
      if (!res.ok) throw new Error("Failed to fetch staff statistics")
      const json = await res.json()
      const stats = json?.data || json || {}
      setStaffStats({
        total: Number(stats.total) || 0,
        activeCount: Number(stats.activeCount) || 0,
        payrollLiability: Number(stats.payrollLiability) || 0,
      })
    } catch (err) {
      console.error("Error loading staff statistics:", err)
    }
  }, [])

  const fetchStaffData = React.useCallback(async (queryString = listQuery.queryKey) => {
    try {
      setLoading(true)
      const res = await apiFetch(`${API_URL}/staff?${queryString}`)
      if (!res.ok) throw new Error("Failed to fetch staff")
      const json = await res.json()
      const rawData = Array.isArray(json) ? json : json.data || []
      const meta = json.meta || {}

      const formattedData = (rawData as StaffRecord[]).map(formatEmployee)

      setEmployees(formattedData)
      setTotalPages(meta.totalPage || meta.totalPages || 1)
      setTotalCount(meta.total || formattedData.length)
    } catch (err) {
      console.error("Error loading staff data:", err)
      toast.error("Failed to load staff records. Please try again.")
    } finally {
      setLoading(false)
    }
  }, [listQuery.queryKey])

  // Refresh the visible page (keeps the current page, or drops to page 1 after writes)
  const refreshStaff = React.useCallback(() => {
    fetchStaffStats()
    if (listQuery.page === 1) fetchStaffData(listQuery.queryKey)
    else listQuery.setPage(1)
  }, [fetchStaffStats, fetchStaffData, listQuery.page, listQuery.queryKey, listQuery.setPage])

  React.useEffect(() => {
    fetchRolesData()
    fetchStaffStats()
  }, [fetchRolesData, fetchStaffStats])

  React.useEffect(() => {
    fetchStaffData(listQuery.queryKey)
  }, [fetchStaffData, listQuery.queryKey])

  // A profile picture is stored on the operator account, not the Staff row.
  // Refresh the visible roster when the signed-in operator changes theirs.
  React.useEffect(() => {
    const handleProfileUpdated = () => {
      fetchStaffStats()
      fetchStaffData(listQuery.queryKey)
    }
    window.addEventListener("ak-user-updated", handleProfileUpdated)
    return () =>
      window.removeEventListener("ak-user-updated", handleProfileUpdated)
  }, [fetchStaffStats, fetchStaffData, listQuery.queryKey])

  React.useEffect(() => {
    if (isAddOpen || isEditOpen) void fetchSupervisors()
  }, [isAddOpen, isEditOpen, fetchSupervisors])

  const handleCreateRoleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault()
    if (!newRoleTitle.trim()) return

    const toastId = toast.loading(`Creating role "${newRoleTitle.trim()}"...`)
    try {
      setIsCreatingRole(true)
      const res = await apiFetch(`${API_URL}/roles`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newRoleTitle.trim() }),
      })

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}))
        throw new Error(errData.message || "Failed to create role")
      }

      const json = await res.json()
      const createdRole = json.data || json

      await fetchRolesData()

      if (createdRole && (createdRole.id || createdRole.name)) {
        const roleIdVal = createdRole.id || ""
        const roleNameVal = createdRole.name || newRoleTitle.trim()

        setFormState((prev) => ({
          ...prev,
          roleId: roleIdVal,
          roleName: roleNameVal,
        }))

        if (editingEmp) {
          setEditingEmp({
            ...editingEmp,
            roleId: roleIdVal,
            roleName: roleNameVal,
            designation: roleNameVal,
          })
        }
      }

      toast.success(`Role "${newRoleTitle.trim()}" created successfully!`, { id: toastId })
      setNewRoleTitle("")
      setIsCreateRoleOpen(false)
    } catch (err: any) {
      console.error("Error creating role:", err)
      toast.error(err.message || "Failed to create new role in database.", { id: toastId })
    } finally {
      setIsCreatingRole(false)
    }
  }

  const handleEmployeeFormChange = (
    mode: "create" | "edit",
    changes: Partial<EmployeeFormValues>
  ) => {
    if (changes.department === "__ADD_NEW_DEPARTMENT__") {
      const department = prompt("Enter new department title (Super Admin access):")?.trim()
      if (!department) return
      setDepartments((current) => current.includes(department) ? current : [...current, department])
      changes = { ...changes, department }
    }

    if (mode === "create") {
      setFormState((current) => ({
        ...current,
        ...changes,
        roleId: changes.roleId ?? current.roleId,
        salary: changes.salary === undefined ? current.salary : String(changes.salary),
      }))
    } else {
      setEditingEmp((current) => current ? {
        ...current,
        ...changes,
        salary: changes.salary === undefined ? current.salary : Number(changes.salary),
        designation: changes.roleName ?? current.designation,
      } : current)
    }
  }

  const handleOpenPortfolio = (emp: Employee) => {
    setSelectedEmp(emp)
    setIsPortfolioOpen(true)
  }

  const handleOpenPrint = (emp: Employee) => {
    setPrintProfile(emp)
    setIsPrintOpen(true)
  }

  const handleOpenEdit = (emp: Employee) => {
    setEditingEmp({ ...emp })
    setIsEditOpen(true)
  }

  const applySavedEmployee = (
    record: StaffRecord,
    submitted: Pick<Employee, "workSchedule" | "emergencyName" | "emergencyRelationship" | "emergencyPhone">
  ) => {
    const detailFields = ["workSchedule", "emergencyName", "emergencyRelationship", "emergencyPhone"] as const
    const detailsSaved = detailFields.every((field) => (record[field] ?? "") === submitted[field])
    const savedEmployee = formatEmployee(record)
    setEmployees((current) => current.some((emp) => emp.id === savedEmployee.id)
      ? current.map((emp) => emp.id === savedEmployee.id ? savedEmployee : emp)
      : [savedEmployee, ...current])
    setSelectedEmp((current) => current?.id === savedEmployee.id ? savedEmployee : current)
    setPrintProfile((current) => current?.id === savedEmployee.id ? savedEmployee : current)
    return { savedEmployee, detailsSaved }
  }

  const handleStaffAvatarUploaded = async (avatarUrl: string) => {
    if (!selectedEmp) throw new Error("Select a staff member before uploading a photo.")
    const res = await apiFetch(`${API_URL}/staff/${selectedEmp.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ avatar: avatarUrl }),
    })
    const json = await res.json().catch(() => null)
    if (!res.ok) {
      throw new Error(json?.message || "Could not update the staff photo.")
    }
    applySavedEmployee(json.data || json, {
      workSchedule: selectedEmp.workSchedule,
      emergencyName: selectedEmp.emergencyName,
      emergencyRelationship: selectedEmp.emergencyRelationship,
      emergencyPhone: selectedEmp.emergencyPhone,
    })
  }

  const handleAddEmployee = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isSavingStaff) return
    if (!formState.roleId) {
      toast.error("Please select a role before enrolling the employee.")
      return
    }
    if (!formState.department) {
      toast.error("Please select a department before enrolling the employee.")
      return
    }
    if (!formState.startDate) {
      toast.error("Please select a start date.")
      return
    }
    const toastId = toast.loading(`Onboarding staff member ${formState.fullName}...`)
    setIsSavingStaff(true)
    try {
      const payload = {
        empId: formState.empId.slice(EMPLOYEE_ID_PREFIX.length).trim()
          ? formState.empId.trim() : undefined,
        fullName: formState.fullName,
        phone: formState.phone,
        email: formState.email,
        nidNumber: formState.nidNumber,
        fathersName: formState.fathersName,
        mothersName: formState.mothersName,
        address: formState.address,
        roleId: formState.roleId,
        roleName: formState.roleName,
        designation: formState.roleName,
        department: formState.department,
        territory: "",
        salary: Number(formState.salary) || 20000,
        employmentStatus: formState.employmentStatus,
        joiningDate: formState.startDate ? new Date(formState.startDate) : new Date(),
        supervisor: formState.supervisor,
        workSchedule: formState.workSchedule,
        emergencyName: formState.emergencyName,
        emergencyRelationship: formState.emergencyRelationship,
        emergencyPhone: formState.emergencyPhone,
      }

      const res = await apiFetch(`${API_URL}/staff`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}))
        throw new Error(errData.message || "Failed to save staff to database")
      }

      const json = await res.json()
      const { savedEmployee, detailsSaved } = applySavedEmployee(json.data || json, payload)
      if (!detailsSaved) {
        // Continue editing the created record so retrying cannot enroll it twice.
        setEditingEmp({
          ...savedEmployee,
          workSchedule: payload.workSchedule,
          emergencyName: payload.emergencyName,
          emergencyRelationship: payload.emergencyRelationship,
          emergencyPhone: payload.emergencyPhone,
        })
        setIsAddOpen(false)
        setIsEditOpen(true)
        refreshStaff()
        toast.error("The employee was created, but the schedule or emergency contact was not saved. Your entries are available in the edit form.", { id: toastId })
        return
      }
      toast.success(`Staff member ${formState.fullName} onboarded successfully!`, { id: toastId })
      setFormState(createEmployeeFormState())
      setIsAddOpen(false)
      fetchRolesData()
      refreshStaff()
    } catch (error: any) {
      console.error("Error adding employee:", error)
      toast.error(error.message || "Failed to onboard staff member.", { id: toastId })
    } finally {
      setIsSavingStaff(false)
    }
  }

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editingEmp || isSavingStaff) return
    const toastId = toast.loading(`Updating staff record for ${editingEmp.fullName}...`)
    setIsSavingStaff(true)

    try {
      const payload = {
        empId: editingEmp.empId.trim(),
        fullName: editingEmp.fullName,
        phone: editingEmp.phone,
        email: editingEmp.email,
        nidNumber: editingEmp.nidNumber,
        fathersName: editingEmp.fathersName,
        mothersName: editingEmp.mothersName,
        address: editingEmp.address,
        department: editingEmp.department,
        roleId: editingEmp.roleId,
        roleName: editingEmp.roleName,
        designation: editingEmp.roleName || editingEmp.designation,
        employmentStatus: editingEmp.employmentStatus,
        supervisor: editingEmp.supervisor,
        joiningDate: editingEmp.startDate ? new Date(editingEmp.startDate) : undefined,
        workSchedule: editingEmp.workSchedule,
        salary: Number(editingEmp.salary) || 20000,
        emergencyName: editingEmp.emergencyName,
        emergencyRelationship: editingEmp.emergencyRelationship,
        emergencyPhone: editingEmp.emergencyPhone,
      }

      const res = await apiFetch(`${API_URL}/staff/${editingEmp.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}))
        throw new Error(errData.message || "Failed to update staff record")
      }

      const json = await res.json()
      const { detailsSaved } = applySavedEmployee(json.data || json, payload)
      if (!detailsSaved) {
        toast.error("The server did not save the work schedule or emergency contact. Your entries have been kept. Please try again.", { id: toastId })
        return
      }
      toast.success(`Staff record for ${editingEmp.fullName} updated successfully!`, { id: toastId })
      setIsEditOpen(false)
      setEditingEmp(null)
      fetchRolesData()
      refreshStaff()
    } catch (error: any) {
      console.error("Error updating employee:", error)
      toast.error(error.message || "Failed to update staff record.", { id: toastId })
    } finally {
      setIsSavingStaff(false)
    }
  }

  const handleOpenDeleteModal = (emp: Employee) => {
    setStaffToDelete(emp)
    setIsDeleteModalOpen(true)
  }

  const handleConfirmDeleteStaff = async () => {
    if (!staffToDelete) return
    const toastId = toast.loading(`Deactivating/deleting staff record for ${staffToDelete.fullName}...`)
    try {
      setIsDeletingStaff(true)
      const res = await apiFetch(`${API_URL}/staff/${staffToDelete.id}`, {
        method: "DELETE",
      })

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}))
        throw new Error(errData.message || "Failed to delete staff record")
      }

      toast.success(`Staff record for ${staffToDelete.fullName} deleted successfully.`, { id: toastId })
      if (selectedEmp && selectedEmp.id === staffToDelete.id) {
        setIsPortfolioOpen(false)
      }
      setIsDeleteModalOpen(false)
      setStaffToDelete(null)
      refreshStaff()
    } catch (error: any) {
      console.error("Error deleting staff:", error)
      toast.error(error.message || "Failed to delete staff record.", { id: toastId })
    } finally {
      setIsDeletingStaff(false)
    }
  }

  const handleExportExcel = async () => {
    try {
      const res = await apiFetch(`${API_URL}/staff?limit=all`)
      if (!res.ok) throw new Error("Failed to fetch staff export")
      const json = await res.json()
      const rawData = Array.isArray(json) ? json : json.data || []
      const fullRoster = (rawData as StaffRecord[]).map(formatEmployee)
      const XLSX = await import("xlsx")
      const data = fullRoster.map((emp) => ({
        ID: emp.empId,
        "Full Name": emp.fullName,
        "Phone Number": emp.phone,
        "Father's Name": emp.fathersName,
        "Mother's Name": emp.mothersName,
        Address: emp.address,
        "NID Number": emp.nidNumber,
        Email: emp.email,
        "Role / Designation": emp.roleName || emp.designation,
        "Dept.": emp.department,
        "Start Date": emp.startDate,
        "Employment Status": emp.employmentStatus,
        "Salary (BDT)": emp.salary,
        Supervisor: emp.supervisor,
        "Work Schedule": emp.workSchedule,
        "Emergency Contact Name": emp.emergencyName,
        "Emergency Relationship": emp.emergencyRelationship,
        "Emergency Phone": emp.emergencyPhone,
      }))

      const worksheet = XLSX.utils.json_to_sheet(data)
      const workbook = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(workbook, worksheet, "Staff Directory")
      XLSX.writeFile(
        workbook,
        `AK_Pharma_Staff_Directory_${new Date().toISOString().slice(0, 10)}.xlsx`
      )
    } catch (err) {
      console.error("Staff export failed:", err)
      toast.error("Failed to export the staff directory.")
    }
  }

  const activeStaffCount = staffStats.activeCount
  const totalPayrollLiability = staffStats.payrollLiability

  return (
    <div className="mx-auto max-w-[1360px] space-y-6 pb-10">
      <style dangerouslySetInnerHTML={{ __html: PRINT_STYLES }} />

      {/* 1. Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between print:hidden">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            Staff Directory & Roles
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Personnel records, database-backed roles, corporate hierarchy, and staff credentials.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Create Role Button (Super Admin) */}
          <PermissionGate feature="Staff Directory & Roles" action="create">
<Button
              size="sm"
              variant="outline"
              onClick={() => setIsCreateRoleOpen(true)}
              className="h-9 gap-1.5 rounded-lg border-blue-200 bg-blue-50 px-3.5 text-xs font-semibold text-[#0090FF] shadow-none hover:bg-blue-100"
            >
              <Shield className="h-4 w-4" />
              + Create Role (Super Admin)
            </Button>
</PermissionGate>

          <Button
            size="sm"
            variant="outline"
            onClick={handleExportExcel}
            className="h-9 gap-1.5 rounded-lg border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 shadow-none hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5 text-emerald-600" />
            Export Staff Roster
          </Button>

          {/* Onboard New Staff Modal */}
          <Dialog
            open={isAddOpen}
            onOpenChange={(open) => {
              if (open) {
                setFormState(createEmployeeFormState())
                setEmployeeIdPreview({ value: "", loading: true, error: "" })
              }
              setIsAddOpen(open)
            }}
          >
            <PermissionGate feature="Staff Directory & Roles" action="create">
<DialogTrigger asChild>
                <Button
                  size="sm"
                  className="h-9 gap-1.5 rounded-lg bg-[#0090FF] px-3.5 text-xs font-semibold text-white shadow-none hover:bg-[#0080e5]"
                >
                  <Plus className="h-4 w-4" />
                  Onboard New Staff
                </Button>
              </DialogTrigger>
</PermissionGate>
            <EmployeeFormDialog
              heading="Onboard Corporate Employee"
              description="Register new medical representative or administrative staff member into the company directory."
              mode="create"
              employeeIdPreview={employeeIdPreview}
              onRetryEmployeeId={() => setEmployeeIdPreviewRetry((current) => current + 1)}
              values={formState}
              roles={rolesList}
              departments={departments}
              supervisors={supervisors}
              isLoadingSupervisors={isLoadingSupervisors}
              isSaving={isSavingStaff}
              onChange={(changes) => handleEmployeeFormChange("create", changes)}
              onCreateRole={() => setIsCreateRoleOpen(true)}
              onSubmit={handleAddEmployee}
              onCancel={() => setIsAddOpen(false)}
            />
          </Dialog>
        </div>
      </div>

      {/* 2. Top Summary KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4 print:hidden">
<PermissionGate feature="Staff Directory & Roles" action="overview:headcount">
<Card className="rounded-xl border border-slate-200/90 bg-white p-5 shadow-none">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">
              Total Enrolled Headcount
            </span>
            <div className="rounded-lg bg-slate-100 p-1.5 text-slate-700">
              <Users2 className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-3 font-mono text-[28px] leading-none font-bold tracking-tight text-slate-900">
            {staffStats.total} Staff
          </div>
        </Card>
</PermissionGate>

<PermissionGate feature="Staff Directory & Roles" action="overview:activeRatio">
<Card className="rounded-xl border border-slate-200/90 bg-white p-5 shadow-none">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">
              Active Operational Ratio
            </span>
            <div className="rounded-lg bg-blue-50 p-1.5 text-[#0090FF]">
              <Briefcase className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-3 font-mono text-[28px] leading-none font-bold tracking-tight text-slate-900">
            {activeStaffCount} Active
          </div>
        </Card>
</PermissionGate>

<PermissionGate feature="Staff Directory & Roles" action="overview:payrollLiability">
<Card className="rounded-xl border border-slate-200/90 bg-white p-5 shadow-none">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">
              Monthly Payroll Liability
            </span>
            <div className="rounded-lg bg-emerald-50 p-1.5 text-emerald-600">
              <CheckCircle2 className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-3 font-mono text-[28px] leading-none font-bold tracking-tight text-slate-900">
            ৳{totalPayrollLiability.toLocaleString("en-IN")}
          </div>
        </Card>
</PermissionGate>

<PermissionGate feature="Staff Directory & Roles" action="overview:roles">
<Card className="rounded-xl border border-slate-200/90 bg-white p-5 shadow-none">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">
              Configured DB Roles
            </span>
            <Badge
              variant="outline"
              className="rounded-md border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700"
            >
              {rolesList.length} Roles
            </Badge>
          </div>
          <div className="mt-3 font-mono text-[28px] leading-none font-bold tracking-tight text-slate-900">
            Active
          </div>
        </Card>
</PermissionGate>
      </div>

      {/* 3. Search & Filters Bar */}
      <ServerListToolbar
        search={listQuery.search}
        onSearchChange={listQuery.setSearch}
        searchPlaceholder="Search employee name, ID, role, NID, or phone..."
        loading={loading}
        filters={[
          {
            id: "department",
            value: listQuery.filters.department || "all",
            onValueChange: (value) => listQuery.setFilter("department", value),
            placeholder: "All Departments",
            widthClassName: "w-[160px]",
            options: [
              { value: "all", label: "All Departments" },
              ...departments.map((dept) => ({ value: dept, label: dept })),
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
              { value: "Active", label: "Active" },
              { value: "Probationary", label: "Probationary" },
              { value: "On Leave", label: "On Leave" },
              { value: "Suspended", label: "Suspended" },
            ],
          },
        ]}
      />

      {/* 4. Staff Directory Table */}
      <Card className="rounded-xl border border-slate-200/90 bg-white p-6 shadow-none print:hidden">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h3 className="text-xs font-bold tracking-wide text-slate-900 uppercase">
              PERSONNEL ROSTER REGISTER
            </h3>
            <p className="mt-0.5 text-xs text-slate-400">
              Click an employee's name to open their corporate profile dossier
            </p>
          </div>
          <span className="text-xs font-medium text-slate-400">
            Showing {employees.length} of {totalCount} Personnel
          </span>
        </div>

        <Table>
          <TableHeader>
            <TableRow className="border-b border-slate-100 text-xs text-slate-600 hover:bg-transparent">
              <TableHead className="pl-0 text-xs font-medium text-slate-600">
                ID & Full Name
              </TableHead>
              <TableHead className="text-xs font-medium text-slate-600">
                Phone & NID
              </TableHead>
              <TableHead className="text-xs font-medium text-slate-600">
                Parents' Names
              </TableHead>
              <TableHead className="text-xs font-medium text-slate-600">
                Role & Dept.
              </TableHead>
              <TableHead className="text-xs font-medium text-slate-600">
                Start Date
              </TableHead>
              <TableHead className="text-right text-xs font-medium text-slate-600">
                Salary
              </TableHead>
              <TableHead className="text-xs font-medium text-slate-600">
                Supervisor
              </TableHead>
              <TableHead className="text-xs font-medium text-slate-600">
                Status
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
                label="Loading live staff directory from database..."
              />
            ) : employees.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={9}
                  className="py-6 text-center text-xs text-slate-400"
                >
                  No personnel records found. Click "Onboard New Staff" to add
                  someone.
                </TableCell>
              </TableRow>
            ) : (
              employees.map((emp) => (
                <TableRow
                  key={emp.id}
                  className="border-b border-slate-50 hover:bg-slate-50/50"
                >
                  <TableCell className="py-3 pl-0">
                    <div className="flex items-center gap-2.5">
                      <PersonAvatar
                        src={emp.avatar}
                        name={emp.fullName}
                        fallback={emp.fullName.slice(0, 2).toUpperCase()}
                        onClick={() => handleOpenPortfolio(emp)}
                        className="h-8 w-8 cursor-pointer rounded-full border border-slate-200 transition-colors hover:border-[#0090FF]"
                        fallbackClassName="bg-slate-100 text-xs font-semibold text-slate-700"
                      />
                      <div className="leading-tight">
                        <button
                          onClick={() => handleOpenPortfolio(emp)}
                          className="block text-left text-xs font-bold text-slate-900 hover:text-[#0090FF] hover:underline"
                        >
                          {emp.fullName}
                        </button>
                        <span className="mt-0.5 block font-mono text-[10px] font-semibold text-[#0090FF]">
                          {emp.empId}
                        </span>
                      </div>
                    </div>
                  </TableCell>

                  <TableCell className="py-3 text-xs text-slate-700">
                    <div>
                      <span className="block font-mono text-slate-900">
                        {emp.phone}
                      </span>
                      <span className="block font-mono text-[10px] text-slate-400">
                        NID: {emp.nidNumber}
                      </span>
                    </div>
                  </TableCell>

                  <TableCell className="max-w-[180px] py-3 text-xs text-slate-600">
                    <div>
                      <span className="block truncate">
                        F: {emp.fathersName}
                      </span>
                      <span className="block truncate text-[10px] text-slate-400">
                        M: {emp.mothersName}
                      </span>
                    </div>
                  </TableCell>

                  <TableCell className="py-3 text-xs text-slate-700">
                    <div>
                      <span className="block font-semibold text-slate-900">
                        {emp.roleName || emp.designation}
                      </span>
                      <span className="block text-[10px] text-slate-400">
                        {emp.department}
                      </span>
                    </div>
                  </TableCell>

                  <TableCell className="py-3 text-xs text-slate-600">
                    {emp.startDate}
                  </TableCell>

                  <TableCell className="py-3 text-right font-mono text-xs font-bold text-slate-900">
                    ৳{emp.salary.toLocaleString("en-IN")}
                  </TableCell>

                  <TableCell className="max-w-[150px] truncate py-3 text-xs text-slate-600">
                    {emp.supervisor}
                  </TableCell>

                  <TableCell className="py-3 text-xs">
                    <Badge
                      variant="outline"
                      className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                        emp.employmentStatus === "Active"
                          ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                          : emp.employmentStatus === "Probationary"
                            ? "border-blue-200 bg-blue-50 text-blue-700"
                            : emp.employmentStatus === "On Leave"
                              ? "border-amber-200 bg-amber-50 text-amber-700"
                              : emp.employmentStatus === "Suspended"
                                ? "border-rose-200 bg-rose-50 text-rose-700"
                                : "border-slate-200 bg-slate-50 text-slate-700"
                      }`}
                    >
                      {emp.employmentStatus}
                    </Badge>
                  </TableCell>

                  <TableCell className="py-3 pr-0 text-right text-xs">
                    <div className="flex items-center justify-end gap-1">
                      <PermissionGate feature="Staff Directory & Roles" action="special">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleOpenPrint(emp)}
                        className="h-7 gap-1 border-blue-200 px-2.5 text-xs font-medium text-[#0090FF] hover:bg-blue-50"
                      >
                        <Printer className="h-3 w-3" />
                        Print Dossier
                      </Button>
                      </PermissionGate>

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
                          className="w-44 bg-white"
                        >
                          <DropdownMenuLabel className="text-[10px] tracking-wider text-slate-400 uppercase">
                            Staff Options
                          </DropdownMenuLabel>
                          <DropdownMenuItem
                            onClick={() => handleOpenPortfolio(emp)}
                            className="cursor-pointer text-xs text-slate-700"
                          >
                            <FileText className="mr-2 h-3.5 w-3.5 text-blue-600" />
                            View Dossier
                          </DropdownMenuItem>
                          <PermissionGate feature="Staff Directory & Roles" action="edit">
<DropdownMenuItem
                              onClick={() => handleOpenEdit(emp)}
                              className="cursor-pointer text-xs text-slate-700"
                            >
                              <Pencil className="mr-2 h-3.5 w-3.5 text-emerald-600" />
                              Edit Staff
                            </DropdownMenuItem>
</PermissionGate>
                          <DropdownMenuSeparator />
                          <PermissionGate feature="Staff Directory & Roles" action="delete">
<DropdownMenuItem
                              onClick={() => handleOpenDeleteModal(emp)}
                              className="cursor-pointer text-xs text-rose-600 focus:bg-rose-50 focus:text-rose-600"
                            >
                              <Trash2 className="mr-2 h-3.5 w-3.5" />
                              Deactivate Staff
                            </DropdownMenuItem>
</PermissionGate>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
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

      {/* 5. Employee Dossier Slide-Over */}
      <Sheet open={isPortfolioOpen} onOpenChange={setIsPortfolioOpen}>
        <SheetContent className="w-full overflow-y-auto border-l border-slate-200 bg-white p-0 sm:max-w-md print:hidden">
          {selectedEmp && (
            <div className="flex h-full flex-col space-y-4 p-6">
              <SheetHeader>
                <div className="flex items-center gap-3">
                  <PersonAvatar
                    src={selectedEmp.avatar}
                    name={selectedEmp.fullName}
                    fallback={selectedEmp.fullName.slice(0, 2).toUpperCase()}
                    className="h-12 w-12 rounded-xl border border-slate-200"
                    fallbackClassName="bg-slate-900 text-sm font-bold text-white"
                  />
                  <div className="min-w-0">
                    <SheetTitle className="truncate text-lg font-bold text-slate-900">
                      {selectedEmp.fullName}
                    </SheetTitle>
                    <p className="mt-1 text-xs font-semibold text-[#0090FF]">
                      {selectedEmp.roleName || selectedEmp.designation}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {selectedEmp.department}
                    </p>
                  </div>
                </div>
              </SheetHeader>
              <PermissionGate feature="Staff Directory & Roles" action="edit">
                <ImageUploader
                  value={selectedEmp.avatar}
                  name={selectedEmp.fullName}
                  variant="avatar"
                  resource="profile"
                  onUploaded={handleStaffAvatarUploaded}
                  buttonLabel="Upload staff photo"
                  changeButtonLabel="Change photo"
                  successMessage="Staff photo updated"
                  description="Shown in the Staff Directory, payroll, and MIO lists."
                  previewClassName="h-16 w-16"
                />
              </PermissionGate>
              <div className="mt-4 space-y-2 border-t border-slate-100 pt-4 text-xs">
                <div>
                  <strong>Employee ID:</strong>{" "}
                  <span className="font-mono text-slate-700">
                    {selectedEmp.empId}
                  </span>
                </div>
                <div>
                  <strong>Phone:</strong>{" "}
                  <span className="font-mono text-slate-700">
                    {selectedEmp.phone}
                  </span>
                </div>
                <div>
                  <strong>Email:</strong>{" "}
                  <span className="text-slate-700">{selectedEmp.email}</span>
                </div>
                <div>
                  <strong>NID Number:</strong>{" "}
                  <span className="font-mono text-slate-700">
                    {selectedEmp.nidNumber}
                  </span>
                </div>
                <div>
                  <strong>Father's Name:</strong>{" "}
                  <span className="text-slate-700">
                    {selectedEmp.fathersName}
                  </span>
                </div>
                <div>
                  <strong>Mother's Name:</strong>{" "}
                  <span className="text-slate-700">
                    {selectedEmp.mothersName}
                  </span>
                </div>
                <div>
                  <strong>Salary:</strong>{" "}
                  <span className="font-mono text-slate-700">
                    ৳{selectedEmp.salary.toLocaleString("en-IN")}
                  </span>
                </div>
                <div>
                  <strong>Supervisor:</strong>{" "}
                  <span className="text-slate-700">
                    {selectedEmp.supervisor}
                  </span>
                </div>
                <div>
                  <strong>Work Schedule:</strong>{" "}
                  <span className="text-slate-700">
                    {selectedEmp.workSchedule}
                  </span>
                </div>
                <div>
                  <strong>Address:</strong>{" "}
                  <span className="text-slate-700">{selectedEmp.address}</span>
                </div>
              </div>

              <div className="mt-4 border-t border-slate-100 pt-4">
                <h4 className="mb-2 text-[11px] font-bold tracking-wider text-slate-400 uppercase">
                  Emergency Contact
                </h4>
                <div className="space-y-1.5 text-xs text-slate-700">
                  <div>
                    <strong>Name:</strong> {selectedEmp.emergencyName}
                  </div>
                  <div>
                    <strong>Relationship:</strong>{" "}
                    {selectedEmp.emergencyRelationship}
                  </div>
                  <div>
                    <strong>Phone:</strong>{" "}
                    <span className="font-mono">
                      {selectedEmp.emergencyPhone}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </SheetContent>
      </Sheet>

      {/* 6. Printable Dossier Modal */}
      <Dialog open={isPrintOpen} onOpenChange={setIsPrintOpen}>
        <DialogContent
          id="staff-dossier-print-dialog"
          aria-describedby={undefined}
          showCloseButton={false}
          className="flex max-h-[92vh] flex-col overflow-hidden rounded-xl bg-white p-0 sm:max-w-[780px]"
        >
          {printProfile && (
            <div>
              {/* Header Toolbar (Hidden while printing) */}
              <div className="flex flex-col gap-3 border-b border-slate-100 bg-slate-50 p-4 print:hidden sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                <DialogTitle className="text-xs font-bold text-slate-700">
                  Official Personnel Dossier Preview
                </DialogTitle>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    onClick={() => window.print()}
                    className="h-8 gap-1.5 bg-[#0090FF] text-xs text-white hover:bg-[#0080e5]"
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

              {/* Printable Body Content */}
              <div
                className="max-h-[calc(92vh-60px)] overflow-auto bg-slate-100 p-3 font-sans text-slate-900 sm:p-6"
                id="staff-dossier-printable"
              >
                <div className="staff-dossier-sheet mx-auto flex min-h-[250mm] w-full max-w-[210mm] flex-col border border-slate-200 bg-white px-5 py-6 shadow-sm sm:px-8 sm:py-8">
                  {/* Letterhead */}
                  <div className="flex items-stretch gap-2 sm:gap-3">
                    <div className="flex w-[30%] shrink-0 items-center">
                      <img
                        src="/horizontal-logo-motto.svg"
                        alt="AK Pharma"
                        className="h-auto w-full max-w-[180px] object-contain"
                      />
                    </div>
                    <div className="flex min-h-[68px] flex-1 items-center justify-center bg-[#3e799f] px-3 py-3">
                      <h1 className="text-center text-[16px] font-bold uppercase leading-snug tracking-wide text-white sm:text-[21px]">
                        Employee Information Sheet
                      </h1>
                    </div>
                  </div>

                  <p className="mt-2 text-right text-[13px] font-bold text-slate-900">
                    {formatDossierDate()}
                  </p>

                  {/* Personal Information */}
                  <div className="mt-3 bg-[#3e799f] px-3 py-2 text-[12px] font-bold uppercase tracking-wide text-white sm:text-[13px]">
                    Personal Information
                  </div>

                  <h2 className="mt-4 break-words text-[24px] font-bold leading-tight text-slate-900 sm:text-[28px]">
                    {printProfile.fullName}
                  </h2>

                  <div className="mt-4 grid grid-cols-2 gap-x-8 gap-y-4">
                    <DossierField label="Address" value={printProfile.address} />
                    <DossierField label="Email" value={printProfile.email} />
                    <DossierField label="National ID" value={printProfile.nidNumber} />
                    <DossierField
                      label="Phone Number"
                      value={<span className="font-mono">{printProfile.phone}</span>}
                    />
                  </div>

                  {/* Job Information */}
                  <div className="mt-5 bg-[#3e799f] px-3 py-2 text-[12px] font-bold uppercase tracking-wide text-white sm:text-[13px]">
                    Job Information:
                  </div>

                  <div className="border-b border-slate-900">
                    <div className="grid grid-cols-3 gap-4 py-3">
                      <DossierField
                        label="Role / Designation"
                        value={printProfile.roleName || printProfile.designation}
                      />
                      <DossierField label="Employee ID" value={printProfile.empId} />
                      <DossierField label="Start Date" value={printProfile.startDate} />
                    </div>
                  </div>

                  <div className="border-b border-slate-900">
                    <div className="grid grid-cols-3 gap-4 py-3">
                      <DossierField label="Department" value={printProfile.department} />
                      <DossierField label="Work Location" value={printProfile.workLocation} />
                      <DossierField
                        label="Salary"
                        value={`৳${printProfile.salary.toLocaleString("en-IN")}/-`}
                      />
                    </div>
                  </div>

                  <div className="border-b border-slate-900 py-3">
                    <DossierField label="Supervisor" value={printProfile.supervisor} />
                  </div>

                  {/* Emergency Contact */}
                  <div className="mt-5 bg-[#3e799f] px-3 py-2 text-[12px] font-bold uppercase tracking-wide text-white sm:text-[13px]">
                    Emergency Contact Information
                  </div>

                  <div className="mt-3 space-y-1.5 text-[13px] leading-snug text-slate-900">
                    <div className="flex flex-wrap gap-x-10 gap-y-1">
                      <p>
                        <span className="font-bold">Name:</span>{" "}
                        {printProfile.emergencyName || "—"}
                      </p>
                      <p>
                        <span className="font-bold">Relationship:</span>{" "}
                        {printProfile.emergencyRelationship || "—"}
                      </p>
                    </div>
                    <p>
                      <span className="font-bold">Phone Number:</span>{" "}
                      {printProfile.emergencyPhone || "—"}
                    </p>
                  </div>

                  {/* Signatures */}
                  <div className="staff-dossier-signatures mt-auto grid grid-cols-3 gap-8 pt-16 text-center text-[11px] text-slate-800">
                    <div>
                      <div className="border-t border-slate-500" />
                      <span className="mt-1 block">Employee Signature</span>
                    </div>
                    <div>
                      <div className="border-t border-slate-500" />
                      <span className="mt-1 block">HR Verification</span>
                    </div>
                    <div>
                      <div className="border-t border-slate-500" />
                      <span className="mt-1 block">Authorized Official</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* 7. Edit Employee Modal */}
      <Dialog open={isEditOpen} onOpenChange={setIsEditOpen}>
        {editingEmp && (
          <EmployeeFormDialog
            heading="Update Employee Profile"
            description="Update institutional credentials, role, schedule, and salary."
            mode="edit"
            values={editingEmp}
            roles={rolesList}
            departments={departments}
            supervisors={supervisors}
            isLoadingSupervisors={isLoadingSupervisors}
            isSaving={isSavingStaff}
            onChange={(changes) => handleEmployeeFormChange("edit", changes)}
            onCreateRole={() => setIsCreateRoleOpen(true)}
            onSubmit={handleSaveEdit}
            onCancel={() => setIsEditOpen(false)}
          />
        )}
      </Dialog>

      {/* 8. Super Admin Create Role Modal */}
      <Dialog open={isCreateRoleOpen} onOpenChange={setIsCreateRoleOpen}>
        <DialogContent className="rounded-xl bg-white sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900">
              Create New Corporate Role
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Super Admin access: Save new role to database to appear in dropdown options.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreateRoleSubmit} className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label className="text-xs font-medium text-slate-700">
                Role Title / Name <span className="text-rose-500">*</span>
              </Label>
              <Input
                placeholder="e.g. Senior Medical Representative"
                value={newRoleTitle}
                onChange={(e) => setNewRoleTitle(e.target.value)}
                required
                className="h-9 text-xs"
              />
            </div>

            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setIsCreateRoleOpen(false)}
                className="h-8 text-xs"
              >
                Cancel
              </Button>
              <PermissionGate feature="Staff Directory & Roles" action="create">
<Button
                  type="submit"
                  disabled={isCreatingRole || !newRoleTitle.trim()}
                  className="h-8 bg-[#0090FF] text-xs text-white hover:bg-[#0080e5]"
                >
                  {isCreatingRole ? "Saving..." : "Create & Save Role"}
                </Button>
</PermissionGate>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* 9. Global Delete Confirmation Modal */}
      <DeleteConfirmationModal
        open={isDeleteModalOpen}
        onOpenChange={setIsDeleteModalOpen}
        onConfirm={handleConfirmDeleteStaff}
        title="Deactivate / Delete Staff Member"
        description="Are you sure you want to deactivate and remove this staff member from the system? This database operation will deactivate their staff record."
        itemName={staffToDelete ? `${staffToDelete.fullName} (${staffToDelete.empId} - ${staffToDelete.roleName})` : undefined}
        confirmText="Confirm Delete"
        cancelText="Cancel"
        isDeleting={isDeletingStaff}
      />
    </div>
  )
}
