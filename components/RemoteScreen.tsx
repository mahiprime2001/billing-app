"use client"

/**
 * The store PC's screen for one remote-help session: status line, tools, Full screen / End, and the live picture.
 * Tools (billing app 1.0.230+): shortcuts, type text, send a file, PC info + printers, chat, quality, screen.
 */
import { useEffect, useRef, useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Input } from "@/components/ui/input"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  ClipboardPaste, FileUp, Info, Keyboard, Loader2, Maximize2, MessageSquare, Monitor, PhoneOff, Printer, X,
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
        {s.chat.length === 0 && <div className="text-muted-foreground">Messages show on the store PC, under its red bar. The cashier can reply.</div>}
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

export function RemoteScreen({ s, onClose, fill = false }: { s: RemoteSession; onClose: () => void; fill?: boolean }) {
  const { target, phase, note, stats, live, inSession, tools } = s
  const [panel, setPanel] = useState<Panel>(null)
  const [seenChat, setSeenChat] = useState(0)
  const fromStore = s.chat.filter((m) => m.from === "store").length
  const unread = Math.max(0, fromStore - seenChat)

  useEffect(() => { if (!live) setPanel(null) }, [live])
  useEffect(() => { if (panel === "chat") setSeenChat(fromStore) }, [panel, fromStore])
  useEffect(() => { if (unread > 0 && panel === null) setPanel("chat") }, [unread, panel])
  useEffect(() => { if (panel === "info" && !s.info && !s.infoLoading) s.askInfo() }, [panel]) // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (p: Panel) => setPanel((cur) => (cur === p ? null : p))
  const tb = (p: Panel) => (panel === p ? "secondary" : "outline") as "secondary" | "outline"

  return (
    <div className={fill ? "flex h-full min-h-0 flex-col gap-3" : "space-y-3"}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Monitor className="h-5 w-5" />
          <span className="font-semibold">{target?.name}</span>
          <span className="text-sm text-muted-foreground">{target?.store_name}</span>
          <Badge variant={live ? "default" : "secondary"}>{remotePhaseLabel(phase)}</Badge>
          {stats && <span className="text-xs text-muted-foreground">{stats}</span>}
        </div>
        <div className="flex gap-2">
          {live && (
            <Button size="sm" variant="outline" onClick={() => s.stageRef.current?.requestFullscreen?.()}>
              <Maximize2 className="mr-1 h-4 w-4" />Full screen
            </Button>
          )}
          {inSession ? (
            <Button size="sm" variant="destructive" onClick={() => s.endSession()}>
              <PhoneOff className="mr-1 h-4 w-4" />End
            </Button>
          ) : (
            <Button size="sm" variant="outline" onClick={onClose}>Close</Button>
          )}
        </div>
      </div>

      {live && tools && (
        <div className="flex flex-wrap items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline"><Keyboard className="mr-1 h-4 w-4" />Keys</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuLabel>Press on the store PC</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {SHORTCUTS.map(([k, label]) => <DropdownMenuItem key={k} onSelect={() => s.pressKeys(k)}>{label}</DropdownMenuItem>)}
            </DropdownMenuContent>
          </DropdownMenu>
          <Button size="sm" variant={tb("type")} onClick={() => toggle("type")}><ClipboardPaste className="mr-1 h-4 w-4" />Type text</Button>
          <Button size="sm" variant={tb("file")} onClick={() => toggle("file")}><FileUp className="mr-1 h-4 w-4" />Send file</Button>
          <Button size="sm" variant={tb("info")} onClick={() => toggle("info")}><Info className="mr-1 h-4 w-4" />PC info &amp; printers</Button>
          <Button size="sm" variant={tb("chat")} onClick={() => toggle("chat")}>
            <MessageSquare className="mr-1 h-4 w-4" />Chat{unread > 0 && panel !== "chat" ? ` (${unread})` : ""}
          </Button>
          <div className="ml-auto flex items-center gap-2 text-sm">
            {tools.screens.length > 1 && (
              <select className="h-8 rounded-md border bg-background px-2" value={tools.current}
                      onChange={(e) => s.setScreen(Number(e.target.value))} title="Which screen of the store PC">
                {tools.screens.map((m) => (
                  <option key={m.index} value={m.index}>Screen {m.index + 1}{m.primary ? " (main)" : ""} · {m.width}×{m.height}</option>
                ))}
              </select>
            )}
            <select className="h-8 rounded-md border bg-background px-2" value={tools.quality}
                    onChange={(e) => s.setQuality(e.target.value as "fast" | "normal" | "sharp")} title="Picture quality">
              <option value="fast">Fast (slow internet)</option>
              <option value="normal">Normal</option>
              <option value="sharp">Sharp (more data)</option>
            </select>
          </div>
        </div>
      )}
      {live && !tools && (
        <div className="text-xs text-muted-foreground">
          Tools (keys, files, printers, chat) need billing app 1.0.230 or newer on this PC.
        </div>
      )}

      {note && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          {inSession && !live && <Loader2 className="h-4 w-4 animate-spin" />}
          {note}
        </div>
      )}
      <div className={`flex gap-3 ${fill ? "min-h-0 flex-1" : ""}`}>
        <div
          ref={s.stageRef}
          tabIndex={0}
          {...s.handlers}
          className={`relative min-w-0 flex-1 overflow-hidden rounded-md bg-black outline-none focus:ring-2 focus:ring-blue-500 ${fill ? "min-h-0" : ""}`}
          style={{ aspectRatio: fill ? undefined : "16 / 9", cursor: live ? "crosshair" : "default" }}
        >
          <video ref={s.videoRef} autoPlay playsInline muted className="h-full w-full object-contain" />
          {live && (
            <div className="pointer-events-none absolute bottom-2 left-2 rounded bg-black/60 px-2 py-1 text-xs text-white">
              Click the picture, then use the mouse and keyboard as if you were at the store
            </div>
          )}
        </div>
        {live && panel && (
          <div className="flex w-80 shrink-0 flex-col rounded-md border p-3" style={{ maxHeight: fill ? undefined : 600 }}>
            <div className="mb-2 flex items-center justify-between">
              <span className="font-semibold">
                {panel === "type" ? "Type text" : panel === "file" ? "Send a file" : panel === "info" ? "PC info & printers" : "Chat with the cashier"}
              </span>
              <button onClick={() => setPanel(null)} aria-label="Close" className="rounded p-1 hover:bg-muted"><X className="h-4 w-4" /></button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {panel === "type" && <TypePanel s={s} />}
              {panel === "file" && <FilePanel s={s} />}
              {panel === "info" && <InfoPanel s={s} />}
              {panel === "chat" && <ChatPanel s={s} />}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
