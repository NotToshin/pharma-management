import * as React from "react"
import { cn } from "@/lib/utils"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"

/**
 * Base placeholder block. Token-driven so it follows the shell surface, and
 * static for users who prefer reduced motion.
 */
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      aria-hidden="true"
      className={cn(
        "animate-pulse rounded-md bg-muted motion-reduce:animate-none",
        className
      )}
      {...props}
    />
  )
}

/**
 * Accessible wrapper for one loading region. The visual placeholder tree is
 * hidden from assistive tech; the page's loading copy is announced once.
 */
function SkeletonStatus({
  label,
  className,
  contentClassName,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  label: string
  contentClassName?: string
}) {
  return (
    <div
      data-slot="skeleton-status"
      role="status"
      aria-live="polite"
      aria-busy="true"
      className={className}
      {...props}
    >
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className={contentClassName}>
        {children}
      </div>
    </div>
  )
}

function SkeletonKpiCard({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "rounded-xl border border-slate-200/90 bg-white p-5 shadow-none",
        className
      )}
    >
      <div className="flex items-center justify-between">
        <Skeleton className="h-3 w-24 max-w-full" />
        <Skeleton className="h-7 w-7 rounded-lg" />
      </div>
      <Skeleton className="mt-3 h-7 w-32 max-w-full" />
      <Skeleton className="mt-3 h-3 w-40 max-w-full" />
    </div>
  )
}

function SkeletonKpiGrid({
  count = 4,
  className,
  columnsClassName = "sm:grid-cols-2 xl:grid-cols-4",
}: {
  count?: number
  className?: string
  columnsClassName?: string
}) {
  return (
    <div
      className={cn("grid grid-cols-1 gap-4", columnsClassName, className)}
      aria-hidden="true"
    >
      {Array.from({ length: count }).map((_, index) => (
        <SkeletonKpiCard key={index} />
      ))}
    </div>
  )
}

const CHART_BAR_HEIGHTS = [42, 64, 51, 76, 58, 86, 69, 54, 47, 72, 61, 80]

function SkeletonChart({
  height = 280,
  className,
}: {
  height?: number
  className?: string
}) {
  return (
    <div
      className={cn("w-full", className)}
      style={{ height }}
      aria-hidden="true"
    >
      <div className="flex h-full w-full items-end gap-1.5 border-b border-slate-100 pt-3">
        {CHART_BAR_HEIGHTS.map((value, index) => (
          <Skeleton
            key={index}
            className="min-w-0 flex-1 rounded-t-md"
            style={{ height: `${value}%` }}
          />
        ))}
      </div>
    </div>
  )
}

function SkeletonChartCard({
  height = 280,
  className,
  label,
}: {
  height?: number
  className?: string
  label?: string
}) {
  const card = (
    <div
      className={cn(
        "rounded-xl border border-slate-200/90 bg-white p-6 shadow-none",
        className
      )}
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1.5">
          <Skeleton className="h-4 w-40 max-w-full" />
          <Skeleton className="h-3 w-56 max-w-full" />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Skeleton className="h-3 w-16" />
          <Skeleton className="h-3 w-16" />
          <Skeleton className="h-3 w-16" />
        </div>
      </div>
      <div className="mt-4">
        <SkeletonChart height={height} />
      </div>
    </div>
  )

  if (!label) return card

  return <SkeletonStatus label={label}>{card}</SkeletonStatus>
}

const SKELETON_CELL_WIDTHS = [
  "w-24",
  "w-32",
  "w-20",
  "w-28",
  "w-24",
  "w-16",
  "w-20",
  "w-24",
  "w-20",
  "w-16",
]

/**
 * Rows-only variant for an existing `<TableBody>`. The loading label is placed
 * in the first cell so the table keeps one announced status without a wrapper.
 */
function SkeletonTableRows({
  rows = 6,
  columns = 6,
  label,
  className,
}: {
  rows?: number
  columns?: number
  label?: string
  className?: string
}) {
  return (
    <>
      {Array.from({ length: rows }).map((_, rowIndex) => (
        <TableRow
          key={rowIndex}
          className={cn(
            "border-b border-slate-50 hover:bg-transparent",
            className
          )}
        >
          {Array.from({ length: columns }).map((_, columnIndex) => (
            <TableCell
              key={columnIndex}
              className={cn(
                "py-3",
                columnIndex === 0 && "pl-0",
                columnIndex === columns - 1 && "pr-0"
              )}
            >
              {rowIndex === 0 && columnIndex === 0 && label ? (
                <span className="sr-only" role="status" aria-live="polite">
                  {label}
                </span>
              ) : null}
              {columnIndex === 0 ? (
                <div className="space-y-1.5">
                  <Skeleton className="h-4 w-32 max-w-full" />
                  <Skeleton className="h-3 w-20 max-w-full" />
                </div>
              ) : columnIndex === columns - 1 ? (
                <Skeleton className="ml-auto h-3.5 w-14" />
              ) : (
                <Skeleton
                  className={cn(
                    "h-3.5 max-w-full",
                    SKELETON_CELL_WIDTHS[
                      columnIndex % SKELETON_CELL_WIDTHS.length
                    ]
                  )}
                />
              )}
            </TableCell>
          ))}
        </TableRow>
      ))}
    </>
  )
}

function SkeletonTable({
  rows = 6,
  columns = 6,
  className,
  label,
  showHeader = true,
}: {
  rows?: number
  columns?: number
  className?: string
  label?: string
  showHeader?: boolean
}) {
  const table = (
    <Table className={className}>
      {showHeader ? (
        <TableHeader>
          <TableRow className="border-b border-slate-100 hover:bg-transparent">
            {Array.from({ length: columns }).map((_, index) => (
              <TableHead
                key={index}
                className={cn(
                  "py-3",
                  index === 0 && "pl-0",
                  index === columns - 1 && "pr-0"
                )}
              >
                <Skeleton
                  className={cn(
                    "h-3",
                    index === columns - 1 ? "ml-auto w-12" : "w-16"
                  )}
                />
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
      ) : null}
      <TableBody>
        <SkeletonTableRows rows={rows} columns={columns} />
      </TableBody>
    </Table>
  )

  if (!label) return table

  return <SkeletonStatus label={label}>{table}</SkeletonStatus>
}

function SkeletonTableCard({
  columns = 8,
  rows = 6,
  className,
  title = true,
  toolbar = false,
  pagination = false,
  label,
}: {
  columns?: number
  rows?: number
  className?: string
  title?: boolean
  toolbar?: boolean
  pagination?: boolean
  label?: string
}) {
  const card = (
    <div
      className={cn(
        "rounded-xl border border-slate-200/90 bg-white p-6 shadow-none",
        className
      )}
    >
      {title ? (
        <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1.5">
            <Skeleton className="h-3 w-48 max-w-full" />
            <Skeleton className="h-3 w-64 max-w-full" />
          </div>
          <Skeleton className="h-3 w-28" />
        </div>
      ) : null}

      {toolbar ? (
        <div className="mb-3 flex flex-col gap-3 rounded-xl border border-slate-200/90 bg-white p-3 sm:flex-row sm:items-center sm:justify-between">
          <Skeleton className="h-8 w-full max-w-sm rounded-lg" />
          <div className="flex flex-wrap items-center gap-2">
            <Skeleton className="h-8 w-32 rounded-lg" />
            <Skeleton className="h-8 w-28 rounded-lg" />
          </div>
        </div>
      ) : null}

      <SkeletonTable rows={rows} columns={columns} />

      {pagination ? (
        <div className="mt-5 flex flex-col items-center justify-between gap-4 border-t border-slate-100 pt-4 sm:flex-row">
          <Skeleton className="h-3 w-40" />
          <div className="flex items-center gap-1.5">
            {Array.from({ length: 4 }).map((_, index) => (
              <Skeleton key={index} className="h-7 w-7 rounded-md" />
            ))}
          </div>
        </div>
      ) : null}
    </div>
  )

  if (!label) return card

  return <SkeletonStatus label={label}>{card}</SkeletonStatus>
}

function SkeletonFeed({ rows = 4, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn("divide-y divide-slate-100", className)} aria-hidden="true">
      {Array.from({ length: rows }).map((_, index) => (
        <div
          key={index}
          className="flex items-center justify-between gap-3 py-3.5"
        >
          <div className="flex min-w-0 items-center gap-3">
            <Skeleton className="h-8 w-8 shrink-0 rounded-full" />
            <div className="min-w-0 space-y-1.5">
              <Skeleton className="h-3.5 w-32 max-w-full" />
              <Skeleton className="h-3 w-24 max-w-full" />
            </div>
          </div>
          <div className="shrink-0 space-y-1.5">
            <Skeleton className="ml-auto h-3.5 w-20" />
            <Skeleton className="ml-auto h-3 w-12" />
          </div>
        </div>
      ))}
    </div>
  )
}

function SkeletonFeedCard({
  rows = 4,
  className,
  label,
}: {
  rows?: number
  className?: string
  label?: string
}) {
  const card = (
    <div
      className={cn(
        "rounded-xl border border-slate-200/90 bg-white p-6 shadow-none",
        className
      )}
    >
      <div className="flex items-center justify-between border-b border-slate-100 pb-3">
        <div className="space-y-1.5">
          <Skeleton className="h-3.5 w-44 max-w-full" />
          <Skeleton className="h-3 w-56 max-w-full" />
        </div>
        <Skeleton className="h-7 w-24 rounded-lg" />
      </div>
      <SkeletonFeed rows={rows} />
    </div>
  )

  if (!label) return card

  return <SkeletonStatus label={label}>{card}</SkeletonStatus>
}

function SkeletonTimeline({
  items = 3,
  className,
}: {
  items?: number
  className?: string
}) {
  return (
    <div className={cn("relative space-y-8 pl-6 sm:pl-8", className)}>
      <div className="absolute top-3 bottom-3 left-[15px] w-[2px] bg-slate-100 sm:left-[19px]" />
      {Array.from({ length: items }).map((_, index) => (
        <div
          key={index}
          className="relative flex flex-col items-start gap-4 sm:flex-row sm:gap-6"
        >
          <Skeleton className="absolute -left-[27px] h-7 w-7 rounded-full border-2 border-white bg-slate-100 sm:-left-[31px]" />
          <div className="min-w-0 flex-1 space-y-2 rounded-xl border border-slate-200/90 bg-white p-4">
            <div className="flex flex-wrap items-center gap-2">
              <Skeleton className="h-4 w-44 max-w-full" />
              <Skeleton className="h-5 w-20 rounded-full" />
            </div>
            <Skeleton className="h-3 w-56 max-w-full" />
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-4/5" />
          </div>
        </div>
      ))}
    </div>
  )
}

function SkeletonFormFields({
  fields = 4,
  className,
}: {
  fields?: number
  className?: string
}) {
  return (
    <div className={cn("space-y-4", className)} aria-hidden="true">
      {Array.from({ length: fields }).map((_, index) => (
        <div key={index} className="space-y-1">
          <Skeleton className="h-3 w-24 max-w-full" />
          <Skeleton className="h-8 w-full rounded-lg" />
        </div>
      ))}
    </div>
  )
}

function SkeletonCardGrid({
  count = 4,
  className,
  columnsClassName = "sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4",
}: {
  count?: number
  className?: string
  columnsClassName?: string
}) {
  return (
    <div
      className={cn("grid grid-cols-1 gap-3.5", columnsClassName, className)}
      aria-hidden="true"
    >
      {Array.from({ length: count }).map((_, index) => (
        <div
          key={index}
          className="rounded-xl border border-slate-200 bg-white p-4"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 space-y-1.5">
              <Skeleton className="h-3.5 w-28 max-w-full" />
              <Skeleton className="h-3 w-20 max-w-full" />
            </div>
            <Skeleton className="h-5 w-14 rounded-full" />
          </div>
          <Skeleton className="mt-4 h-7 w-32 max-w-full" />
          <Skeleton className="mt-2 h-3 w-24 max-w-full" />
          <div className="mt-3 flex items-center gap-2 border-t border-slate-100 pt-3">
            <Skeleton className="h-6 w-16 rounded-md" />
            <Skeleton className="ml-auto h-6 w-16 rounded-md" />
          </div>
        </div>
      ))}
    </div>
  )
}

export {
  Skeleton,
  SkeletonStatus,
  SkeletonKpiCard,
  SkeletonKpiGrid,
  SkeletonChart,
  SkeletonChartCard,
  SkeletonTableRows,
  SkeletonTable,
  SkeletonTableCard,
  SkeletonFeed,
  SkeletonFeedCard,
  SkeletonTimeline,
  SkeletonFormFields,
  SkeletonCardGrid,
}
