"use client"

import * as React from "react"
import { usePathname, useRouter } from "next/navigation"
import { ThemeProvider } from "@/components/theme-provider"
import {
  SidebarProvider,
  SidebarInset,
  SidebarTrigger,
} from "@/components/ui/sidebar"
import { TooltipProvider } from "@/components/ui/tooltip"
import { AppSidebar } from "@/components/app-sidebar"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { avatarImageUrl } from "@/lib/cloudinary-image"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Shield, User, LogOut, ShieldAlert, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Toaster } from "@/components/ui/toaster"
import { ImageUploader } from "@/components/image-uploader"
import {
  clearAuthSession,
  getStoredUser,
  isUserSuperAdmin,
  logout,
  purgeLegacyClientTokens,
  updateStoredUser,
} from "@/lib/auth"
import { apiFetch, ensureSession, getEndpoint } from "@/lib/api"
import { featureForPath, firstAccessibleRoute, userCan } from "@/lib/permissions"

const routeTitleMap: Record<string, string> = {
  "/dashboard": "Dashboard",
  "/analytics/targets": "Target Vs Achievement",
  "/analytics/territories": "Territory Sales Breakdown",
  "/field-force/visit-logs": "Doctor Visit Logs",
  "/field-force/zones": "MIO Zone Allocation",
  "/doctors/database": "Doctors List",
  "/inventory/ledger": "Stock Inventory",
  "/inventory/adjustments": "Stock Adjustments",
  "/procurement/orders": "Wholesale Purchase Orders",
  "/procurement/suppliers": "Supplier Details",
  "/logistics/orders": "Sales Orders",
  "/sales/clients": "Pharmacy Clients",
  "/finance/overview": "Treasury Overview",
  "/finance/profit-loss": "Profit & Loss",
  "/finance/bank-ledger": "Bank Accounts Ledger",
  "/finance/collections": "Delivery Cash Collections",
  "/finance/expenses": "Expenses",
  "/finance/payments": "Expenses",
  "/finance/supplier-payments": "Supplier Payments",
  "/hr/staff-directory": "Staff Directory & Roles",
  "/hr/salary": "Salary",
  "/settings/rbac": "Role Permissions (RBAC)",
  "/settings/audit-logs": "Audit Logs (21 CFR Compliant)",
}

function getPageTitle(pathname: string): string {
  if (routeTitleMap[pathname]) return routeTitleMap[pathname]
  for (const [route, title] of Object.entries(routeTitleMap)) {
    if (pathname.startsWith(route)) return title
  }
  const segments = pathname.split("/").filter(Boolean)
  if (segments.length === 0) return "Dashboard"
  const last = segments[segments.length - 1]
  return last.charAt(0).toUpperCase() + last.slice(1).replace(/-/g, " ")
}

export function AppShell({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  const pathname = usePathname()
  const router = useRouter()
  const [mounted, setMounted] = React.useState(false)
  const [authorized, setAuthorized] = React.useState(false)

  // User Session State — filled from GET /api/auth/me, never from defaults.
  const [userData, setUserData] = React.useState({
    name: "",
    email: "",
    role: "",
    roleName: "",
    isSuperAdmin: false,
    territory: "",
    avatar: "",
    permissions: [] as any[],
  })

  // Modal Dialog states
  const [isAccountOpen, setIsAccountOpen] = React.useState(false)
  const [isPrivilegesOpen, setIsPrivilegesOpen] = React.useState(false)
  const [editName, setEditName] = React.useState("")
  const [editAvatar, setEditAvatar] = React.useState("")
  const [isSavingProfile, setIsSavingProfile] = React.useState(false)
  const [isUploadingImage, setIsUploadingImage] = React.useState(false)
  const [isRevokingSessions, setIsRevokingSessions] = React.useState(false)

  const isLoginPage = pathname === "/login"

  React.useEffect(() => {
    let cancelled = false
    setMounted(true)

    // Remove the retired session flags and any JS-readable token left by an
    // older build. HttpOnly session cookies are unaffected by this cleanup.
    purgeLegacyClientTokens()

    if (isLoginPage) return

    const finish = (storedUser: ReturnType<typeof getStoredUser>) => {
      if (cancelled || !storedUser) return
      setUserData({
        name: storedUser.name || "",
        email: storedUser.email || "",
        role: storedUser.role || "",
        roleName: storedUser.roleName || storedUser.role || "",
        isSuperAdmin: storedUser.isSuperAdmin === true || storedUser.role === "SUPER_ADMIN",
        territory: storedUser.territory || "",
        avatar: storedUser.avatar || "",
        permissions: storedUser.permissions || [],
      })
      setEditName(storedUser.name || "")
      setEditAvatar(storedUser.avatar || "")
      setAuthorized(true)
    }

    const goToLogin = () => {
      if (cancelled) return
      clearAuthSession()
      const from = `${window.location.pathname}${window.location.search}`
      const params = new URLSearchParams({ expired: "1" })
      if (from.startsWith("/") && !from.startsWith("/login")) {
        params.set("from", from)
      }
      window.location.replace(`/login?${params.toString()}`)
    }

    // Optimistically render the cached profile, then always revalidate against
    // the API. The API owns the session; `/auth/me` renews an expired access
    // cookie transparently when the refresh cookie is still valid.
    const storedUser = getStoredUser()
    if (storedUser) finish(storedUser)

    let timer: number | undefined
    const check = async () => {
      try {
        const user = await ensureSession()
        if (cancelled) return
        if (!user) return goToLogin()
        finish(user)
      } catch {
        if (!cancelled) timer = window.setTimeout(check, 5000)
      }
    }
    void check()
    return () => {
      window.clearTimeout(timer)
      cancelled = true
    }
  }, [pathname, isLoginPage])

  // Keep the header avatar/name in sync when any component updates the stored
  // session user (for example after a profile picture is persisted).
  React.useEffect(() => {
    const syncStoredProfile = () => {
      const stored = getStoredUser()
      if (!stored) return
      setUserData((current) => ({
        ...current,
        name: stored.name || current.name,
        avatar: stored.avatar || "",
      }))
    }

    window.addEventListener("ak-user-updated", syncStoredProfile)
    return () => window.removeEventListener("ak-user-updated", syncStoredProfile)
  }, [])

  // Dynamic browser tab title
  React.useEffect(() => {
    const pageName = getPageTitle(pathname)
    document.title = `AK-Pharma | ${pageName}`
  }, [pathname])

  const permissionUser = React.useMemo(
    () => ({
      id: "",
      name: userData.name,
      email: userData.email,
      role: userData.role,
      roleName: userData.roleName,
      isSuperAdmin: userData.isSuperAdmin,
      permissions: userData.permissions,
    }),
    [
      userData.name,
      userData.email,
      userData.role,
      userData.roleName,
      userData.isSuperAdmin,
      userData.permissions,
    ]
  )

  const isCurrentPageAllowed = React.useMemo(() => {
    if (pathname === "/login" || pathname === "/") return true
    const feature = featureForPath(pathname)
    if (!feature) return true
    return userCan(permissionUser, feature, "view")
  }, [pathname, permissionUser])

  const fallbackRoute = React.useMemo(
    () => firstAccessibleRoute(permissionUser),
    [permissionUser]
  )

  // Only rows that actually grant an action belong under "Granted Module
  // Access"; overview-only rows (e.g. Dashboard read=false) are not access.
  const grantedPermissions = React.useMemo(
    () =>
      (permissionUser.permissions || []).filter((p: any) =>
        Boolean(p.read || p.create || p.edit || p.delete || p.specialGranted)
      ),
    [permissionUser.permissions]
  )

  // A role without Dashboard access should never sit on the 403 screen: send it
  // to the first module it can open instead.
  React.useEffect(() => {
    if (!authorized || isLoginPage || pathname === "/") return
    if (isCurrentPageAllowed) return
    if (!fallbackRoute || fallbackRoute === pathname) return
    router.replace(fallbackRoute)
  }, [
    authorized,
    isLoginPage,
    pathname,
    isCurrentPageAllowed,
    fallbackRoute,
    router,
  ])

  const handleLogout = () => {
    logout()
  }

  const handleRevokeOtherSessions = async () => {
    if (isRevokingSessions) return
    setIsRevokingSessions(true)
    const toastId = toast.loading("Revoking other sessions...")

    try {
      const res = await apiFetch(getEndpoint("/auth/sessions/revoke-all"), {
        method: "POST",
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) {
        throw new Error(json?.message || "Unable to revoke sessions.")
      }
      toast.success(
        `${json?.data?.revoked ?? 0} other session(s) signed out.`,
        { id: toastId }
      )
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Unable to revoke sessions.",
        { id: toastId }
      )
    } finally {
      setIsRevokingSessions(false)
    }
  }

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isSavingProfile) return

    const name = editName.trim()
    if (!name) {
      toast.error("Full name is required.")
      return
    }

    setIsSavingProfile(true)
    const toastId = toast.loading("Saving profile...")

    try {
      const res = await apiFetch(getEndpoint("/auth/profile"), {
        method: "PATCH",
        body: JSON.stringify({ name }),
      })
      const json = await res.json().catch(() => null)

      if (!res.ok) {
        throw new Error(json?.message || "Unable to save your profile.")
      }

      const updatedUser = json?.data?.user
      if (!updatedUser) {
        throw new Error("The server returned an unexpected profile response.")
      }

      updateStoredUser(updatedUser)
      setUserData((current) => ({
        ...current,
        name: updatedUser.name || name,
        email: updatedUser.email || current.email,
        role: updatedUser.role || current.role,
        roleName: updatedUser.roleName || current.roleName,
        territory: updatedUser.territory || current.territory,
        avatar: updatedUser.avatar || "",
        permissions: updatedUser.permissions || current.permissions,
      }))
      setEditName(updatedUser.name || name)
      setEditAvatar(updatedUser.avatar || "")
      setIsAccountOpen(false)
      toast.success("Profile updated", { id: toastId })
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Unable to save your profile.",
        { id: toastId }
      )
    } finally {
      setIsSavingProfile(false)
    }
  }

  const handleProfilePictureUploaded = React.useCallback(
    async (avatarUrl: string) => {
      const res = await apiFetch(getEndpoint("/auth/profile"), {
        method: "PATCH",
        body: JSON.stringify({ avatar: avatarUrl }),
      })
      const json = await res.json().catch(() => null)

      if (!res.ok) {
        throw new Error(json?.message || "Unable to save your profile picture.")
      }

      const updatedUser = json?.data?.user
      if (!updatedUser) {
        throw new Error("The server returned an unexpected profile response.")
      }

      updateStoredUser(updatedUser)
      setUserData((current) => ({
        ...current,
        name: updatedUser.name || current.name,
        email: updatedUser.email || current.email,
        role: updatedUser.role || current.role,
        roleName: updatedUser.roleName || current.roleName,
        territory: updatedUser.territory || current.territory,
        avatar: updatedUser.avatar || "",
        permissions: updatedUser.permissions || current.permissions,
      }))
      setEditAvatar(updatedUser.avatar || "")
    },
    []
  )

  const handleImageBusyChange = React.useCallback((busy: boolean) => {
    setIsUploadingImage(busy)
  }, [])

  // Prevent server-client hydration tree mismatches
  if (!mounted) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-white font-mono text-xs text-slate-400">
        Loading...
      </div>
    )
  }

  if (isLoginPage) {
    return <>{children}</>
  }

  if (!authorized) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 font-mono text-xs text-slate-400">
        Checking your session. If the network is unavailable, this will retry automatically.
      </div>
    )
  }

  return (
    <ThemeProvider
          attribute="class"
          defaultTheme="light"
          forcedTheme="light"
          enableSystem={false}
          disableTransitionOnChange
        >
          <Toaster position="top-right" richColors closeButton />
          <TooltipProvider delayDuration={0}>
            <SidebarProvider
              defaultOpen={true}
              style={
                {
                  "--sidebar-width": "19rem",
                  "--sidebar-width-icon": "3.5rem",
                } as React.CSSProperties
              }
            >
              <AppSidebar />
              <SidebarInset className="min-w-0 bg-[#FDFDFD]">
                <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between gap-2 border-b border-slate-200/80 bg-white px-4 sm:px-6">
                  <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
                    <SidebarTrigger className="-ml-1 shrink-0 text-slate-600 hover:bg-slate-100 hover:text-slate-900" />
                    <span className="min-w-0 truncate text-sm font-semibold text-slate-900">
                      {getPageTitle(pathname)}
                    </span>
                  </div>

                  {/* Profile Dropdown Menu */}
                  <div className="flex items-center gap-2.5">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button
                          aria-label="Open account menu"
                          className="flex max-w-full cursor-pointer items-center gap-2.5 rounded-lg p-1 transition-colors outline-none hover:bg-slate-100"
                        >
                          <Avatar className="h-8 w-8 shrink-0 rounded-lg border border-slate-200">
                            {userData.avatar ? (
                              <AvatarImage
                                src={avatarImageUrl(userData.avatar, 96)}
                                alt={userData.name}
                              />
                            ) : null}
                            <AvatarFallback className="rounded-lg bg-indigo-600 text-xs font-semibold text-white">
                              {userData.name.slice(0, 2).toUpperCase()}
                            </AvatarFallback>
                          </Avatar>
                          <div className="hidden min-w-0 text-left leading-none md:grid">
                            <span className="max-w-[9rem] truncate text-xs font-bold text-slate-900">
                              {userData.name}
                            </span>
                            <span className="mt-1 max-w-[9rem] truncate text-[10px] text-slate-500">
                              {userData.roleName}
                            </span>
                          </div>
                        </button>
                      </DropdownMenuTrigger>

                      <DropdownMenuContent
                        align="end"
                        className="w-56 rounded-xl border border-slate-200 bg-white p-1.5 text-xs shadow-lg [--accent-foreground:var(--color-slate-700)]"
                      >
                        <DropdownMenuLabel className="px-2 py-1.5 font-normal">
                          <div className="flex flex-col space-y-1">
                            <p className="text-xs font-bold text-slate-900">
                              {userData.name}
                            </p>
                            <p className="truncate font-mono text-[10px] text-slate-500">
                              {userData.email}
                            </p>
                          </div>
                        </DropdownMenuLabel>
                        <DropdownMenuSeparator className="my-1 bg-slate-100" />

                        <DropdownMenuItem
                          onClick={() => {
                            setEditName(userData.name)
                            setEditAvatar(userData.avatar || "")
                            setIsAccountOpen(true)
                          }}
                          className="cursor-pointer gap-2 rounded-lg py-2 text-slate-700 focus:bg-slate-50"
                        >
                          <User className="h-4 w-4 text-slate-500" />
                          <span>Account Overview</span>
                        </DropdownMenuItem>

                        <DropdownMenuItem
                          onClick={() => setIsPrivilegesOpen(true)}
                          className="cursor-pointer gap-2 rounded-lg py-2 text-slate-700 focus:bg-slate-50"
                        >
                          <Shield className="h-4 w-4 text-[#0090FF]" />
                          <span>Role Privileges</span>
                        </DropdownMenuItem>

                        <DropdownMenuSeparator className="my-1 bg-slate-100" />

                        <DropdownMenuItem
                          onClick={handleLogout}
                          className="cursor-pointer gap-2 rounded-lg py-2 font-semibold text-rose-600 [--accent-foreground:var(--color-rose-600)] focus:bg-rose-50 focus:text-rose-600"
                        >
                          <LogOut className="h-4 w-4" />
                          <span>Log out</span>
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </header>

                <main className="flex-1 p-4 sm:p-6 md:p-8">
                  {isCurrentPageAllowed ? (
                    children
                  ) : fallbackRoute && fallbackRoute !== pathname ? (
                    <div className="flex min-h-[50vh] flex-col items-center justify-center gap-3 text-xs font-medium text-slate-500">
                      <Loader2 className="h-5 w-5 animate-spin text-[#0090FF]" />
                      Redirecting to your assigned module...
                    </div>
                  ) : (
                    <div className="mx-auto flex min-h-[60vh] max-w-[620px] flex-col items-center justify-center p-0 text-center sm:p-6">
                      <div className="w-full rounded-2xl border border-rose-200 bg-rose-50/40 p-5 shadow-xs sm:p-8">
                        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-100 text-rose-600 ring-6 ring-rose-50">
                          <ShieldAlert className="h-7 w-7" />
                        </div>
                        <Badge
                          variant="outline"
                          className="mt-5 border-rose-300 bg-white px-3 py-1 text-xs font-bold text-rose-700 uppercase"
                        >
                          Access Denied • 403 Forbidden
                        </Badge>
                        <h2 className="mt-4 text-lg font-black tracking-tight text-slate-900 sm:text-xl">
                          Module Access Restricted: {getPageTitle(pathname)}
                        </h2>
                        <p className="mt-2.5 text-xs leading-relaxed text-slate-600">
                          Your assigned corporate operational role (
                          <strong className="text-rose-600">{userData.roleName}</strong>)
                          has no module access. Please contact the Super Administrator to
                          update your permissions in the RBAC security control matrix.
                        </p>
                        <div className="mt-6 flex items-center justify-center">
                          <Button
                            onClick={handleLogout}
                            className="h-8 gap-2 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800"
                          >
                            <LogOut className="h-3.5 w-3.5" />
                            Sign out
                          </Button>
                        </div>
                      </div>
                    </div>
                  )}
                </main>
              </SidebarInset>
            </SidebarProvider>
          </TooltipProvider>

          {/* 1. Account Overview & Profile Picture Upload Dialog */}
          <Dialog open={isAccountOpen} onOpenChange={setIsAccountOpen}>
            <DialogContent className="rounded-2xl bg-white p-4 sm:max-w-[420px] sm:p-6">
              <DialogHeader>
                <DialogTitle className="text-base font-bold text-slate-900">
                  Account Overview
                </DialogTitle>
                <DialogDescription className="text-xs text-slate-500">
                  Manage your personal identity, profile picture, and assigned
                  territory.
                </DialogDescription>
              </DialogHeader>

              <form
                onSubmit={handleSaveProfile}
                className="space-y-4 py-2 text-xs"
              >
                <ImageUploader
                  value={editAvatar}
                  name={editName}
                  variant="avatar"
                  resource="profile"
                  buttonLabel="Upload profile picture"
                  changeButtonLabel="Change profile picture"
                  uploadingMessage="Uploading profile picture..."
                  savingMessage="Saving profile picture..."
                  successMessage="Profile picture updated"
                  description="JPG, PNG or WebP · max 5 MB"
                  onUploaded={handleProfilePictureUploaded}
                  onBusyChange={handleImageBusyChange}
                />

                <div className="space-y-1">
                  <Label className="font-semibold text-slate-700">
                    Full Name
                  </Label>
                  <Input
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    required
                    className="h-8 text-xs font-semibold"
                  />
                </div>

                <div className="space-y-1">
                  <Label className="font-semibold text-slate-700">
                    Email Address (Login)
                  </Label>
                  <Input
                    value={userData.email}
                    disabled
                    className="h-8 bg-slate-50 font-mono text-xs text-slate-500"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label className="font-semibold text-slate-700">
                      Security Role
                    </Label>
                    <Input
                      value={userData.roleName}
                      disabled
                      className="h-8 bg-slate-50 text-xs font-medium text-slate-500"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="font-semibold text-slate-700">
                      Territory Station
                    </Label>
                    <Input
                      value={userData.territory}
                      disabled
                      className="h-8 bg-slate-50 text-xs text-slate-500"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 p-2.5">
                  <div>
                    <span className="block text-[11px] font-semibold text-slate-700">
                      Other devices
                    </span>
                    <span className="text-[10px] text-slate-500">
                      Sign out every other browser using your account.
                    </span>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleRevokeOtherSessions}
                    disabled={isRevokingSessions}
                    className="h-7 text-[11px]"
                  >
                    {isRevokingSessions ? "Revoking..." : "Sign out others"}
                  </Button>
                </div>

                <DialogFooter className="pt-3">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setIsAccountOpen(false)}
                    disabled={isSavingProfile}
                    className="h-8 text-xs"
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    disabled={isSavingProfile || isUploadingImage}
                    className="h-8 bg-[#0090FF] text-xs text-white hover:bg-[#0080e5]"
                  >
                    {isSavingProfile
                      ? "Saving..."
                      : isUploadingImage
                        ? "Uploading image..."
                        : "Save Changes"}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>

          {/* 2. Role Privileges Dialog */}
          <Dialog open={isPrivilegesOpen} onOpenChange={setIsPrivilegesOpen}>
            <DialogContent className="rounded-2xl bg-white p-4 sm:max-w-[540px] sm:p-6">
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-base font-bold text-slate-900">
                  <Shield className="h-4 w-4 text-[#0090FF]" />
                  Active Role Privileges & Scope
                </DialogTitle>
                <DialogDescription className="text-xs text-slate-500">
                  Your current security clearance level and granted module
                  privileges.
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-3 py-3 text-xs">
                <div className="flex items-center justify-between rounded-xl border border-blue-100 bg-blue-50/60 p-3">
                  <div>
                    <span className="block text-[10px] font-bold text-[#0090FF] uppercase">
                      Assigned Clearance
                    </span>
                    <strong className="mt-0.5 block text-sm font-bold text-slate-900">
                      {userData.roleName}
                    </strong>
                  </div>
                  <Badge className="bg-[#0090FF] text-[10px] text-white">
                    Verified Session
                  </Badge>
                </div>

                <div className="space-y-2">
                  <span className="block px-1 text-[11px] font-bold tracking-wider text-slate-400 uppercase">
                    Granted Module Access
                  </span>

                  <div className="max-h-[240px] space-y-1.5 overflow-y-auto pr-1">
                    {isUserSuperAdmin(permissionUser) && grantedPermissions.length === 0 ? (
                      <div className="rounded-lg bg-slate-50 p-4 text-center text-slate-400">
                        Full Super Administrator clearance active. All
                        operational modules unlocked.
                      </div>
                    ) : grantedPermissions.length === 0 ? (
                      <div className="rounded-lg bg-slate-50 p-4 text-center text-slate-400">
                        No module access assigned yet. Contact your Super
                        Administrator.
                      </div>
                    ) : (
                      grantedPermissions.map((p: any, i: number) => (
                        <div
                          key={i}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50 p-2.5"
                        >
                          <div>
                            <span className="block font-bold text-slate-900">
                              {p.module}
                            </span>
                            <span className="text-[10px] text-slate-400">
                              {p.category} Scope
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            {p.read && (
                              <Badge
                                variant="outline"
                                className="border-emerald-200 bg-emerald-50 text-[9px] text-emerald-700"
                              >
                                Read
                              </Badge>
                            )}
                            {p.create && (
                              <Badge
                                variant="outline"
                                className="border-blue-200 bg-blue-50 text-[9px] text-blue-700"
                              >
                                Create
                              </Badge>
                            )}
                            {p.edit && (
                              <Badge
                                variant="outline"
                                className="border-amber-200 bg-amber-50 text-[9px] text-amber-700"
                              >
                                Edit
                              </Badge>
                            )}
                            {p.delete && (
                              <Badge
                                variant="outline"
                                className="border-rose-200 bg-rose-50 text-[9px] text-rose-700"
                              >
                                Delete
                              </Badge>
                            )}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>

              <DialogFooter>
                <Button
                  onClick={() => setIsPrivilegesOpen(false)}
                  className="h-8 bg-slate-900 text-xs text-white"
                >
                  Close
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
    </ThemeProvider>
  )
}
