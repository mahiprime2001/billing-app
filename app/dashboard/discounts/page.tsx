"use client"

import { API_BASE } from "@/lib/api-base"
import { readCache, writeCache } from "@/lib/api-cache"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { formatDisplayDate, formatDisplayDateTime } from "@/app/utils/formatDate"
import DashboardLayout from "@/components/dashboard-layout"
import DiscountRules from "@/components/discount-rules"
import DiscountLabels from "@/components/discount-labels"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Badge } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
import { Calendar, CheckCircle, Clock, FileText, History as HistoryIcon, Percent, Printer, Search, Tag, Trash2, User, XCircle } from "lucide-react"
import { Input } from "@/components/ui/input"

type DiscountStatus = "pending" | "approved" | "rejected"

type DiscountRequest = {
  s_no?: number
  discount_id?: string
  user_id?: string
  discount?: number
  discount_amount?: number
  bill_id?: string
  status?: DiscountStatus
  created_at?: string
  updated_at?: string
  discountId?: string
  userId?: string
  userName?: string
  discountAmount?: number
  billId?: string
  createdAt?: string
  updatedAt?: string
  approved_by?: string
  approvedBy?: string
  approvedByName?: string
}

type UserInfo = {
  id?: string
  user_id?: string
  name?: string
  fullName?: string
  full_name?: string
}

// Polling constants
const PENDING_POLL_INTERVAL = 30_000   // 30s for pending view
const MAX_POLL_INTERVAL = 120_000      // 2min max backoff
const BACKOFF_MULTIPLIER = 2
const USERS_REFRESH_INTERVAL = 300_000 // 5min — users list rarely changes
const DISCOUNTS_FETCH_LIMIT = 500
// Stable cache key -- the actual request URL includes a `t=${Date.now()}`
// cache-buster that would otherwise make every call a unique cache key.
const DISCOUNTS_CACHE_KEY = `/api/discounts?mode=merged&limit=${DISCOUNTS_FETCH_LIMIT}`

// Per-bill discount requests: a cashier asks, an admin approves or declines.
function DiscountRequests() {
  const [requests, setRequests] = useState<DiscountRequest[]>([])
  const [userNameById, setUserNameById] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [adminUser, setAdminUser] = useState<{ id?: string; userId?: string; name?: string }>({})
  const [selectedDiscountIds, setSelectedDiscountIds] = useState<string[]>([])
  const [isOfflineFallback, setIsOfflineFallback] = useState(false)
  const [search, setSearch] = useState("")

  // Polling refs
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pollIntervalRef = useRef(PENDING_POLL_INTERVAL)
  const consecutiveErrorsRef = useRef(0)
  const inFlightRef = useRef(false)
  const abortControllerRef = useRef<AbortController | null>(null)
  const usersTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Schedule next discount poll
  const scheduleNextPoll = useCallback(() => {
    if (pollTimerRef.current) clearTimeout(pollTimerRef.current)
    pollTimerRef.current = setTimeout(() => {
      if (document.visibilityState === "visible") {
        loadDiscounts(false)
      } else {
        scheduleNextPoll()
      }
    }, pollIntervalRef.current)
  }, [])

  useEffect(() => {
    const storedAdmin = localStorage.getItem("adminUser")
    if (storedAdmin) {
      try {
        setAdminUser(JSON.parse(storedAdmin))
      } catch {
        // ignore parse errors and continue without admin context
      }
    }

    // Instant paint from cache (if any) while the real fetch is in flight
    // below, so revisiting this page doesn't sit on a blank spinner --
    // loadDiscounts() overwrites this with live data moments later either way.
    readCache<DiscountRequest[]>(DISCOUNTS_CACHE_KEY).then((cached) => {
      if (cached) {
        setRequests(Array.isArray(cached.data) ? cached.data : [])
        setLoading(false)
      }
    })

    // Initial loads
    loadDiscounts()
    loadUsers()

    // Users: refresh every 5min instead of every 5s
    usersTimerRef.current = setInterval(loadUsers, USERS_REFRESH_INTERVAL)

    // Pause/resume polling on tab visibility
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        loadDiscounts(false)
      }
    }
    document.addEventListener("visibilitychange", handleVisibilityChange)

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange)
      if (pollTimerRef.current) clearTimeout(pollTimerRef.current)
      if (usersTimerRef.current) clearInterval(usersTimerRef.current)
      abortControllerRef.current?.abort()
      // The aborted request never gets to clear this itself. Left set, the next mount's first load (React's
      // dev double-mount, or going back to this tab) was skipped as "already loading" and the list spun forever.
      inFlightRef.current = false
    }
  }, [])

  const loadDiscounts = useCallback(async (showLoading = true) => {
    // Deduplicate concurrent fetches
    if (inFlightRef.current) return
    inFlightRef.current = true

    abortControllerRef.current?.abort()
    const controller = new AbortController()
    abortControllerRef.current = controller
    const signal = controller.signal

    if (showLoading) {
      setLoading(true)
    }
    setError(null)
    try {
      const mergedUrl = `${API_BASE}/api/discounts?mode=merged&limit=${DISCOUNTS_FETCH_LIMIT}&t=${Date.now()}`
      let response = await fetch(mergedUrl, { cache: "no-store", signal })
      if (!response.ok) {
        const localUrl = `${API_BASE}/api/discounts/local?limit=${DISCOUNTS_FETCH_LIMIT}&t=${Date.now()}`
        response = await fetch(localUrl, { cache: "no-store", signal })
      }
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`)
      }
      const data: DiscountRequest[] = await response.json()
      setRequests(Array.isArray(data) ? data : [])
      setIsOfflineFallback(false)
      void writeCache(DISCOUNTS_CACHE_KEY, data)

      // Reset backoff on success
      consecutiveErrorsRef.current = 0
      pollIntervalRef.current = PENDING_POLL_INTERVAL
    } catch (err) {
      if (signal.aborted) return
      console.error("Error loading discounts:", err)

      // Genuinely offline -- both the merged and /local endpoints need a
      // live connection on siri-api. Fall back to the last cached response
      // instead of leaving the (possibly empty) list up with just an error.
      const cached = await readCache<DiscountRequest[]>(DISCOUNTS_CACHE_KEY)
      if (cached) {
        setRequests(Array.isArray(cached.data) ? cached.data : [])
        setIsOfflineFallback(true)
        setError(null)
      } else {
        setError("Failed to load discounts. Please try again later.")
      }

      // Exponential backoff on error: 30s -> 60s -> 120s
      consecutiveErrorsRef.current += 1
      pollIntervalRef.current = Math.min(
        PENDING_POLL_INTERVAL * Math.pow(BACKOFF_MULTIPLIER, consecutiveErrorsRef.current),
        MAX_POLL_INTERVAL,
      )
    } finally {
      // Only the newest request may release the "already loading" flag (an older, aborted one must not
      // release a newer one's), and only a request that was not aborted may touch the screen.
      if (abortControllerRef.current === controller) inFlightRef.current = false
      if (!signal.aborted) {
        setLoading(false)
        scheduleNextPoll()
      }
    }
  }, [scheduleNextPoll])

  const loadUsers = async () => {
    try {
      const response = await fetch(`${API_BASE}/api/users?t=${Date.now()}`, {
        cache: "no-store",
      })
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`)
      }
      const data: UserInfo[] = await response.json()
      const userMap = (Array.isArray(data) ? data : []).reduce<Record<string, string>>((acc, user) => {
        const userId = user.id || user.user_id
        const userName = user.name || user.fullName || user.full_name
        if (userId && userName) {
          acc[userId] = userName
        }
        return acc
      }, {})
      setUserNameById(userMap)
    } catch (err) {
      console.error("Error loading users:", err)
      setUserNameById({})
    }
  }

  const formatDate = (value: string) => formatDisplayDate(value)
  const formatTime = (value: string) =>
    new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })

  // Search box: bill, discount ID, or who asked (name or user ID)
  const searchedRequests = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return requests
    return requests.filter((item) => {
      const userId = item.userId || item.user_id || ""
      return [
        item.billId, item.bill_id, item.discountId, item.discount_id, userId,
        userNameById[userId], item.userName, (item as any).user_name,
      ].some((v) => String(v ?? "").toLowerCase().includes(q))
    })
  }, [requests, search, userNameById])
  const pendingRequests = useMemo(
    () => searchedRequests.filter((item) => (item.status || "").toLowerCase() === "pending"),
    [searchedRequests],
  )
  const approvedRequests = useMemo(
    () => searchedRequests.filter((item) => (item.status || "").toLowerCase() === "approved"),
    [searchedRequests],
  )

  const getDiscountId = (item: DiscountRequest) => item.discountId || item.discount_id || ""
  const getBillId = (item: DiscountRequest) => item.billId || item.bill_id || "-"
  const getUserName = (item: DiscountRequest) =>
    item.userName || (item as any).user_name || item.userId || item.user_id || "-"
  const getUserId = (item: DiscountRequest) => item.userId || item.user_id || "-"
  const getUserDisplayName = (item: DiscountRequest) => {
    const userId = getUserId(item)
    return userNameById[userId] || getUserName(item) || "-"
  }
  const getDiscountPercent = (item: DiscountRequest) => item.discount ?? 0
  const getDiscountAmount = (item: DiscountRequest) =>
    item.discountAmount ?? item.discount_amount ?? 0
  const getCreatedAt = (item: DiscountRequest) => item.createdAt || item.created_at || new Date().toISOString()
  const getUpdatedAt = (item: DiscountRequest) => item.updatedAt || item.updated_at || new Date().toISOString()
  const getApprovedBy = (item: DiscountRequest) =>
    item.approvedByName ||
    (item as any).approved_by_name ||
    item.approvedBy ||
    item.approved_by ||
    "-"

  useEffect(() => {
    const validIds = new Set(requests.map((item) => getDiscountId(item)))
    setSelectedDiscountIds((prev) => prev.filter((id) => validIds.has(id)))
  }, [requests])

  const toggleDiscountSelection = (discountId: string, checked: boolean) => {
    if (!discountId) return
    setSelectedDiscountIds((prev) => {
      if (checked) {
        return prev.includes(discountId) ? prev : [...prev, discountId]
      }
      return prev.filter((id) => id !== discountId)
    })
  }

  const toggleSelectAll = (checked: boolean, list: DiscountRequest[]) => {
    const ids = list.map((item) => getDiscountId(item)).filter(Boolean)
    if (!ids.length) return
    setSelectedDiscountIds((prev) => {
      if (checked) {
        const merged = new Set([...prev, ...ids])
        return Array.from(merged)
      }
      return prev.filter((id) => !ids.includes(id))
    })
  }

  const deleteDiscounts = async (ids: string[]) => {
    const filteredIds = ids.filter(Boolean)
    if (filteredIds.length === 0) return

    const confirmMsg =
      filteredIds.length === 1
        ? `Delete discount ${filteredIds[0]} permanently?`
        : `Delete ${filteredIds.length} discounts permanently?`
    if (!confirm(confirmMsg)) return

    try {
      const endpoint =
        filteredIds.length === 1
          ? `/api/discounts/${filteredIds[0]}`
          : `/api/discounts/bulk-delete`

      const response = await fetch(`${API_BASE}${endpoint}`, {
        method: filteredIds.length === 1 ? "DELETE" : "POST",
        headers: filteredIds.length === 1 ? undefined : { "Content-Type": "application/json" },
        body: filteredIds.length === 1 ? undefined : JSON.stringify({ ids: filteredIds }),
      })

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`)
      }

      alert("Discount(s) deleted successfully.")
      setSelectedDiscountIds((prev) => prev.filter((id) => !filteredIds.includes(id)))
      loadDiscounts()
    } catch (err) {
      console.error("Error deleting discounts:", err)
      alert("Failed to delete discounts. Please try again.")
    }
  }

  const pendingSelectedIds = selectedDiscountIds.filter((id) =>
    pendingRequests.some((item) => getDiscountId(item) === id),
  )
  const approvedSelectedIds = selectedDiscountIds.filter((id) =>
    approvedRequests.some((item) => getDiscountId(item) === id),
  )

  const pendingSelectAllChecked =
    pendingRequests.length > 0 &&
    pendingRequests.every((item) => selectedDiscountIds.includes(getDiscountId(item)))
  const pendingSelectSome =
    !pendingSelectAllChecked &&
    pendingRequests.some((item) => selectedDiscountIds.includes(getDiscountId(item)))

  const approvedSelectAllChecked =
    approvedRequests.length > 0 &&
    approvedRequests.every((item) => selectedDiscountIds.includes(getDiscountId(item)))
  const approvedSelectSome =
    !approvedSelectAllChecked &&
    approvedRequests.some((item) => selectedDiscountIds.includes(getDiscountId(item)))

  const handleDecision = async (requestId: string, status: "approved" | "rejected") => {
    if (!confirm(`Are you sure you want to ${status} this discount request?`)) {
      return
    }
    try {
      const response = await fetch(
        `${API_BASE}/api/discounts/${requestId}/status`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            status,
            approved_by: status === "approved" ? adminUser?.id || adminUser?.userId || null : null,
          }),
        },
      )
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`)
      }
      alert(`Discount request ${status} successfully!`)
      loadDiscounts()
    } catch (err) {
      console.error(`Error updating discount status to ${status}:`, err)
      alert(`Failed to update discount status to ${status}. Please try again.`)
    }
  }

  return (
    <>
      <div className="space-y-6">
        {isOfflineFallback && (
          <div className="rounded border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-800" aria-live="polite">
            Showing {requests.length.toLocaleString()} discount requests from the last sync — no connection right now.
          </div>
        )}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-muted-foreground">Approve or decline discount requests tied to invoices.</p>
          <div className="relative">
            <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search bill, discount or cashier..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-9 w-full pl-8 sm:w-64"
            />
          </div>
        </div>

        <Card>
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle className="flex items-center gap-2">
              <Clock className="h-5 w-5 text-yellow-600" />
              Requested Discounts
              <Badge variant="secondary" className="ml-2">
                {pendingRequests.length}
              </Badge>
            </CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => void loadDiscounts()}>
                Refresh
              </Button>
              <Button
                variant="destructive"
                size="sm"
                disabled={pendingSelectedIds.length === 0}
                onClick={() => deleteDiscounts(pendingSelectedIds)}
              >
                <Trash2 className="h-4 w-4 mr-1" />
                Delete Selected {pendingSelectedIds.length > 0 ? `(${pendingSelectedIds.length})` : ""}
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="text-center py-12 text-gray-500">
                <Clock className="h-12 w-12 mx-auto mb-4 text-gray-300 animate-spin" />
                <p>Loading discounts...</p>
              </div>
            ) : error ? (
              <div className="text-center py-12 text-gray-500">
                <XCircle className="h-12 w-12 mx-auto mb-4 text-red-400" />
                <p className="text-red-600">{error}</p>
                <Button onClick={() => void loadDiscounts()} className="mt-4">
                  Retry
                </Button>
              </div>
            ) : pendingRequests.length > 0 ? (
              <div className="rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-12">
                        <Checkbox
                          checked={pendingSelectAllChecked || (pendingSelectSome ? "indeterminate" : false)}
                          onCheckedChange={(checked) => toggleSelectAll(checked === true, pendingRequests)}
                          aria-label="Select all pending discounts"
                        />
                      </TableHead>
                      <TableHead>Request ID</TableHead>
                      <TableHead>Invoice</TableHead>
                      <TableHead>Requested By</TableHead>
                      <TableHead>Approved By</TableHead>
                      <TableHead>Discount</TableHead>
                      <TableHead>Requested On</TableHead>
                      <TableHead>Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {pendingRequests.map((item) => (
                      <TableRow key={getDiscountId(item)}>
                        <TableCell>
                          <Checkbox
                            checked={selectedDiscountIds.includes(getDiscountId(item))}
                            onCheckedChange={(checked) =>
                              toggleDiscountSelection(getDiscountId(item), checked === true)
                            }
                            aria-label={`Select discount ${getDiscountId(item)}`}
                          />
                        </TableCell>
                        <TableCell className="font-medium">{getDiscountId(item)}</TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <FileText className="h-4 w-4 text-blue-600" />
                            {getBillId(item)}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <User className="h-4 w-4 text-gray-500" />
                            {getUserDisplayName(item)}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <User className="h-4 w-4 text-gray-500" />
                            {getApprovedBy(item)}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2 font-semibold text-green-600">
                            <Percent className="h-4 w-4" />
                            {getDiscountPercent(item).toFixed(1)}% (Rs. {getDiscountAmount(item).toFixed(2)})
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2 text-sm text-gray-500">
                            <Calendar className="h-4 w-4" />
                            <div>
                              <div>{formatDate(getCreatedAt(item))}</div>
                              <div className="text-xs text-gray-400">{formatTime(getCreatedAt(item))}</div>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex gap-2">
                            <Button
                              size="sm"
                              variant="default"
                              onClick={() => handleDecision(getDiscountId(item), "approved")}
                              className="bg-green-600 hover:bg-green-700"
                            >
                              <CheckCircle className="h-4 w-4 mr-1" />
                              Approve
                            </Button>
                            <Button
                              size="sm"
                              variant="destructive"
                              onClick={() => handleDecision(getDiscountId(item), "rejected")}
                            >
                              <XCircle className="h-4 w-4 mr-1" />
                              Decline
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => deleteDiscounts([getDiscountId(item)])}
                            >
                              <Trash2 className="h-4 w-4 mr-1" />
                              Delete
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            ) : (
              <div className="text-center py-12 text-gray-500">
                <Clock className="h-12 w-12 mx-auto mb-4 text-gray-300" />
                <p>No pending discount requests.</p>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle className="flex items-center gap-2">
              <HistoryIcon className="h-5 w-5 text-blue-600" />
              Approved Discounts
              <Badge variant="secondary" className="ml-2">
                {approvedRequests.length}
              </Badge>
            </CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => void loadDiscounts()}>
                Refresh
              </Button>
              <Button
                variant="destructive"
                size="sm"
                disabled={approvedSelectedIds.length === 0}
                onClick={() => deleteDiscounts(approvedSelectedIds)}
              >
                <Trash2 className="h-4 w-4 mr-1" />
                Delete Selected {approvedSelectedIds.length > 0 ? `(${approvedSelectedIds.length})` : ""}
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="text-center py-12 text-gray-500">
                <Clock className="h-12 w-12 mx-auto mb-4 text-gray-300 animate-spin" />
                <p>Loading discounts...</p>
              </div>
            ) : error ? (
              <div className="text-center py-12 text-gray-500">
                <XCircle className="h-12 w-12 mx-auto mb-4 text-red-400" />
                <p className="text-red-600">{error}</p>
                <Button onClick={() => void loadDiscounts()} className="mt-4">
                  Retry
                </Button>
              </div>
            ) : approvedRequests.length > 0 ? (
              <div className="rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-12">
                        <Checkbox
                          checked={approvedSelectAllChecked || (approvedSelectSome ? "indeterminate" : false)}
                          onCheckedChange={(checked) => toggleSelectAll(checked === true, approvedRequests)}
                          aria-label="Select all approved discounts"
                        />
                      </TableHead>
                      <TableHead>Request ID</TableHead>
                      <TableHead>Invoice</TableHead>
                      <TableHead>Requested By</TableHead>
                      <TableHead>Discount</TableHead>
                      <TableHead>Approved By</TableHead>
                      <TableHead>Approved On</TableHead>
                      <TableHead>Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {approvedRequests.map((item) => (
                      <TableRow key={getDiscountId(item)}>
                        <TableCell>
                          <Checkbox
                            checked={selectedDiscountIds.includes(getDiscountId(item))}
                            onCheckedChange={(checked) =>
                              toggleDiscountSelection(getDiscountId(item), checked === true)
                            }
                            aria-label={`Select discount ${getDiscountId(item)}`}
                          />
                        </TableCell>
                        <TableCell className="font-medium">{getDiscountId(item)}</TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <FileText className="h-4 w-4 text-blue-600" />
                            {getBillId(item)}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <User className="h-4 w-4 text-gray-500" />
                            {getUserDisplayName(item)}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2 font-semibold text-green-600">
                            <Percent className="h-4 w-4" />
                            {getDiscountPercent(item).toFixed(1)}% (Rs. {getDiscountAmount(item).toFixed(2)})
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <User className="h-4 w-4 text-gray-500" />
                            {getApprovedBy(item)}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2 text-sm text-gray-500">
                            <Calendar className="h-4 w-4" />
                            <div>
                              <div>{formatDate(getUpdatedAt(item))}</div>
                              <div className="text-xs text-gray-400">{formatTime(getUpdatedAt(item))}</div>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => deleteDiscounts([getDiscountId(item)])}
                          >
                            <Trash2 className="h-4 w-4 mr-1" />
                            Delete
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            ) : (
              <div className="text-center py-12 text-gray-500">
                <HistoryIcon className="h-12 w-12 mx-auto mb-4 text-gray-300" />
                <p>No approved discounts yet.</p>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  )
}

export default function DiscountsPage() {
  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Discounts</h1>
          <p className="text-muted-foreground">
            Set price cuts for products in chosen stores, and review discount requests raised on invoices.
          </p>
        </div>

        <Tabs defaultValue="rules" className="space-y-5">
          <TabsList>
            <TabsTrigger value="rules">
              <Tag className="mr-1.5 h-4 w-4" /> Discount rules
            </TabsTrigger>
            <TabsTrigger value="labels">
              <Printer className="mr-1.5 h-4 w-4" /> Discount labels
            </TabsTrigger>
            <TabsTrigger value="requests">
              <Clock className="mr-1.5 h-4 w-4" /> Approval requests
            </TabsTrigger>
          </TabsList>
          <TabsContent value="rules">
            <DiscountRules />
          </TabsContent>
          <TabsContent value="labels">
            <DiscountLabels />
          </TabsContent>
          <TabsContent value="requests">
            <DiscountRequests />
          </TabsContent>
        </Tabs>
      </div>
    </DashboardLayout>
  )
}
