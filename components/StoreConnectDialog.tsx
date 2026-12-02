"use client"

/**
 * Stores page -> Connect: a big window that connects to the store's billing PC (remote help in the billing app).
 * One online PC: it asks that PC straight away. Several: pick one. None: says why.
 */
import { useCallback, useEffect, useState } from "react"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Loader2, Monitor } from "lucide-react"
import { RemoteScreen } from "@/components/RemoteScreen"
import { remoteApi, useRemoteSession, type RemoteDevice } from "@/hooks/useRemoteSession"

export function storePcs(devices: RemoteDevice[], storeId: string): RemoteDevice[] {
  const id = String(storeId || "").trim()
  return devices.filter((d) => String(d.store_id || "").trim() === id)
}

export function StoreConnectDialog({ store, onClose }: { store: { id: string; name: string } | null; onClose: () => void }) {
  const s = useRemoteSession()
  const { connect, reset } = s
  const [pcs, setPcs] = useState<RemoteDevice[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (storeId: string, auto: boolean) => {
    setError(null)
    try {
      const d = await remoteApi<{ devices: RemoteDevice[] }>("/api/remote/devices")
      const mine = storePcs(d.devices, storeId)
      setPcs(mine)
      const online = mine.filter((p) => p.online)
      if (auto && online.length === 1 && !online[0].blocked && !online[0].session) connect(online[0])
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setPcs([])
    }
  }, [connect])

  useEffect(() => {
    if (!store) return
    setPcs(null)
    reset()
    load(store.id, true)
  }, [store, load, reset])

  const close = () => {
    if (s.inSession) {
      if (!confirm("End the connection to this store PC?")) return
      s.endSession("the admin closed the window")
    }
    reset()
    onClose()
  }

  const showScreen = s.phase !== "idle"

  return (
    <Dialog open={!!store} onOpenChange={(open) => { if (!open) close() }}>
      <DialogContent
        className={showScreen ? "flex h-[92vh] w-[96vw] max-w-[96vw] flex-col sm:max-w-[96vw]" : "sm:max-w-lg"}
        onPointerDownOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => { if (s.live) e.preventDefault() }}
      >
        <DialogHeader>
          <DialogTitle>Connect to {store?.name}</DialogTitle>
          <DialogDescription>
            The cashier must press Allow in the billing app. They see a red bar and can end it any time.
          </DialogDescription>
        </DialogHeader>

        {showScreen ? (
          <div className="min-h-0 flex-1">
            <RemoteScreen s={s} fill onClose={() => { reset(); if (store) load(store.id, false) }} />
          </div>
        ) : pcs === null ? (
          <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />Looking for this store's billing PC…
          </div>
        ) : (
          <div className="space-y-3">
            {error && <div className="text-sm text-red-600">{error}</div>}
            {pcs.length === 0 && !error && (
              <div className="text-sm text-muted-foreground">
                No billing PC of this store has turned up yet. It shows up once the billing app (v1.0.228 or newer) is
                open and logged in at the store.
              </div>
            )}
            {pcs.map((p) => (
              <div key={p.device_id} className="flex items-center justify-between gap-2 rounded-md border p-3">
                <div>
                  <div className="font-medium">{p.name}</div>
                  <div className="text-xs text-muted-foreground">
                    {p.user_name ? `${p.user_name} · ` : ""}app {p.app_version} ·{" "}
                    {p.blocked ? "blocked" : p.session ? `busy (${p.session.admin_name})` : p.online ? "online" : "offline"}
                  </div>
                </div>
                <Button size="sm" disabled={!p.online || p.blocked || !!p.session} onClick={() => connect(p)}>
                  <Monitor className="mr-1 h-4 w-4" />Connect
                </Button>
              </div>
            ))}
            <div className="flex justify-end">
              <Button size="sm" variant="outline" onClick={() => store && load(store.id, false)}>Refresh</Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
