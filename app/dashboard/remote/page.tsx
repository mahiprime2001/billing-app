"use client"

/**
 * Remote Help: the store PCs, their status and recent sessions. Connect opens the session in a window of its own
 * (lib/remote-window.ts -> app/remote-session/page.tsx; the session itself: hooks/useRemoteSession.ts).
 *
 * siri-api only introduces the two sides (routes/remote.py there): this page asks for a session, the store's
 * cashier presses Allow, the store PC sends its "offer", this page answers, and from then on the picture and the
 * mouse/keyboard go directly between the store PC and this browser (WebRTC, encrypted end to end).
 */
import { useCallback, useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import DashboardLayout from "@/components/dashboard-layout"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { remoteApi as api, type RemoteDevice as Device } from "@/hooks/useRemoteSession"
import { openRemoteWindow } from "@/lib/remote-window"
import { Ban, Monitor, RefreshCw, ShieldCheck } from "lucide-react"

interface LogRow {
  id: string
  device_name: string | null
  device_id: string
  admin_name: string
  state: string
  end_reason: string | null
  created_at: string
  live_at: string | null
  ended_at: string | null
}

function ago(iso: string | null): string {
  if (!iso) return "never"
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000))
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  return `${Math.round(s / 86400)} d ago`
}

export default function RemoteHelpPage() {
  const router = useRouter()
  const [devices, setDevices] = useState<Device[]>([])
  const [log, setLog] = useState<LogRow[]>([])
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (localStorage.getItem("adminLoggedIn") !== "true") router.push("/")
  }, [router])

  const refresh = useCallback(async () => {
    try {
      const [d, l] = await Promise.all([
        api<{ devices: Device[] }>("/api/remote/devices"),
        api<{ sessions: LogRow[] }>("/api/remote/sessions?limit=20"),
      ])
      setDevices(d.devices)
      setLog(l.sessions)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    refresh()
    const t = setInterval(refresh, 5000)
    return () => clearInterval(t)
  }, [refresh])

  const connect = async (d: Device) => {
    try {
      await openRemoteWindow(d)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const block = async (d: Device) => {
    if (!d.blocked && !confirm(`Block remote help for ${d.name}? Any open session ends.`)) return
    try {
      await api(`/api/remote/devices/${encodeURIComponent(d.device_id)}/block`, {
        method: "POST", body: JSON.stringify({ blocked: !d.blocked }),
      })
      refresh()
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <DashboardLayout>
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h1 className="text-2xl font-bold">Remote Help</h1>
            <p className="text-sm text-muted-foreground">
              See and control a store computer in its own window. The cashier presses Allow in a small window on their PC and can disconnect any time.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={refresh}><RefreshCw className="mr-1 h-4 w-4" />Refresh</Button>
        </div>

        {error && <Card><CardContent className="p-4 text-sm text-red-600">{error}</CardContent></Card>}

        <Card>
          <CardContent className="p-0">
            <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-sm">
              <thead className="border-b bg-muted/40 text-left">
                <tr>
                  <th className="p-3">Computer</th>
                  <th className="p-3">Store</th>
                  <th className="p-3">Logged in</th>
                  <th className="p-3">App</th>
                  <th className="p-3">Status</th>
                  <th className="p-3 text-right"></th>
                </tr>
              </thead>
              <tbody>
                {loading && <tr><td className="p-4 text-muted-foreground" colSpan={6}>Loading…</td></tr>}
                {!loading && devices.length === 0 && (
                  <tr><td className="p-4 text-muted-foreground" colSpan={6}>
                    No store computers yet. A computer shows up here once its billing app (with remote help) is open and logged in.
                  </td></tr>
                )}
                {devices.map((d) => (
                  <tr key={d.device_id} className="border-b last:border-0">
                    <td className="p-3">
                      <div className="font-medium">{d.name}</div>
                      <div className="text-xs text-muted-foreground">{d.device_id}</div>
                    </td>
                    <td className="p-3">{d.store_name || d.store_id}</td>
                    <td className="p-3">{d.user_name || "—"}</td>
                    <td className="p-3">{d.app_version}</td>
                    <td className="p-3">
                      {d.blocked ? <Badge variant="destructive">blocked</Badge>
                        : d.session ? <Badge>{d.session.state} · {d.session.admin_name}</Badge>
                        : d.online ? <Badge className="bg-green-600 hover:bg-green-600">online</Badge>
                        : <span className="text-muted-foreground">offline · {ago(d.last_seen)}</span>}
                    </td>
                    <td className="space-x-2 whitespace-nowrap p-3 text-right">
                      <Button size="sm" disabled={!d.online || d.blocked || !!d.session} onClick={() => connect(d)}>
                        <Monitor className="mr-1 h-4 w-4" />Connect
                      </Button>
                      <Button size="sm" variant="ghost" title={d.blocked ? "Allow remote help again" : "Block remote help"}
                              onClick={() => block(d)}>
                        {d.blocked ? <ShieldCheck className="h-4 w-4" /> : <Ban className="h-4 w-4" />}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="mb-2 font-semibold">Recent sessions</div>
            {log.length === 0 ? <div className="text-sm text-muted-foreground">None yet.</div> : (
              <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-sm">
                <tbody>
                  {log.map((s) => (
                    <tr key={s.id} className="border-b last:border-0">
                      <td className="whitespace-nowrap py-2 pr-3">{new Date(s.created_at).toLocaleString()}</td>
                      <td className="py-2 pr-3">{s.device_name || s.device_id}</td>
                      <td className="py-2 pr-3">{s.admin_name}</td>
                      <td className="py-2 pr-3">{s.live_at && s.ended_at
                        ? `${Math.max(1, Math.round((new Date(s.ended_at).getTime() - new Date(s.live_at).getTime()) / 60000))} min`
                        : s.live_at ? "live" : "not connected"}</td>
                      <td className="py-2 text-muted-foreground">{s.state === "ended" ? s.end_reason : s.state}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            )}
          </CardContent>
        </Card>
      </div>
    </DashboardLayout>
  )
}
