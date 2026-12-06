"use client"

/**
 * One remote-help session with a store PC (used by the Remote Help page and the Stores page's Connect window).
 *
 * siri-api only introduces the two sides (routes/remote.py there): we ask for a session, the cashier presses
 * Allow in the billing app, the store PC sends its "offer", we answer, and from then on the picture and the
 * mouse/keyboard go directly between the store PC and this browser (WebRTC, encrypted end to end).
 */
import type React from "react"
import { useCallback, useEffect, useRef, useState } from "react"
import { API_BASE } from "@/lib/api-base"

export interface RemoteDevice {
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

export type RemotePhase = "idle" | "asking" | "allowed" | "connecting" | "live" | "ended"

/** What the store PC's tools channel told us (billing app 1.0.230+; older apps have no tools). */
export interface RemoteTools {
  screens: { index: number; width: number; height: number; primary: boolean }[]
  current: number
  quality: "fast" | "normal" | "sharp"
  version: string
}

export interface RemoteChat { from: "admin" | "store" | "system"; text: string; at: number }

export interface RemotePrinter {
  name: string; default: boolean; offline: boolean; status: number; port: string; driver: string; jobs: number
}

export interface RemotePcInfo {
  computer?: string; app_version?: string; os?: string; build?: string; boot?: string; model?: string; user?: string
  ram_total_kb?: number; ram_free_kb?: number; ips?: string[] | string; screens?: string[]
  printers?: RemotePrinter[] | RemotePrinter; disks?: { drive: string; size: number; free: number }[] | { drive: string; size: number; free: number }
  error?: string
}

export interface RemoteFile { id: string; name: string; size: number; sent: number; state: "sending" | "saved" | "failed"; message?: string; path?: string }

const CHUNK = 16 * 1024

function b64(bytes: Uint8Array): string {
  let s = ""
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

interface InboxMessage {
  kind: string
  body: { sdp?: string; reason?: string }
}

function authHeaders(): Record<string, string> {
  const token = typeof window !== "undefined" ? localStorage.getItem("adminToken") : null
  return token ? { Authorization: `Bearer ${token}` } : {}
}

export async function remoteApi<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...authHeaders(), ...(init?.headers || {}) },
  })
  const body = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(body?.error || body?.message || `HTTP ${r.status}`)
  return body as T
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

export function useRemoteSession(onChange?: () => void) {
  const [target, setTarget] = useState<RemoteDevice | null>(null)
  const [phase, setPhase] = useState<RemotePhase>("idle")
  const [note, setNote] = useState("")
  const [stats, setStats] = useState("")

  const videoRef = useRef<HTMLVideoElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const pcRef = useRef<RTCPeerConnection | null>(null)
  const channelRef = useRef<RTCDataChannel | null>(null)
  const toolsRef = useRef<RTCDataChannel | null>(null)
  const [tools, setTools] = useState<RemoteTools | null>(null)
  const [chat, setChat] = useState<RemoteChat[]>([])
  const [info, setInfo] = useState<RemotePcInfo | null>(null)
  const [infoLoading, setInfoLoading] = useState(false)
  const [files, setFiles] = useState<RemoteFile[]>([])
  const [printerNote, setPrinterNote] = useState<string>("")
  const [viewOnly, setViewOnly] = useState(false)
  const sessionRef = useRef<string | null>(null)
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastMoveRef = useRef(0)
  const changedRef = useRef(onChange)
  changedRef.current = onChange

  const changed = () => changedRef.current?.()

  const closeLocal = useCallback((why: string) => {
    if (pollRef.current) clearTimeout(pollRef.current)
    pollRef.current = null
    channelRef.current = null
    toolsRef.current = null
    setTools(null)
    setInfoLoading(false)
    setFiles((list) => list.map((f) => (f.state === "sending" ? { ...f, state: "failed", message: "the session ended" } : f)))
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
        await remoteApi(`/api/remote/sessions/${sid}/send`, { method: "POST", body: JSON.stringify({ kind: "end", body: { reason: why } }) })
      } catch { /* already ended there */ }
    }
    changed()
  }, [closeLocal])

  // end the session when the page closes or the component goes away
  useEffect(() => {
    const leave = () => {
      const sid = sessionRef.current
      if (!sid) return
      sessionRef.current = null // say it once, whichever event comes first
      fetch(`${API_BASE}/api/remote/sessions/${sid}/send`, {
        method: "POST", keepalive: true,
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ kind: "end", body: { reason: "the admin closed the page" } }),
      }).catch(() => {})
    }
    // pagehide too: closing a remote-help window does not always fire beforeunload
    window.addEventListener("beforeunload", leave)
    window.addEventListener("pagehide", leave)
    return () => {
      window.removeEventListener("beforeunload", leave)
      window.removeEventListener("pagehide", leave)
      leave()
      sessionRef.current = null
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
      if (e.channel.label === "tools") {
        toolsRef.current = e.channel
        e.channel.onmessage = (m) => {
          let v: any
          try { v = JSON.parse(String(m.data)) } catch { return }
          if (v.t === "hello") setTools({ screens: v.screens || [], current: v.current || 0, quality: v.quality || "normal", version: v.version || "" })
          else if (v.t === "chat") setChat((l) => [...l.slice(-199), { from: v.from === "store" ? "store" : "system", text: String(v.text || ""), at: Date.now() }])
          else if (v.t === "info") { setInfo(v.info || {}); setInfoLoading(false) }
          else if (v.t === "printer") {
            setPrinterNote(`${v.name}: ${v.ok ? "" : "failed — "}${v.message}`)
            toolsRef.current?.send(JSON.stringify({ t: "info" }))
          } else if (v.t === "file") {
            setFiles((l) => l.map((f) => (f.id === v.id ? { ...f, state: v.ok ? "saved" : "failed", message: v.message, path: v.path, sent: v.ok ? f.size : f.sent } : f)))
          }
        }
      }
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
    await remoteApi(`/api/remote/sessions/${sessionRef.current}/send`, {
      method: "POST", body: JSON.stringify({ kind: "answer", body: { sdp: pc.localDescription?.sdp } }),
    })
  }, [endSession])

  const connect = useCallback(async (d: RemoteDevice) => {
    if (sessionRef.current) return
    setChat([])
    setInfo(null)
    setFiles([])
    setPrinterNote("")
    setViewOnly(false)
    setTarget(d)
    setPhase("asking")
    setNote(`Waiting for the store to press Allow on ${d.name}…`)
    try {
      const s = await remoteApi<{ session_id: string; ice_servers: RTCIceServer[] }>("/api/remote/sessions", {
        method: "POST", body: JSON.stringify({ device_id: d.device_id }),
      })
      sessionRef.current = s.session_id
      let offered = false
      const poll = async () => {
        const sid = sessionRef.current
        if (!sid) return
        try {
          const box = await remoteApi<{ state: string; end_reason: string | null; messages: InboxMessage[] }>(
            `/api/remote/sessions/${sid}/inbox`)
          for (const m of box.messages) {
            if (m.kind === "accept") {
              setPhase("allowed")
              setNote("Allowed at the store. Connecting…")
            } else if (m.kind === "offer" && m.body?.sdp && !offered) {
              offered = true
              await onOffer(m.body.sdp, s.ice_servers)
            } else if (m.kind === "end") {
              closeLocal(m.body?.reason || box.end_reason || "ended")
              changed()
              return
            }
          }
          if (box.state === "ended") {
            closeLocal(box.end_reason || "ended")
            changed()
            return
          }
        } catch (e) {
          setNote(`Checking the session failed: ${e instanceof Error ? e.message : e}`)
        }
        if (sessionRef.current === sid) {
          pollRef.current = setTimeout(poll, pcRef.current?.connectionState === "connected" ? 2000 : 500)
        }
      }
      poll()
    } catch (e) {
      setPhase("ended")
      setNote(e instanceof Error ? e.message : String(e))
      sessionRef.current = null
    }
  }, [closeLocal, onOffer])

  const reset = useCallback(() => {
    if (sessionRef.current) return
    setTarget(null)
    setPhase("idle")
    setNote("")
  }, [])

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
  const handlers: React.HTMLAttributes<HTMLDivElement> = live && !viewOnly ? {
    onMouseMove: (e) => {
      const now = performance.now()
      if (now - lastMoveRef.current < 30) return
      lastMoveRef.current = now
      const p = spot(e)
      if (p) send({ t: "m", ...p })
    },
    onMouseDown: (e) => {
      e.preventDefault()
      stageRef.current?.focus()
      const p = spot(e)
      if (p) send({ t: "d", b: e.button, ...p })
    },
    onMouseUp: (e) => {
      e.preventDefault()
      const p = spot(e)
      send({ t: "u", b: e.button, ...(p || {}) })
    },
    onContextMenu: (e) => e.preventDefault(),
    onWheel: (e) => send({ t: "w", dy: Math.round(e.deltaY), dx: Math.round(e.deltaX) }),
    onKeyDown: (e) => {
      e.preventDefault()
      send({ t: "k", code: e.code, key: e.key, down: true })
    },
    onKeyUp: (e) => {
      e.preventDefault()
      send({ t: "k", code: e.code, key: e.key, down: false })
    },
  } : {}

  const inSession = phase === "asking" || phase === "allowed" || phase === "connecting" || phase === "live"

  // ------------------------------------------------------------------ the tools

  const tool = (msg: object) => {
    const ch = toolsRef.current
    if (ch && ch.readyState === "open") { ch.send(JSON.stringify(msg)); return true }
    return false
  }

  const pressKeys = (name: string) => { tool({ t: "keys", name }); stageRef.current?.focus() }
  const typeText = (text: string) => { if (text) tool({ t: "type", text }); stageRef.current?.focus() }
  const setQuality = (level: RemoteTools["quality"]) => tool({ t: "quality", level })
  const setScreen = (index: number) => tool({ t: "screen", index })
  const askInfo = () => { if (tool({ t: "info" })) { setInfoLoading(true); setPrinterNote("") } }
  const printer = (action: "test" | "clear" | "default", name: string) => {
    if (tool({ t: "printer", action, name })) setPrinterNote(`${name}: working…`)
  }
  const sendChat = (text: string) => {
    const t = text.trim()
    if (t && tool({ t: "chat", text: t })) setChat((l) => [...l.slice(-199), { from: "admin", text: t, at: Date.now() }])
  }
  const openFile = (id: string) => tool({ t: "open-file", id })

  const sendFile = async (file: File) => {
    const ch = toolsRef.current
    if (!ch || ch.readyState !== "open") return
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    setFiles((l) => [...l, { id, name: file.name, size: file.size, sent: 0, state: "sending" }])
    const update = (patch: Partial<RemoteFile>) => setFiles((l) => l.map((f) => (f.id === id ? { ...f, ...patch } : f)))
    try {
      ch.send(JSON.stringify({ t: "file-start", id, name: file.name, size: file.size }))
      ch.bufferedAmountLowThreshold = 256 * 1024
      for (let at = 0; at < file.size; at += CHUNK) {
        if (ch.readyState !== "open") throw new Error("the session ended")
        while (ch.bufferedAmount > 1024 * 1024) {
          await new Promise<void>((r) => { ch.onbufferedamountlow = () => r(); setTimeout(r, 500) })
        }
        const part = new Uint8Array(await file.slice(at, at + CHUNK).arrayBuffer())
        ch.send(JSON.stringify({ t: "file-chunk", id, data: b64(part) }))
        update({ sent: Math.min(file.size, at + part.length) })
      }
      ch.send(JSON.stringify({ t: "file-end", id }))
    } catch (e) {
      update({ state: "failed", message: e instanceof Error ? e.message : String(e) })
    }
  }

  const toolsApi = { viewOnly, setViewOnly, tools, chat, info, infoLoading, files, printerNote, pressKeys, typeText, setQuality, setScreen, askInfo,
                     printer, sendChat, sendFile, openFile }

  return { target, phase, note, stats, live, inSession, videoRef, stageRef, handlers, connect, endSession, reset, ...toolsApi }
}

export type RemoteSession = ReturnType<typeof useRemoteSession>

export function remotePhaseLabel(phase: RemotePhase): string {
  return phase === "asking" ? "asking the store" : phase === "allowed" ? "allowed" :
    phase === "connecting" ? "connecting" : phase === "live" ? "live" : phase === "ended" ? "ended" : ""
}
