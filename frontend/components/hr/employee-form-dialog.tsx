"use client"

import * as React from "react"
import { toast } from "sonner"
import { employeeIdSchema } from "@/lib/validations/staffValidation"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { GlobalCalendar } from "@/components/ui/global-calendar"
import {
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

export const EMPLOYEE_ID_PREFIX = "AKP-"

export interface SupervisorOption {
  id: string
  name: string
  email: string
  roleName: string
  roleCode: string
}

export interface EmployeeFormValues {
  empId: string
  fullName: string
  phone: string
  fathersName: string
  mothersName: string
  address: string
  nidNumber: string
  email: string
  roleId?: string
  roleName: string
  department: string
  startDate: string
  employmentStatus: "Active" | "Probationary" | "On Leave" | "Suspended"
  salary: string | number
  supervisor: string
  workSchedule: string
  emergencyName: string
  emergencyRelationship: string
  emergencyPhone: string
}

interface EmployeeFormDialogProps {
  heading: string
  description: string
  mode: "create" | "edit"
  employeeIdPreview?: { value: string; loading: boolean; error: string }
  onRetryEmployeeId?: () => void
  values: EmployeeFormValues
  roles: { id: string; name: string }[]
  departments: string[]
  supervisors: SupervisorOption[]
  isLoadingSupervisors?: boolean
  isSaving: boolean
  onChange: (changes: Partial<EmployeeFormValues>) => void
  onCreateRole: () => void
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void
  onCancel: () => void
}

const WORK_SCHEDULE_PRESETS = [
  "Sat - Thu (8:30 AM - 5:30 PM)",
  "Sun - Thu (9:00 AM - 6:00 PM)",
  "Flexible (Field Visits)",
]

function EmployeeInput({
  label,
  wide,
  ...props
}: React.ComponentProps<typeof Input> & { label: string; wide?: boolean }) {
  return (
    <div className={wide ? "space-y-1 sm:col-span-2" : "space-y-1"}>
      <Label htmlFor={props.id} className="text-xs font-medium text-slate-700">
        {label} {props.required && <span className="text-rose-500">*</span>}
      </Label>
      <Input {...props} />
    </div>
  )
}

export function EmployeeFormDialog({
  heading,
  description,
  mode,
  employeeIdPreview,
  onRetryEmployeeId,
  values,
  roles,
  departments,
  supervisors,
  isLoadingSupervisors = false,
  isSaving,
  onChange,
  onCreateRole,
  onSubmit,
  onCancel,
}: EmployeeFormDialogProps) {
  const formId = React.useId()
  const isCreate = mode === "create"
  const [employeeIdError, setEmployeeIdError] = React.useState("")
  const employeeIdSuffix = values.empId.startsWith(EMPLOYEE_ID_PREFIX)
    ? values.empId.slice(EMPLOYEE_ID_PREFIX.length)
    : values.empId
  const usesAutomaticId = isCreate && !employeeIdSuffix.trim()
  const waitingForPreview = usesAutomaticId && !employeeIdPreview?.value

  const hasCurrentSupervisor = supervisors.some(
    (supervisor) => supervisor.name === values.supervisor
  )

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    if (!values.supervisor.trim()) {
      event.preventDefault()
      toast.error("Select an administrator supervisor.")
      return
    }
    if (waitingForPreview) {
      event.preventDefault()
      toast.error("Wait for the employee ID suggestion or enter an ID.")
      return
    }
    if (!usesAutomaticId) {
      const parsed = employeeIdSchema.safeParse(values.empId)
      if (!parsed.success) {
        event.preventDefault()
        const message = parsed.error.issues[0].message
        setEmployeeIdError(message)
        toast.error(message)
        return
      }
    }
    setEmployeeIdError("")
    onSubmit(event)
  }

  const inputProps = (field: keyof EmployeeFormValues) => ({
    id: `${formId}-${field}`,
    value: values[field] ?? "",
    onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
      onChange({ [field]: event.target.value }),
    className: "h-8 text-xs",
  })

  return (
    <DialogContent className="max-h-[90vh] overflow-y-auto rounded-xl bg-white sm:max-w-[620px]">
      <DialogHeader>
        <DialogTitle className="text-base font-bold text-slate-900">
          {heading}
        </DialogTitle>
        <DialogDescription className="text-xs text-slate-500">
          {description}
        </DialogDescription>
      </DialogHeader>

      <form onSubmit={handleSubmit} className="py-2">
        <fieldset disabled={isSaving} className="min-w-0 space-y-4">
          <div>
            <h4 className="mb-2 text-[11px] font-bold tracking-wider text-slate-400 uppercase">
              1. Identity & Contact Details
            </h4>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <EmployeeInput
                label="Full Name"
                {...inputProps("fullName")}
                placeholder="Enter employee name"
                required
              />
              <div className="space-y-1">
                <Label
                  htmlFor={`${formId}-empId`}
                  className="text-xs font-medium text-slate-700"
                >
                  Employee ID{" "}
                  {!isCreate && <span className="text-rose-500">*</span>}
                </Label>
                <div className="relative">
                  <span
                    id={`${formId}-id-prefix`}
                    className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center font-mono text-xs text-slate-500"
                  >
                    {EMPLOYEE_ID_PREFIX}
                  </span>
                  <Input
                    id={`${formId}-empId`}
                    aria-describedby={`${formId}-id-prefix ${formId}-id-help ${formId}-id-error`}
                    aria-invalid={Boolean(employeeIdError)}
                    placeholder={
                      isCreate
                        ? employeeIdPreview?.value.slice(
                            EMPLOYEE_ID_PREFIX.length
                          ) ||
                          (employeeIdPreview?.loading
                            ? "Loading..."
                            : "Enter employee ID")
                        : "2026001"
                    }
                    value={employeeIdSuffix}
                    onChange={(event) => {
                      setEmployeeIdError("")
                      onChange({
                        empId:
                          EMPLOYEE_ID_PREFIX +
                          event.target.value.replace(/^AKP-/i, ""),
                      })
                    }}
                    required={!isCreate}
                    className="h-8 pl-12 font-mono text-xs"
                  />
                </div>
                <p
                  id={`${formId}-id-help`}
                  className="text-[10px] text-slate-500"
                >
                  {isCreate
                    ? "Leave blank to use the next available ID, or enter YYYYNNN (for example, 2026001)."
                    : "Enter YYYYNNN (for example, 2026001). The AKP- prefix stays fixed."}
                </p>
                {isCreate && employeeIdPreview?.error && (
                  <div className="text-xs text-rose-600" role="status">
                    {employeeIdPreview.error}{" "}
                    <button
                      type="button"
                      onClick={onRetryEmployeeId}
                      className="underline"
                    >
                      Retry
                    </button>
                  </div>
                )}
                <p
                  id={`${formId}-id-error`}
                  className="text-xs text-rose-600"
                  role="alert"
                >
                  {employeeIdError}
                </p>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:col-span-2 sm:grid-cols-3">
                <EmployeeInput
                  label="Phone Number"
                  {...inputProps("phone")}
                  placeholder="Enter phone number"
                  type="tel"
                  required
                  className="h-8 font-mono text-xs"
                />
                <EmployeeInput
                  label="Email"
                  {...inputProps("email")}
                  placeholder="Enter email address"
                  type="email"
                  required={isCreate}
                />
                <EmployeeInput
                  label="NID Number"
                  {...inputProps("nidNumber")}
                  placeholder="Enter NID number"
                  required={isCreate}
                  className="h-8 font-mono text-xs"
                />
              </div>
              <EmployeeInput
                label="Father's Name"
                {...inputProps("fathersName")}
                placeholder="Enter father's name"
                required={isCreate}
              />
              <EmployeeInput
                label="Mother's Name"
                {...inputProps("mothersName")}
                placeholder="Enter mother's name"
                required={isCreate}
              />
              <EmployeeInput
                label="Residential Address"
                {...inputProps("address")}
                placeholder="Enter residential address"
                required={isCreate}
                wide
              />
            </div>
          </div>

          <div className="border-t border-slate-100 pt-3">
            <h4 className="mb-2.5 text-[11px] font-bold tracking-wider text-slate-400 uppercase">
              2. Corporate Role & Posting
            </h4>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label
                  htmlFor={`${formId}-role`}
                  className="text-xs font-medium text-slate-700"
                >
                  Role <span className="text-rose-500">*</span>
                </Label>
                <Select
                  required={isCreate}
                  disabled={isSaving}
                  value={values.roleId || values.roleName}
                  onValueChange={(value) => {
                    if (value === "__CREATE_NEW_ROLE__") {
                      onCreateRole()
                      return
                    }
                    const role = roles.find(
                      (item) => item.id === value || item.name === value
                    )
                    onChange({
                      roleId: role?.id || "",
                      roleName: role?.name || value,
                    })
                  }}
                >
                  <SelectTrigger
                    id={`${formId}-role`}
                    className="h-8 bg-white text-xs"
                  >
                    <SelectValue placeholder="Select employee role" />
                  </SelectTrigger>
                  <SelectContent className="max-h-[240px] text-xs">
                    {roles.map((role) => (
                      <SelectItem key={role.id} value={role.id}>
                        {role.name}
                      </SelectItem>
                    ))}
                    <SelectItem
                      value="__CREATE_NEW_ROLE__"
                      className="mt-1 cursor-pointer border-t border-slate-100 pt-1 font-semibold text-blue-600"
                    >
                      + Create New Role (Super Admin)
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label
                  htmlFor={`${formId}-department`}
                  className="text-xs font-medium text-slate-700"
                >
                  Department{" "}
                  {isCreate && <span className="text-rose-500">*</span>}
                </Label>
                <Select
                  required={isCreate}
                  disabled={isSaving}
                  value={values.department}
                  onValueChange={(department) => onChange({ department })}
                >
                  <SelectTrigger
                    id={`${formId}-department`}
                    className="h-8 bg-white text-xs"
                  >
                    <SelectValue placeholder="Select department" />
                  </SelectTrigger>
                  <SelectContent className="text-xs">
                    {departments.map((department) => (
                      <SelectItem key={department} value={department}>
                        {department}
                      </SelectItem>
                    ))}
                    <SelectItem
                      value="__ADD_NEW_DEPARTMENT__"
                      className="mt-1 border-t border-slate-100 pt-1 font-semibold text-blue-600"
                    >
                      + Add more (Super Admin access)
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label
                  htmlFor={`${formId}-status`}
                  className="text-xs font-medium text-slate-700"
                >
                  Employment Status
                </Label>
                <Select
                  disabled={isSaving}
                  value={values.employmentStatus}
                  onValueChange={(value) =>
                    onChange({
                      employmentStatus:
                        value as EmployeeFormValues["employmentStatus"],
                    })
                  }
                >
                  <SelectTrigger
                    id={`${formId}-status`}
                    className="h-8 bg-white text-xs"
                  >
                    <SelectValue placeholder="Select employment status" />
                  </SelectTrigger>
                  <SelectContent className="text-xs">
                    <SelectItem value="Active">Active</SelectItem>
                    <SelectItem value="Probationary">Probationary</SelectItem>
                    <SelectItem value="On Leave">On Leave</SelectItem>
                    <SelectItem value="Suspended">Suspended</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <EmployeeInput
                label="Salary (৳)"
                {...inputProps("salary")}
                placeholder="Enter salary amount"
                type="number"
                required
                className="h-8 font-mono text-xs"
              />
              <div className="space-y-1 sm:col-span-2">
                <Label
                  htmlFor={`${formId}-supervisor`}
                  className="text-xs font-medium text-slate-700"
                >
                  Supervisor <span className="text-rose-500">*</span>
                </Label>
                <Select
                  value={values.supervisor}
                  onValueChange={(supervisor) => onChange({ supervisor })}
                  disabled={isSaving || isLoadingSupervisors}
                >
                  <SelectTrigger
                    id={`${formId}-supervisor`}
                    className="h-8 bg-white text-xs"
                  >
                    <SelectValue
                      placeholder={
                        isLoadingSupervisors
                          ? "Loading administrators..."
                          : "Select administrator supervisor"
                      }
                    />
                  </SelectTrigger>
                  <SelectContent className="text-xs">
                    {supervisors.map((supervisor) => (
                      <SelectItem key={supervisor.id} value={supervisor.name}>
                        {supervisor.name}
                      </SelectItem>
                    ))}
                    {values.supervisor && !hasCurrentSupervisor && (
                      <SelectItem value={values.supervisor}>
                        {values.supervisor} (current)
                      </SelectItem>
                    )}
                  </SelectContent>
                </Select>
                <p className="text-[10px] text-slate-500">
                  Only active users with an administrator role are listed.
                </p>
              </div>
              <div className="space-y-1">
                <GlobalCalendar
                  id={`${formId}-startDate`}
                  label="Start Date"
                  required
                  value={values.startDate}
                  onValueChange={(startDate) => onChange({ startDate })}
                  size="sm"
                  placeholder="Select start date"
                  showPresets
                  disabled={isSaving}
                />
              </div>
              <div className="space-y-1">
                <EmployeeInput
                  label="Work Schedule"
                  {...inputProps("workSchedule")}
                  placeholder="Enter work schedule"
                  required
                />
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {WORK_SCHEDULE_PRESETS.map((schedule) => (
                    <button
                      key={schedule}
                      type="button"
                      onClick={() => onChange({ workSchedule: schedule })}
                      className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
                    >
                      {schedule.split(" (")[0]}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="border-t border-slate-100 pt-3">
            <h4 className="mb-2 text-[11px] font-bold tracking-wider text-slate-400 uppercase">
              3. Emergency Contact Details
            </h4>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <EmployeeInput
                label="Name"
                {...inputProps("emergencyName")}
                placeholder="Enter contact name"
                required={isCreate}
              />
              <EmployeeInput
                label="Relationship"
                {...inputProps("emergencyRelationship")}
                placeholder="Enter relationship"
                required={isCreate}
              />
              <EmployeeInput
                label="Phone Number"
                {...inputProps("emergencyPhone")}
                type="tel"
                placeholder="Enter contact phone"
                required={isCreate}
                className="h-8 font-mono text-xs"
              />
            </div>
          </div>

          <DialogFooter className="pt-3">
            <Button
              type="button"
              variant="outline"
              onClick={onCancel}
              className="h-8 text-xs"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={isSaving || waitingForPreview}
              className="h-8 bg-[#0090FF] text-xs font-semibold text-white hover:bg-[#0080e5]"
            >
              {isSaving
                ? isCreate
                  ? "Enrolling..."
                  : "Saving..."
                : isCreate
                  ? "Confirm & Enroll Staff"
                  : "Update Personnel Record"}
            </Button>
          </DialogFooter>
        </fieldset>
      </form>
    </DialogContent>
  )
}
