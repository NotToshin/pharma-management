import {
  Skeleton,
  SkeletonChartCard,
  SkeletonKpiGrid,
  SkeletonStatus,
  SkeletonTableCard,
} from "@/components/ui/skeleton"

export default function ProfitLossLoading() {
  return (
    <SkeletonStatus
      label="Building profit and loss statement..."
      className="mx-auto max-w-[1360px] pb-12"
      contentClassName="space-y-6"
    >
      <div className="rounded-2xl border border-slate-200 bg-white p-6">
        <div className="flex flex-col gap-5 xl:flex-row xl:items-start xl:justify-between">
          <div className="space-y-2">
            <Skeleton className="h-4 w-52 max-w-full" />
            <Skeleton className="h-7 w-40 max-w-full" />
            <Skeleton className="h-3 w-80 max-w-full" />
          </div>
          <div className="flex flex-col gap-3 xl:items-end">
            <div className="flex items-center gap-2">
              <Skeleton className="h-8 w-24 rounded-lg" />
              <Skeleton className="h-8 w-24 rounded-lg" />
            </div>
            <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
              <Skeleton className="h-8 w-32 rounded-lg" />
              <Skeleton className="h-8 w-56 rounded-lg" />
            </div>
          </div>
        </div>
      </div>

      <SkeletonKpiGrid count={4} />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(330px,0.85fr)]">
        <SkeletonChartCard height={300} />
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="space-y-1.5">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-3 w-44" />
          </div>
          <div className="mt-4 space-y-1">
            {Array.from({ length: 9 }).map((_, index) => (
              <div
                key={index}
                className="flex items-center justify-between gap-3 rounded-lg px-2.5 py-2"
              >
                <Skeleton className="h-3 w-40 max-w-full" />
                <Skeleton className="h-3 w-20" />
              </div>
            ))}
          </div>
          <Skeleton className="mt-3 h-16 w-full rounded-lg" />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="space-y-1.5">
            <Skeleton className="h-4 w-36" />
            <Skeleton className="h-3 w-44" />
          </div>
          <div className="mt-3 flex flex-col items-center gap-3 sm:flex-row">
            <Skeleton className="h-[190px] w-[190px] shrink-0 rounded-full" />
            <div className="w-full space-y-2">
              {Array.from({ length: 6 }).map((_, index) => (
                <div key={index} className="flex items-center gap-2">
                  <Skeleton className="h-2 w-2 rounded-full" />
                  <Skeleton className="h-3 flex-1" />
                  <Skeleton className="h-3 w-16" />
                </div>
              ))}
            </div>
          </div>
        </div>
        <SkeletonTableCard
          columns={4}
          rows={5}
          title={false}
          className="border border-slate-200 p-5 shadow-none"
        />
      </div>
    </SkeletonStatus>
  )
}
