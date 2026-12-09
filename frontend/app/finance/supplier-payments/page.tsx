"use client"

import { Suspense } from "react"
import { useSearchParams } from "next/navigation"
import { PartySettlementPage } from "@/components/finance/party-settlement-page"
import {
  Skeleton,
  SkeletonKpiGrid,
  SkeletonStatus,
  SkeletonTableCard,
} from "@/components/ui/skeleton"

function SupplierPaymentsContent() {
  const params = useSearchParams()
  return (
    <div className="mx-auto max-w-[1360px]">
      <PartySettlementPage direction="OUTGOING" presetDocumentId={params.get("poId")} />
    </div>
  )
}

export default function SupplierPaymentsPage() {
  return (
    <Suspense
      fallback={
        <SkeletonStatus
          label="Loading supplier payments..."
          className="mx-auto max-w-[1360px]"
          contentClassName="space-y-4"
        >
          <div className="rounded-2xl border border-slate-200 bg-white p-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-2">
                <Skeleton className="h-4 w-48 max-w-full" />
                <Skeleton className="h-7 w-64 max-w-full" />
                <Skeleton className="h-3 w-80 max-w-full" />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Skeleton className="h-9 w-32 rounded-lg" />
                <Skeleton className="h-9 w-32 rounded-lg" />
              </div>
            </div>
          </div>
          <SkeletonKpiGrid count={3} columnsClassName="sm:grid-cols-3" />
          <SkeletonTableCard columns={8} rows={6} toolbar pagination />
        </SkeletonStatus>
      }
    >
      <SupplierPaymentsContent />
    </Suspense>
  )
}
