"use client"

/**
 * Remote Help: see and control a store PC's screen, straight from this page.
 *
 * siri-api only introduces the two sides (routes/remote.py there): this page asks for a session, the store's
 * cashier presses Allow, the store PC sends its "offer", this page answers, and from then on the picture and the
 * mouse/keyboard go directly between the store PC and this browser (WebRTC, encrypted end to end).
 */
import { useCallback, useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import DashboardLayout from "@/components/dashboard-layout"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { API_BASE } from "@/lib/api-base"
import { Ban, Loader2, Maximize2, Monitor, PhoneOff, RefreshCw, ShieldCheck } from "lucide-react"

interface Device {
  device_id: string
  name: string
  store_id: string
  store_name: string
  app_version: string
  user_name: string
  blocked: boolean
  last_seen: string
  online: boolean
  session: { id: string; state: string; admin_name: string } | null
}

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

interface InboxMessage {
  kind: string
  body: { sdp?: string; reason?: string }
}

type Phase = "idle" | "asking" | "allowed" | "connecting" | "live" | "ended"

function authHeaders(): Record<string, string> {
  const token = typeof window !== "undefined" ? localStorage.getItem("adminToken") : null
  return token ? { Authorization: `Bearer ${token}` } : {}
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...authHeaders(), ...(init?.headers || {}) },
  })
  const body = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(body?.error || body?.message || `HTTP ${r.status}`)
  return body as T
}

function ago(iso: string | null): string {
  if (!iso) return "never"
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000))
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  return `${Math.round(s / 86400)} d ago`
}

function waitForIce(pc: RTCPeerConnection, ms: number): Promise<void> {
  if (pc.iceGatheringState === "complete") return Promise.resolve()
  return new Promise((resolve) => {
    const done = () => {
      pc.removeEventListener("icegatheringstatechange", check)
      clearTimeout(timer)
      resolve()
    }
    const check = () => {
      if (pc.iceGatheringState === "complete") done()
    }
    const timer = setTimeout(done, ms)
    pc.addEventListener("icegatheringstatechange", check)
  })
}

export default function RemoteHelpPage() {
  const router = useRouter()
  const [devices, setDevices] = useState<Device[]>([])
  const [log, setLog] = useState<LogRow[]>([])
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const [target, setTarget] = useState<Device | null>(null)
  const [phase, setPhase] = useState<Phase>("idle")
  const [note, setNote] = useState("")
  const [stats, setStats] = useState("")

  const videoRef = useRef<HTMLVideoElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const pcRef = useRef<RTCPeerConnection | null>(null)
  const channelRef = useRef<RTCDataChannel | null>(null)
  const sessionRef = useRef<string | null>(null)
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastMoveRef = useRef(0)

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

  // ------------------------------------------------------------------ one session

  const closeLocal = useCallback((why: string) => {
    if (pollRef.current) clearTimeout(pollRef.current)
    pollRef.current = null
    channelRef.current = null
    pcRef.current?.close()
    pcRef.current = null
    sessionRef.current = null
    if (videoRef.current) videoRef.current.srcObject = null
    setPhase("ended")
    setNote(why)
    setStats("")
  }, [])

  const endSession = useCallback(async (why = "ended by the admin") => {
    const sid = sessionRef.current
    closeLocal(why)
    if (sid) {
      try {
        await api(`/api/remote/sessions/${sid}/send`, { method: "POST", body: JSON.stringify({ kind: "end", body: { reason: why } }) })
      } catch { /* already ended there */ }
    }
    refresh()
  }, [closeLocal, refresh])

  // end the session when the page closes
  useEffect(() => {
    const leave = () => {
      const sid = sessionRef.current
      if (!sid) return
      fetch(`${API_BASE}/api/remote/sessions/${sid}/send`, {
        method: "POST", keepalive: true,
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ kind: "end", body: { reason: "the admin closed the page" } }),
      }).catch(() => {})
    }
    window.addEventListener("beforeunload", leave)
    return () => {
      window.removeEventListener("beforeunload", leave)
      leave()
      pcRef.current?.close()
      if (pollRef.current) clearTimeout(pollRef.current)
    }
  }, [])

  const onOffer = useCallback(async (sdp: string, ice: RTCIceServer[]) => {
    setPhase("connecting")
    const pc = new RTCPeerConnection({ iceServers: ice })
    pcRef.current = pc
    pc.ontrack = (e) => {
      if (videoRef.current) {
        videoRef.current.srcObject = e.streams[0] || new MediaStream([e.track])
        videoRef.current.play().catch(() => {})
      }
    }
    pc.ondatachannel = (e) => {
      if (e.channel.label === "input") channelRef.current = e.channel
    }
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "connected") {
        setPhase("live")
        setNote("")
        setTimeout(() => stageRef.current?.focus(), 50)
      } else if (pc.connectionState === "failed") {
        endSession("the connection failed (the store's network may block direct connections)")
      }
    }
    await pc.setRemoteDescription({ type: "offer", sdp })
    const answer = await pc.createAnswer()
    await pc.setLocalDescription(answer)
    await waitForIce(pc, 2500)
    await api(`/api/remote/sessions/${sessionRef.current}/send`, {
      method: "POST", body: JSON.stringify({ kind: "answer", body: { sdp: pc.localDescription?.sdp } }),
    })
  }, [endSession])

  const connect = useCallback(async (d: Device) => {
    if (sessionRef.current) return
    setTarget(d)
    setPhase("asking")
    setNote(`Waiting for the store to press Allow on ${d.name}…`)
    try {
      const s = await api<{ session_id: string; ice_servers: RTCIceServer[] }>("/api/remote/sessions", {
        method: "POST", body: JSON.stringify({ device_id: d.device_id }),
      })
      sessionRef.current = s.session_id
      const poll = async () => {
        const sid = sessionRef.current
        if (!sid) return
        try {
          const box = await api<{ state: string; end_reason: string | null; messages: InboxMessage[] }>(
            `/api/remote/sessions/${sid}/inbox`)
          for (const m of box.messages) {
            if (m.kind === "accept") {
              setPhase("allowed")
              setNote("Allowed at the store. Connecting…")
            } else if (m.kind === "offer" && m.body?.sdp) {
              await onOffer(m.body.sdp, s.ice_servers)
            } else if (m.kind === "end") {
              closeLocal(m.body?.reason || box.end_reason || "ended")
              refresh()
              return
            }
          }
          if (box.state === "ended") {
            closeLocal(box.end_reason || "ended")
            refresh()
            return
          }
        } catch (e) {
          setNote(`Checking the session failed: ${e instanceof Error ? e.message : e}`)
        }
        pollRef.current = setTimeout(poll, pcRef.current?.connectionState === "connected" ? 2000 : 500)
      }
      poll()
    } catch (e) {
      setPhase("ended")
      setNote(e instanceof Error ? e.message : String(e))
      sessionRef.current = null
    }
  }, [closeLocal, onOffer, refresh])

  // connection quality, once a second: pictures per second, data rate, round trip
  useEffect(() => {
    if (phase !== "live") return
    let last: { bytes: number; at: number; frames: number } | null = null
    const t = setInterval(async () => {
      const pc = pcRef.current
      if (!pc) return
      const report = await pc.getStats()
      let fps = 0
      let kbps = 0
      let rtt = 0
      report.forEach((r: RTCStats & Record<string, unknown>) => {
        if (r.type === "inbound-rtp" && r.kind === "video") {
          const now = { bytes: Number(r.bytesReceived || 0), at: r.timestamp, frames: Number(r.framesDecoded || 0) }
          if (last) {
            const secs = (now.at - last.at) / 1000 || 1
            kbps = Math.round(((now.bytes - last.bytes) * 8) / 1000 / secs)
            fps = Math.round((now.frames - last.frames) / secs)
          }
          last = now
        }
        if (r.type === "candidate-pair" && r.state === "succeeded" && r.nominated) {
          rtt = Math.round(Number(r.currentRoundTripTime || 0) * 1000)
        }
      })
      setStats(`${fps} fps · ${kbps} kbit/s${rtt ? ` · ${rtt} ms` : ""}`)
    }, 1000)
    return () => clearInterval(t)
  }, [phase])

  // ------------------------------------------------------------------ mouse and keyboard -> the store PC

  const send = (msg: object) => {
    const ch = channelRef.current
    if (ch && ch.readyState === "open") ch.send(JSON.stringify(msg))
  }

  /** Where on the store's screen (0..1) a point on the video is; null outside the picture (the black bars). */
  const spot = (e: { clientX: number; clientY: number }) => {
    const v = videoRef.current
    if (!v || !v.videoWidth) return null
    const box = v.getBoundingClientRect()
    const scale = Math.min(box.width / v.videoWidth, box.height / v.videoHeight)
    const w = v.videoWidth * scale
    const h = v.videoHeight * scale
    const left = box.left + (box.width - w) / 2
    const top = box.top + (box.height - h) / 2
    const x = (e.clientX - left) / w
    const y = (e.clientY - top) / h
    if (x < 0 || x > 1 || y < 0 || y > 1) return null
    return { x, y }
  }

  const live = phase === "live"
  const handlers = live ? {
    onMouseMove: (e: React.MouseEvent) => {
      const now = performance.now()
      if (now - lastMoveRef.current < 30) return
      lastMoveRef.current = now
      const p = spot(e)
      if (p) send({ t: "m", ...p })
    },
    onMouseDown: (e: React.MouseEvent) => {
      e.preventDefault()
      stageRef.current?.focus()
      const p = spot(e)
      if (p) send({ t: "d", b: e.button, ...p })
    },
    onMouseUp: (e: React.MouseEvent) => {
      e.preventDefault()
      const p = spot(e)
      send({ t: "u", b: e.button, ...(p || {}) })
    },
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    onWheel: (e: React.WheelEvent) => send({ t: "w", dy: Math.round(e.deltaY), dx: Math.round(e.deltaX) }),
    onKeyDown: (e: React.KeyboardEvent) => {
      e.preventDefault()
      send({ t: "k", code: e.code, key: e.key, down: true })
    },
    onKeyUp: (e: React.KeyboardEvent) => {
      e.preventDefault()
      send({ t: "k", code: e.code, key: e.key, down: false })
    },
  } : {}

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

  const inSession = phase === "asking" || phase === "allowed" || phase === "connecting" || phase === "live"

  return (
    <DashboardLayout>
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h1 className="text-2xl font-bold">Remote Help</h1>
            <p className="text-sm text-muted-foreground">
              See and control a store computer. The cashier must press Allow; they see a red bar and can end it any time.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={refresh}><RefreshCw className="mr-1 h-4 w-4" />Refresh</Button>
        </div>

        {error && <Card><CardContent className="p-4 text-sm text-red-600">{error}</CardContent></Card>}

        {(inSession || phase === "ended") && target && (
          <Card>
            <CardContent className="space-y-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Monitor className="h-5 w-5" />
                  <span className="font-semibold">{target.name}</span>
                  <span className="text-sm text-muted-foreground">{target.store_name}</span>
                  <Badge variant={live ? "default" : "secondary"}>
                    {phase === "asking" ? "asking the store" : phase === "allowed" ? "allowed" :
                     phase === "connecting" ? "connecting" : phase === "live" ? "live" : "ended"}
                  </Badge>
                  {stats && <span className="text-xs text-muted-foreground">{stats}</span>}
                </div>
                <div className="flex gap-2">
                  {live && (
                    <Button size="sm" variant="outline" onClick={() => stageRef.current?.requestFullscreen?.()}>
                      <Maximize2 className="mr-1 h-4 w-4" />Full screen
                    </Button>
                  )}
                  {inSession ? (
                    <Button size="sm" variant="destructive" onClick={() => endSession()}>
                      <PhoneOff className="mr-1 h-4 w-4" />End
                    </Button>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => { setTarget(null); setPhase("idle"); setNote("") }}>Close</Button>
                  )}
                </div>
              </div>
              {note && (
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  {inSession && !live && <Loader2 className="h-4 w-4 animate-spin" />}
                  {note}
                </div>
              )}
              <div
                ref={stageRef}
                tabIndex={0}
                {...handlers}
                className="relative w-full overflow-hidden rounded-md bg-black outline-none focus:ring-2 focus:ring-blue-500"
                style={{ aspectRatio: "16 / 9", cursor: live ? "crosshair" : "default" }}
              >
                <video ref={videoRef} autoPlay playsInline muted className="h-full w-full object-contain" />
                {live && (
                  <div className="pointer-events-none absolute bottom-2 left-2 rounded bg-black/60 px-2 py-1 text-xs text-white">
                    Click the picture, then use the mouse and keyboard as if you were at the store
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardContent className="p-0">
            <table className="w-full text-sm">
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
                      <Button size="sm" disabled={!d.online || d.blocked || !!d.session || inSession} onClick={() => connect(d)}>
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
            </table>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="mb-2 font-semibold">Recent sessions</div>
            {log.length === 0 ? <div className="text-sm text-muted-foreground">None yet.</div> : (
              <table className="w-full text-sm">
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
              </table>
            )}
          </CardContent>
        </Card>
      </div>
    </DashboardLayout>
  )
}
