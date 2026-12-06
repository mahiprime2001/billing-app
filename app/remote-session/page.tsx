"use client"

/**
 * The remote-help window (lib/remote-window.ts opens it, one per store PC): it connects to the PC named in
 * ?device=… straight away and fills the whole window with its screen and the toolbar (components/RemoteScreen.tsx).
 * Closing the window ends the session (hooks/useRemoteSession.ts says "end" on unload).
 */
import { useCallback, useEffect, useRef, useState } from "react"
import { Loader2, Monitor, RefreshCw, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { RemoteScreen } from "@/components/RemoteScreen"
import { remoteApi, useRemoteSession, type RemoteDevice } from "@/hooks/useRemoteSession"
import { closeThisWindow } from "@/lib/remote-window"

/** Why this PC cannot be connected to right now; null when it can. */
function whyNot(d: RemoteDevice | null): string | null {
  if (!d) return "This billing PC was not found. It may have been removed."
  if (d.blocked) return "Remote help is blocked for this PC (Remote Help page → allow it again)."
  if (d.session) return `${d.session.admin_name} is already connected to this PC.`
  if (!d.online) return "This PC is offline: the billing app is closed, the PC is off, or the store has no internet."
  return null
}

export default function RemoteSessionWindow() {
  const s = useRemoteSession()
  const { connect, reset, phase, inSession } = s
  const [deviceId, setDeviceId] = useState("")
  const [pc, setPc] = useState<RemoteDevice | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [checking, setChecking] = useState(true)

  /** Find the PC and, when it can take a session, connect to it. */
  const start = useCallback(async (id: string) => {
    setChecking(true)
    setProblem(null)
    if (!localStorage.getItem("adminToken")) {
      setProblem("You are not logged in. Log in to the admin app, then press Connect again.")
      setChecking(false)
      return
    }
    try {
      const d = await remoteApi<{ devices: RemoteDevice[] }>("/api/remote/devices")
      const found = d.devices.find((x) => x.device_id === id) || null
      setPc(found)
      if (found) document.title = `${found.store_name ? `${found.store_name} · ` : ""}${found.name} — Remote help`
      const why = whyNot(found)
      setProblem(why)
      if (!why && found) {
        reset()
        connect(found)
      }
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e))
    } finally {
      setChecking(false)
    }
  }, [connect, reset])

  const begun = useRef(false)
  useEffect(() => {
    if (begun.current) return // once per window (React's dev mode runs effects twice)
    begun.current = true
    const id = new URLSearchParams(window.location.search).get("device") || ""
    setDeviceId(id)
    if (id) start(id)
    else { setProblem("No store PC was chosen."); setChecking(false) }
  }, [start])

  // the desktop window's own X: end the session first, then let the window close
  const { endSession } = s
  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return
    let off: (() => void) | undefined
    let gone = false
    import("@tauri-apps/api/window").then(({ getCurrentWindow }) =>
      getCurrentWindow().onCloseRequested(async () => { await endSession("the admin closed the window") }),
    ).then((u) => { if (gone) u(); else off = u }).catch(() => {})
    return () => { gone = true; off?.() }
  }, [endSession])

  const again = () => { if (deviceId) start(deviceId) }
  const showScreen = phase !== "idle" && !!s.target

  return (
    <div className="flex h-screen flex-col bg-background p-3">
      {showScreen ? (
        <>
          <div className="min-h-0 flex-1">
            <RemoteScreen s={s} fill onClose={() => { closeThisWindow() }} />
          </div>
          {phase === "ended" && !inSession && (
            <div className="mt-2 flex items-center justify-end gap-2">
              <Button size="sm" onClick={again} disabled={checking}>
                {checking ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Monitor className="mr-1 h-4 w-4" />}Connect again
              </Button>
            </div>
          )}
        </>
      ) : (
        <div className="flex flex-1 items-center justify-center">
          <div className="w-full max-w-md rounded-xl border bg-card p-6 text-center shadow-sm">
            <Monitor className="mx-auto mb-3 h-10 w-10 text-muted-foreground" />
            <div className="text-lg font-semibold">{pc ? pc.name : "Remote help"}</div>
            {pc?.store_name && <div className="text-sm text-muted-foreground">{pc.store_name}</div>}
            {checking ? (
              <div className="mt-4 flex items-center justify-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />Looking for the store PC…
              </div>
            ) : (
              <>
                {problem && <div className="mt-4 text-sm text-red-600">{problem}</div>}
                <div className="mt-5 flex justify-center gap-2">
                  <Button variant="outline" size="sm" onClick={() => closeThisWindow()}><X className="mr-1 h-4 w-4" />Close</Button>
                  <Button size="sm" onClick={again} disabled={!deviceId}><RefreshCw className="mr-1 h-4 w-4" />Try again</Button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
