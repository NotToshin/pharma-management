"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { clearAuthSession } from "@/lib/auth"
import { ensureSession } from "@/lib/api"
import { firstAccessibleRoute } from "@/lib/permissions"

/**
 * Session landing resolver. The API (`GET /api/auth/me`) is the authority; a
 * cached profile is only a fast path. The first permitted module is chosen here
 * instead of hardcoding `/dashboard`.
 */
export default function RootPage() {
  const router = useRouter()

  React.useEffect(() => {
    let cancelled = false
    let timer: number | undefined

    const resolve = async () => {
      const user = await ensureSession().catch(() => undefined)
      if (user === undefined) {
        if (!cancelled) timer = window.setTimeout(resolve, 5000)
        return
      }
      if (cancelled) return

      if (!user) {
        clearAuthSession()
        router.replace("/login")
        return
      }

      router.replace(firstAccessibleRoute(user) ?? "/dashboard")
    }

    void resolve()
    return () => {
      window.clearTimeout(timer)
      cancelled = true
    }
  }, [router])

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-950 text-white">
      <div className="mb-3 h-6 w-6 animate-spin rounded-full border-2 border-[#0090FF] border-t-transparent" />
      <p className="font-mono text-xs tracking-wider text-slate-400 uppercase">
        Verifying Security Session...
      </p>
    </div>
  )
}
