import { GlobalLoadingSpinner } from "@/components/ui/global-loading-spinner"

export default function ProfitLossLoading() {
  return (
    <div className="mx-auto max-w-[1360px] pb-12">
      <div className="rounded-2xl border border-slate-200 bg-white p-10">
        <GlobalLoadingSpinner message="Building profit and loss statement..." />
      </div>
    </div>
  )
}
