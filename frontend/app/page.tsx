"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { getStoredUser, isAuthenticated, clearAuthSession } from "@/lib/auth"
import { refreshSession } from "@/lib/api"
import { firstAccessibleRoute } from "@/lib/permissions"

/**
 * Session landing resolver. `ak_session` only proves a session flag exists; the
 * cached profile carries the permission matrix, so the first permitted module
 * is chosen here instead of hardcoding `/dashboard`.
 */
export default function RootPage() {
  const router = useRouter()

  React.useEffect(() => {
    let cancelled = false

    const resolve = async () => {
      if (!isAuthenticated()) {
        router.replace("/login")
        return
      }

      const storedUser = getStoredUser()
      if (storedUser) {
        router.replace(firstAccessibleRoute(storedUser) ?? "/dashboard")
        return
      }

      // The flag can outlive localStorage (another tab or a cleared store).
      // Exchange the HttpOnly refresh cookie for the profile before routing.
      const refreshed = await refreshSession().catch(() => false)
      if (cancelled) return

      const restoredUser = getStoredUser()
      if (refreshed && restoredUser) {
        router.replace(firstAccessibleRoute(restoredUser) ?? "/dashboard")
      } else {
        // Clear the stale session flag first; otherwise /login sees it and
        // bounces back here, creating a redirect loop.
        clearAuthSession()
        router.replace("/login")
      }
    }

    void resolve()
    return () => {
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
