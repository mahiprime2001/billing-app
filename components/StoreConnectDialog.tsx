"use client"

/**
 * Stores page -> Connect. The session itself runs in a window of its own (lib/remote-window.ts). One PC ready to
 * connect: that window opens straight away, no dialog (`readyPc`). Otherwise this small dialog lists the store's
 * PCs to pick from, or says why none can be reached.
 */
import { useCallback, useEffect, useState } from "react"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Loader2, Monitor } from "lucide-react"
import { remoteApi, type RemoteDevice } from "@/hooks/useRemoteSession"
import { openRemoteWindow } from "@/lib/remote-window"

export function storePcs(devices: RemoteDevice[], storeId: string): RemoteDevice[] {
  const id = String(storeId || "").trim()
  return devices.filter((d) => String(d.store_id || "").trim() === id)
}

/** The store's only online PC, when it can take a session now (then Connect skips the dialog). */
export function readyPc(devices: RemoteDevice[] | null, storeId: string): RemoteDevice | null {
  if (!devices) return null
  const online = storePcs(devices, storeId).filter((d) => d.online)
  return online.length === 1 && !online[0].blocked && !online[0].session ? online[0] : null
}

/** Every billing PC, asked every `everyMs` (Stores page: online / offline per store). null until the first answer. */
export function useRemoteDevices(everyMs = 15000): RemoteDevice[] | null {
  const [devices, setDevices] = useState<RemoteDevice[] | null>(null)
  useEffect(() => {
    let stop = false
    const load = async () => {
      try {
        const d = await remoteApi<{ devices: RemoteDevice[] }>("/api/remote/devices")
        if (!stop) setDevices(d.devices || [])
      } catch {
        // keep the last known list (the admin's own internet may have blinked)
      }
    }
    load()
    const t = setInterval(() => { if (!document.hidden) load() }, everyMs)
    return () => { stop = true; clearInterval(t) }
  }, [everyMs])
  return devices
}

export type StorePcStatus = { state: "online" | "offline" | "none"; online: number; total: number; lastSeen: string | null }

/** Online when any of the store's billing PCs is online; otherwise when one was last seen. */
export function storePcStatus(devices: RemoteDevice[], storeId: string): StorePcStatus {
  const mine = storePcs(devices, storeId)
  const online = mine.filter((d) => d.online).length
  const lastSeen = mine.map((d) => d.last_seen).filter(Boolean).sort().pop() || null
  return { state: mine.length === 0 ? "none" : online > 0 ? "online" : "offline", online, total: mine.length, lastSeen }
}

function seenText(iso: string | null): string {
  if (!iso) return ""
  const t = new Date(iso)
  if (Number.isNaN(t.getTime())) return ""
  const sameDay = t.toDateString() === new Date().toDateString()
  return t.toLocaleString("en-IN", sameDay ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
}

export function StoreOnlineBadge({ status }: { status: StorePcStatus | null }) {
  if (!status) return <span className="text-xs text-gray-400">checking…</span>
  if (status.state === "none") {
    return <span className="text-xs text-gray-400" title="No billing PC with remote help (1.0.228+) has checked in">no PC yet</span>
  }
  if (status.state === "online") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-green-50 px-2 py-0.5 text-xs font-medium text-green-700 border border-green-200"
            title={`${status.online} of ${status.total} billing PC(s) online`}>
        <span className="h-2 w-2 rounded-full bg-green-500" />
        Online{status.total > 1 ? ` (${status.online}/${status.total})` : ""}
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600 border border-gray-200"
          title="The billing app is closed, the PC is off, or there is no internet">
      <span className="h-2 w-2 rounded-full bg-gray-400" />
      Offline{status.lastSeen ? ` · last seen ${seenText(status.lastSeen)}` : ""}
    </span>
  )
}

function pcState(p: RemoteDevice): string {
  if (p.blocked) return "blocked"
  if (p.session) return `busy · ${p.session.admin_name} is connected`
  if (p.online) return "online"
  return `offline${p.last_seen ? ` · last seen ${seenText(p.last_seen)}` : ""}`
}

/** Pick one of the store's PCs (or see why none can be reached); picking opens its remote-help window. */
export function StoreConnectDialog({ store, onClose }: { store: { id: string; name: string } | null; onClose: () => void }) {
  const [pcs, setPcs] = useState<RemoteDevice[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (storeId: string) => {
    setError(null)
    try {
      const d = await remoteApi<{ devices: RemoteDevice[] }>("/api/remote/devices")
      setPcs(storePcs(d.devices, storeId))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setPcs([])
    }
  }, [])

  useEffect(() => {
    if (!store) return
    setPcs(null)
    load(store.id)
  }, [store, load])

  const open = async (p: RemoteDevice) => {
    try {
      await openRemoteWindow(p)
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <Dialog open={!!store} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Connect to {store?.name}</DialogTitle>
          <DialogDescription>
            Opens in its own window. The cashier presses Allow in a small window on the store PC and can disconnect any time.
          </DialogDescription>
        </DialogHeader>
        {pcs === null ? (
          <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />Looking for this store&apos;s billing PC…
          </div>
        ) : (
          <div className="space-y-2">
            {error && <div className="text-sm text-red-600">{error}</div>}
            {pcs.length === 0 && !error && (
              <div className="text-sm text-muted-foreground">
                No billing PC of this store has turned up yet. It shows up once the billing app (v1.0.228 or newer) is
                open and logged in at the store.
              </div>
            )}
            {pcs.map((p) => (
              <div key={p.device_id} className="flex items-center justify-between gap-3 rounded-lg border p-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span className={`h-2.5 w-2.5 flex-none rounded-full ${p.online && !p.blocked ? "bg-green-500" : "bg-gray-300"}`} />
                  <div className="min-w-0">
                    <div className="truncate font-medium">{p.name}</div>
                    <div className="truncate text-xs text-muted-foreground">
                      {p.user_name ? `${p.user_name} · ` : ""}app {p.app_version} · {pcState(p)}
                    </div>
                  </div>
                </div>
                <Button size="sm" disabled={!p.online || p.blocked || !!p.session} onClick={() => open(p)}>
                  <Monitor className="mr-1 h-4 w-4" />Connect
                </Button>
              </div>
            ))}
            <div className="flex justify-end pt-1">
              <Button size="sm" variant="ghost" onClick={() => store && load(store.id)}>Refresh</Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
