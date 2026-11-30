"use client"

import * as React from "react"
import { format } from "date-fns"
import { Calendar as CalendarIcon, CalendarCheck2, X } from "lucide-react"

import { cn } from "cn"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"

export interface DateRange {
  from?: Date
  to?: Date
}

export interface DateRangePickerProps {
  value: DateRange
  onChange: (range: DateRange) => void
  label?: string
  placeholder?: string
  required?: boolean
  disabled?: boolean
  clearable?: boolean
  size?: "sm" | "default"
  className?: string
  popoverClassName?: string
  align?: "start" | "center" | "end"
  id?: string
}

export function DateRangePicker({
  value,
  onChange,
  label,
  placeholder = "Select date range",
  required = false,
  disabled = false,
  clearable = true,
  size = "default",
  className,
  popoverClassName,
  align = "start",
  id,
}: DateRangePickerProps) {
  const [open, setOpen] = React.useState(false)
  const [draft, setDraft] = React.useState<DateRange>(value)
  const [selectingEnd, setSelectingEnd] = React.useState(false)

  const sizeStyles = {
    sm: "h-8 px-2.5 text-xs rounded-lg gap-1.5",
    default: "h-9 px-3 text-xs sm:text-sm rounded-lg gap-2",
  }[size]

  const displayValue = React.useMemo(() => {
    if (!value.from) return ""
    if (!value.to) return `${format(value.from, "dd MMM yyyy")} – …`
    return `${format(value.from, "dd MMM yyyy")} – ${format(value.to, "dd MMM yyyy")}`
  }, [value.from, value.to])

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen)
    if (nextOpen) {
      setDraft(value)
      setSelectingEnd(false)
    }
  }

  const handleSelect = (range: DateRange | undefined, selectedDay?: Date) => {
    const day = selectedDay || range?.from
    if (!day) return

    if (!selectingEnd) {
      setDraft({ from: day })
      setSelectingEnd(true)
      return
    }

    const start = draft.from || day
    const next = day.getTime() < start.getTime()
      ? { from: day, to: start }
      : { from: start, to: day }
    setDraft(next)
    setSelectingEnd(false)
    onChange(next)
    window.setTimeout(() => setOpen(false), 150)
  }

  const handleClear = (event: React.MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    setDraft({})
    setSelectingEnd(false)
    onChange({})
  }

  return (
    <div className="w-full space-y-1">
      {label && (
        <label htmlFor={id} className="block text-xs font-medium text-slate-700">
          {label}
          {required && <span className="ml-1 text-rose-500">*</span>}
        </label>
      )}

      <Popover open={open} onOpenChange={handleOpenChange}>
        <PopoverTrigger asChild>
          <Button
            id={id}
            type="button"
            variant="outline"
            disabled={disabled}
            className={cn(
              "w-full justify-between border-slate-200 bg-white font-normal text-slate-900 shadow-none hover:bg-slate-50 hover:text-slate-900 focus-visible:border-[#0090FF] focus-visible:ring-2 focus-visible:ring-[#0090FF]/20",
              sizeStyles,
              !value.from && "text-slate-400",
              className
            )}
          >
            <div className="flex min-w-0 items-center gap-2 truncate">
              <CalendarIcon
                className={cn(
                  "h-3.5 w-3.5 shrink-0",
                  value.from ? "text-[#0090FF]" : "text-slate-400"
                )}
              />
              <span className="truncate">{displayValue || placeholder}</span>
            </div>
            {clearable && value.from && !disabled && (
              <span
                role="button"
                tabIndex={0}
                aria-label="Clear date range"
                onClick={handleClear}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    handleClear(event as unknown as React.MouseEvent)
                  }
                }}
                className="rounded-full p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-3 w-3" />
              </span>
            )}
          </Button>
        </PopoverTrigger>

        <PopoverContent
          align={align}
          sideOffset={6}
          className={cn(
            "z-[70] w-auto rounded-xl border border-slate-200 bg-white p-3 shadow-xl",
            popoverClassName
          )}
        >
          <Calendar
            mode="range"
            selected={draft.from ? { from: draft.from, to: draft.to } : undefined}
            onSelect={handleSelect}
            numberOfMonths={1}
          />
          <div className="mt-2 flex w-full items-center justify-between border-t border-slate-100 pt-2 text-[11px] text-slate-500">
            <span className="flex items-center gap-1 text-[11px] text-slate-400">
              <CalendarCheck2 className="h-3 w-3 text-[#0090FF]" />
              {draft.from && draft.to
                ? `${format(draft.from, "dd MMM yyyy")} – ${format(draft.to, "dd MMM yyyy")}`
                : draft.from
                  ? "Select an end date"
                  : "Select a start date"}
            </span>
            {clearable && (draft.from || value.from) && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="h-5 px-1.5 text-[11px] font-medium text-rose-500 hover:bg-rose-50 hover:text-rose-600"
                onClick={() => {
                  setDraft({})
                  setSelectingEnd(false)
                  onChange({})
                }}
              >
                Clear
              </Button>
            )}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  )
}

export default DateRangePicker
