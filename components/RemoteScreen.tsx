"use client"

/**
 * The store PC's screen for one remote-help session, with a floating toolbar over the picture (like RustDesk's):
 * Display (fit / original size, quality, which screen, view only, full screen), Keys, Type text, Send file,
 * PC info & printers, Chat, End. Menus and panels live inside the picture's frame, so they work in full screen.
 * Tools need billing app 1.0.230+; older apps get the picture, mouse and keyboard only.
 */
import { useEffect, useRef, useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Input } from "@/components/ui/input"
import {
  Check, ChevronDown, ChevronUp, ClipboardPaste, Eye, FileUp, Info, Keyboard, Loader2, Maximize2, MessageSquare,
  Minimize2, Monitor, MonitorCog, PhoneOff, Printer, X,
} from "lucide-react"
import { remotePhaseLabel, type RemotePcInfo, type RemotePrinter, type RemoteSession } from "@/hooks/useRemoteSession"

type Panel = "type" | "file" | "info" | "chat" | null

const SHORTCUTS: [string, string][] = [
  ["ctrl+shift+esc", "Task Manager (Ctrl+Shift+Esc)"],
  ["win", "Start menu (Win)"],
  ["win+r", "Run box (Win+R)"],
  ["win+e", "File Explorer (Win+E)"],
  ["win+d", "Show desktop (Win+D)"],
  ["win+i", "Settings (Win+I)"],
  ["alt+tab", "Switch window (Alt+Tab)"],
  ["alt+f4", "Close window (Alt+F4)"],
  ["ctrl+esc", "Start menu (Ctrl+Esc)"],
  ["ctrl+p", "Print (Ctrl+P)"],
  ["f5", "Refresh (F5)"],
  ["printscreen", "Print Screen"],
]

const list = <T,>(v: T[] | T | undefined | null): T[] => (Array.isArray(v) ? v : v ? [v] : [])
const gb = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GB`
const mb = (bytes: number) => (bytes >= 1024 ** 3 ? gb(bytes) : `${(bytes / 1024 ** 2).toFixed(1)} MB`)

function printerState(p: RemotePrinter): string {
  if (p.offline) return "offline"
  return ({ 1: "other", 2: "unknown", 3: "ready", 4: "printing", 5: "warming up", 6: "stopped", 7: "offline" } as Record<number, string>)[p.status] || "ready"
}

function InfoPanel({ s }: { s: RemoteSession }) {
  const i: RemotePcInfo | null = s.info
  if (s.infoLoading && !i) return <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Asking the PC…</div>
  if (!i) return <Button size="sm" onClick={s.askInfo}>Get PC details</Button>
  if (i.error) return <div className="text-sm text-red-600">{i.error}</div>
  const ramUsed = i.ram_total_kb && i.ram_free_kb != null ? Math.round(100 - (i.ram_free_kb / i.ram_total_kb) * 100) : null
  const uptime = i.boot ? Math.round((Date.now() - new Date(i.boot).getTime()) / 3600000) : null
  return (
    <div className="space-y-3 text-sm">
      <div className="grid grid-cols-[90px_1fr] gap-x-2 gap-y-1">
        <span className="text-muted-foreground">Computer</span><span>{i.computer} {i.model ? `· ${i.model}` : ""}</span>
        <span className="text-muted-foreground">Windows</span><span>{i.os} {i.build ? `(build ${i.build})` : ""}</span>
        <span className="text-muted-foreground">Billing app</span><span>{i.app_version}</span>
        <span className="text-muted-foreground">User</span><span>{i.user || "—"}</span>
        <span className="text-muted-foreground">Memory</span>
        <span>{i.ram_total_kb ? `${(i.ram_total_kb / 1024 ** 2).toFixed(1)} GB` : "—"}{ramUsed != null ? ` · ${ramUsed}% in use` : ""}</span>
        <span className="text-muted-foreground">Running</span><span>{uptime != null ? (uptime >= 24 ? `${Math.floor(uptime / 24)} d ${uptime % 24} h` : `${uptime} h`) : "—"} since restart</span>
        <span className="text-muted-foreground">Network</span><span>{list(i.ips).join(", ") || "—"}</span>
        <span className="text-muted-foreground">Screens</span><span>{list(i.screens).join(", ")}</span>
      </div>
      <div>
        <div className="mb-1 font-medium">Disks</div>
        {list(i.disks).map((d) => (
          <div key={d.drive} className={d.free / Math.max(1, d.size) < 0.1 ? "text-red-600" : ""}>
            {d.drive} {gb(d.free)} free of {gb(d.size)}
          </div>
        ))}
      </div>
      <div>
        <div className="mb-1 flex items-center justify-between font-medium">
          <span className="flex items-center gap-1"><Printer className="h-4 w-4" />Printers</span>
          <Button size="sm" variant="ghost" className="h-7 px-2" onClick={s.askInfo} disabled={s.infoLoading}>
            {s.infoLoading ? <Loader2 className="h-3 w-3 animate-spin" /> : "Refresh"}
          </Button>
        </div>
        {s.printerNote && <div className="mb-2 rounded bg-muted p-2 text-xs">{s.printerNote}</div>}
        <div className="space-y-2">
          {list(i.printers).map((p) => (
            <div key={p.name} className="rounded border p-2">
              <div className="flex items-center gap-2">
                <span className="font-medium">{p.name}</span>
                {p.default && <Badge variant="secondary">default</Badge>}
              </div>
              <div className="text-xs text-muted-foreground">
                <span className={printerState(p) === "offline" || printerState(p) === "stopped" ? "text-red-600" : ""}>{printerState(p)}</span>
                {" · "}{p.jobs} job{p.jobs === 1 ? "" : "s"} waiting · {p.port}
              </div>
              <div className="text-xs text-muted-foreground">{p.driver}</div>
              <div className="mt-1 flex flex-wrap gap-1">
                <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => s.printer("test", p.name)}>Test page</Button>
                <Button size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={!p.jobs} onClick={() => s.printer("clear", p.name)}>Clear stuck jobs</Button>
                {!p.default && <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => s.printer("default", p.name)}>Make default</Button>}
              </div>
            </div>
          ))}
          {list(i.printers).length === 0 && <div className="text-muted-foreground">No printers installed.</div>}
        </div>
      </div>
    </div>
  )
}

function ChatPanel({ s }: { s: RemoteSession }) {
  const [draft, setDraft] = useState("")
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight }) }, [s.chat])
  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div ref={box} className="min-h-[120px] flex-1 space-y-1 overflow-y-auto rounded border p-2 text-sm">
        {s.chat.length === 0 && <div className="text-muted-foreground">Messages show in the small remote-help window on the store PC. The cashier can reply there.</div>}
        {s.chat.map((m, i) => (
          <div key={i} className={m.from === "admin" ? "ml-auto w-fit max-w-[85%] rounded-lg bg-blue-600 px-2 py-1 text-white"
            : m.from === "store" ? "w-fit max-w-[85%] rounded-lg bg-muted px-2 py-1" : "text-center text-xs text-muted-foreground"}>
            <span className="whitespace-pre-wrap break-words">{m.text}</span>
          </div>
        ))}
      </div>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); s.sendChat(draft); setDraft("") }}>
        <Input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Message the cashier…" />
        <Button type="submit" size="sm">Send</Button>
      </form>
    </div>
  )
}

function TypePanel({ s }: { s: RemoteSession }) {
  const [text, setText] = useState("")
  const [err, setErr] = useState("")
  return (
    <div className="space-y-2 text-sm">
      <p className="text-muted-foreground">Typed on the store PC where its cursor is (click there first). New lines press Enter.</p>
      <Textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder="Text to type on the store PC" />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={!text} onClick={() => s.typeText(text)}>Type it</Button>
        <Button size="sm" variant="outline" onClick={async () => {
          setErr("")
          try {
            const t = await navigator.clipboard.readText()
            if (t) s.typeText(t)
            else setErr("Your clipboard is empty")
          } catch { setErr("The browser did not allow reading your clipboard; paste into the box instead") }
        }}><ClipboardPaste className="mr-1 h-4 w-4" />Type my clipboard</Button>
      </div>
      {err && <div className="text-xs text-red-600">{err}</div>}
    </div>
  )
}

function FilePanel({ s }: { s: RemoteSession }) {
  const input = useRef<HTMLInputElement>(null)
  const [drag, setDrag] = useState(false)
  return (
    <div className="space-y-2 text-sm">
      <div
        className={`cursor-pointer rounded border-2 border-dashed p-4 text-center ${drag ? "border-blue-500 bg-blue-50" : ""}`}
        onClick={() => input.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setDrag(true) }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); Array.from(e.dataTransfer.files).forEach(s.sendFile) }}
      >
        <FileUp className="mx-auto mb-1 h-6 w-6" />
        Drop a file here or click to choose (a printer driver, a setup…). It is saved in the store PC&apos;s
        <b> Downloads\Siri Remote</b> folder. Up to 500 MB.
      </div>
      <input ref={input} type="file" multiple className="hidden"
             onChange={(e) => { Array.from(e.target.files || []).forEach(s.sendFile); e.target.value = "" }} />
      {s.files.map((f) => (
        <div key={f.id} className="rounded border p-2">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate font-medium">{f.name}</span>
            <span className="text-xs text-muted-foreground">{mb(f.size)}</span>
          </div>
          {f.state === "sending" && (
            <div className="mt-1 h-1.5 w-full overflow-hidden rounded bg-muted">
              <div className="h-full bg-blue-600" style={{ width: `${Math.round((f.sent / Math.max(1, f.size)) * 100)}%` }} />
            </div>
          )}
          {f.state === "saved" && (
            <div className="mt-1 flex items-center justify-between gap-2 text-xs text-green-700">
              <span className="truncate" title={f.path}>Saved: {f.path}</span>
              <Button size="sm" variant="outline" className="h-6 px-2 text-xs" onClick={() => s.openFile(f.id)}>Show</Button>
            </div>
          )}
          {f.state === "failed" && <div className="mt-1 text-xs text-red-600">Not sent: {f.message}</div>}
        </div>
      ))}
    </div>
  )
}

type Menu = "display" | "keys" | null

function MenuItem({ on, children, onClick, disabled }: { on?: boolean; children: React.ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick}
            className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-white/10 disabled:opacity-40">
      <span className="w-4">{on && <Check className="h-4 w-4" />}</span>{children}
    </button>
  )
}

function BarButton({ title, active, onClick, children, badge, danger }: {
  title: string; active?: boolean; onClick: () => void; children: React.ReactNode; badge?: number; danger?: boolean
}) {
  return (
    <button type="button" title={title} aria-label={title} onClick={onClick}
            className={`relative flex h-8 w-8 items-center justify-center rounded-md transition-colors ${
              danger ? "bg-red-600 text-white hover:bg-red-700" : active ? "bg-white/25 text-white" : "text-white/90 hover:bg-white/15"}`}>
      {children}
      {!!badge && <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-red-500 px-1 text-[10px] font-bold leading-4">{badge}</span>}
    </button>
  )
}

export function RemoteScreen({ s, onClose, fill = false }: { s: RemoteSession; onClose: () => void; fill?: boolean }) {
  const { target, phase, note, stats, live, inSession, tools } = s
  const [panel, setPanel] = useState<Panel>(null)
  const [menu, setMenu] = useState<Menu>(null)
  const [collapsed, setCollapsed] = useState(false)
  const [original, setOriginal] = useState(false)
  const [isFull, setIsFull] = useState(false)
  const [seenChat, setSeenChat] = useState(0)
  const frameRef = useRef<HTMLDivElement>(null)
  const fromStore = s.chat.filter((m) => m.from === "store").length
  const unread = Math.max(0, fromStore - seenChat)

  useEffect(() => { if (!live) { setPanel(null); setMenu(null) } }, [live])
  useEffect(() => { if (panel === "chat") setSeenChat(fromStore) }, [panel, fromStore])
  useEffect(() => { if (unread > 0 && panel === null) setPanel("chat") }, [unread, panel])
  useEffect(() => { if (panel === "info" && !s.info && !s.infoLoading) s.askInfo() }, [panel]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const f = () => setIsFull(document.fullscreenElement === frameRef.current)
    document.addEventListener("fullscreenchange", f)
    return () => document.removeEventListener("fullscreenchange", f)
  }, [])

  const toggle = (p: Panel) => { setMenu(null); setPanel((cur) => (cur === p ? null : p)) }
  const toggleMenu = (m: Menu) => setMenu((cur) => (cur === m ? null : m))
  const fullScreen = () => {
    setMenu(null)
    if (document.fullscreenElement) document.exitFullscreen?.()
    else frameRef.current?.requestFullscreen?.()
  }
  const backToPicture = () => setTimeout(() => s.stageRef.current?.focus(), 30)
  const v = s.videoRef.current

  return (
    <div className={fill ? "flex h-full min-h-0 flex-col gap-2" : "space-y-2"}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Monitor className="h-5 w-5" />
          <span className="font-semibold">{target?.name}</span>
          <span className="text-sm text-muted-foreground">{target?.store_name}</span>
          <Badge variant={live ? "default" : "secondary"}>{remotePhaseLabel(phase)}</Badge>
          {stats && <span className="text-xs text-muted-foreground">{stats}</span>}
          {live && s.viewOnly && <Badge variant="outline"><Eye className="mr-1 h-3 w-3" />view only</Badge>}
        </div>
        {!inSession && <Button size="sm" variant="outline" onClick={onClose}>Close</Button>}
        {inSession && !live && (
          <Button size="sm" variant="destructive" onClick={() => s.endSession()}><PhoneOff className="mr-1 h-4 w-4" />Cancel</Button>
        )}
      </div>

      {note && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          {inSession && !live && <Loader2 className="h-4 w-4 animate-spin" />}
          {note}
        </div>
      )}

      <div ref={frameRef} className={`relative overflow-hidden rounded-md bg-black ${fill ? "min-h-0 flex-1" : ""}`}
           style={{ aspectRatio: fill || isFull ? undefined : "16 / 9" }}>
        {/* the picture: mouse and keyboard go to the store PC from here */}
        <div
          ref={s.stageRef}
          tabIndex={0}
          {...s.handlers}
          className={`absolute inset-0 outline-none ${original ? "overflow-auto" : "overflow-hidden"}`}
          style={{ cursor: live && !s.viewOnly ? "crosshair" : "default" }}
          onClick={() => setMenu(null)}
        >
          <video ref={s.videoRef} autoPlay playsInline muted
                 className={original ? "block max-w-none" : "h-full w-full object-contain"}
                 style={original && v?.videoWidth ? { width: v.videoWidth, height: v.videoHeight } : undefined} />
        </div>

        {/* no picture yet / any more: say what is happening, in the middle of the frame */}
        {!live && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center text-white/85">
            {inSession ? <Loader2 className="h-8 w-8 animate-spin" /> : <PhoneOff className="h-8 w-8 text-white/60" />}
            <div className="text-lg font-semibold">
              {phase === "asking" ? "Waiting for the cashier to press Allow"
                : phase === "allowed" || phase === "connecting" ? "Allowed — connecting to the screen…"
                : phase === "ended" ? "Session ended" : ""}
            </div>
            {phase === "asking" && <div className="max-w-md text-sm text-white/60">A small window has opened on the store PC with Allow and Deny.</div>}
            {phase === "ended" && note && <div className="max-w-md text-sm text-white/60">{note}</div>}
          </div>
        )}

        {/* the floating toolbar, top middle */}
        {live && (
          <div className="absolute left-1/2 top-0 z-20 -translate-x-1/2 select-none">
            {collapsed ? (
              <button type="button" title="Show the toolbar" onClick={() => setCollapsed(false)}
                      className="rounded-b-md bg-slate-900/80 px-3 py-0.5 text-white shadow-lg hover:bg-slate-800">
                <ChevronDown className="h-4 w-4" />
              </button>
            ) : (
              <div className="relative flex items-center gap-1 rounded-b-xl bg-slate-900/85 px-2 py-1 shadow-xl backdrop-blur">
                <BarButton title="Hide the toolbar" onClick={() => { setCollapsed(true); setMenu(null) }}><ChevronUp className="h-4 w-4" /></BarButton>
                <span className="mx-1 h-5 w-px bg-white/20" />
                <BarButton title="Display" active={menu === "display"} onClick={() => toggleMenu("display")}><MonitorCog className="h-4 w-4" /></BarButton>
                {tools && <>
                  <BarButton title="Keys" active={menu === "keys"} onClick={() => toggleMenu("keys")}><Keyboard className="h-4 w-4" /></BarButton>
                  <BarButton title="Type text" active={panel === "type"} onClick={() => toggle("type")}><ClipboardPaste className="h-4 w-4" /></BarButton>
                  <BarButton title="Send file" active={panel === "file"} onClick={() => toggle("file")}><FileUp className="h-4 w-4" /></BarButton>
                  <BarButton title="PC info & printers" active={panel === "info"} onClick={() => toggle("info")}><Info className="h-4 w-4" /></BarButton>
                  <BarButton title="Chat" active={panel === "chat"} badge={panel !== "chat" ? unread : 0} onClick={() => toggle("chat")}><MessageSquare className="h-4 w-4" /></BarButton>
                </>}
                <BarButton title={isFull ? "Leave full screen" : "Full screen"} onClick={fullScreen}>
                  {isFull ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
                </BarButton>
                <span className="mx-1 h-5 w-px bg-white/20" />
                <BarButton title="End the session" danger onClick={() => { if (document.fullscreenElement) document.exitFullscreen?.(); s.endSession() }}>
                  <PhoneOff className="h-4 w-4" />
                </BarButton>

                {menu === "display" && (
                  <div className="absolute left-0 top-full mt-1 w-64 rounded-lg bg-slate-900/95 p-1 text-white shadow-xl">
                    <div className="px-2 pb-1 pt-1 text-xs uppercase tracking-wide text-white/50">View</div>
                    <MenuItem on={!original} onClick={() => { setOriginal(false); setMenu(null); backToPicture() }}>Fit to window</MenuItem>
                    <MenuItem on={original} onClick={() => { setOriginal(true); setMenu(null); backToPicture() }}>Original size (scroll)</MenuItem>
                    <MenuItem on={s.viewOnly} onClick={() => { s.setViewOnly(!s.viewOnly); setMenu(null) }}>View only (no mouse / keys)</MenuItem>
                    <MenuItem onClick={fullScreen}>{isFull ? "Leave full screen" : "Full screen"}</MenuItem>
                    {tools && <>
                      <div className="mt-1 border-t border-white/10 px-2 pb-1 pt-2 text-xs uppercase tracking-wide text-white/50">Quality</div>
                      <MenuItem on={tools.quality === "fast"} onClick={() => s.setQuality("fast")}>Fast — for slow internet</MenuItem>
                      <MenuItem on={tools.quality === "normal"} onClick={() => s.setQuality("normal")}>Normal</MenuItem>
                      <MenuItem on={tools.quality === "sharp"} onClick={() => s.setQuality("sharp")}>Sharp — full detail</MenuItem>
                      {tools.screens.length > 1 && <>
                        <div className="mt-1 border-t border-white/10 px-2 pb-1 pt-2 text-xs uppercase tracking-wide text-white/50">Screen</div>
                        {tools.screens.map((m) => (
                          <MenuItem key={m.index} on={tools.current === m.index} onClick={() => s.setScreen(m.index)}>
                            Screen {m.index + 1}{m.primary ? " (main)" : ""} · {m.width}×{m.height}
                          </MenuItem>
                        ))}
                      </>}
                    </>}
                    {!tools && <div className="px-2 py-1 text-xs text-white/60">Quality, screens and tools need billing app 1.0.230+.</div>}
                  </div>
                )}
                {menu === "keys" && (
                  <div className="absolute left-0 top-full mt-1 max-h-80 w-64 overflow-y-auto rounded-lg bg-slate-900/95 p-1 text-white shadow-xl">
                    <div className="px-2 pb-1 pt-1 text-xs uppercase tracking-wide text-white/50">Press on the store PC</div>
                    {SHORTCUTS.map(([k, label]) => (
                      <MenuItem key={k} onClick={() => { s.pressKeys(k); setMenu(null) }}>{label}</MenuItem>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* a tool's panel, floating on the right */}
        {live && panel && (
          <div className="absolute bottom-3 right-3 top-12 z-10 flex w-80 max-w-[calc(100%-24px)] flex-col rounded-lg border bg-background p-3 text-foreground shadow-2xl">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-semibold">
                {panel === "type" ? "Type text" : panel === "file" ? "Send a file" : panel === "info" ? "PC info & printers" : "Chat with the cashier"}
              </span>
              <button onClick={() => { setPanel(null); backToPicture() }} aria-label="Close" className="rounded p-1 hover:bg-muted"><X className="h-4 w-4" /></button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {panel === "type" && <TypePanel s={s} />}
              {panel === "file" && <FilePanel s={s} />}
              {panel === "info" && <InfoPanel s={s} />}
              {panel === "chat" && <ChatPanel s={s} />}
            </div>
          </div>
        )}

        {live && !panel && !menu && (
          <div className="pointer-events-none absolute bottom-2 left-2 rounded bg-black/60 px-2 py-1 text-xs text-white">
            {s.viewOnly ? "View only: your mouse and keyboard are not sent" : "Click the picture, then use the mouse and keyboard as if you were at the store"}
          </div>
        )}
      </div>
    </div>
  )
}
