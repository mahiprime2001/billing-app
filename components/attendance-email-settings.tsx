"use client"

// Settings > Attendance email: the daily "who has not scanned in" email. Everything is kept by siri-api
// (routes/attendance_report.py, report_settings.py); the mailbox password is only ever sent, never shown back.
import { useCallback, useEffect, useState } from "react"
import { Loader2, Mail, Send, Trash2, Plus } from "lucide-react"
import { API_BASE } from "@/lib/api-base"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { toast } from "@/hooks/use-toast"

const BASE = `${API_BASE}/api/attendance/admin/morning-report`

type Recipient = { id: string; email: string; name: string; active: boolean }
type Settings = {
  senderEmail: string
  passwordSaved: boolean
  passwordReadable: boolean
  cutoff: string
  enabled: boolean
  recipients: Recipient[]
  mailReady: boolean
  lastSent: string | null
}

async function call(path: string, init?: RequestInit): Promise<any> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body?.error || body?.message || `HTTP ${res.status}`)
  return body
}

export function AttendanceEmailSettings() {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [loadError, setLoadError] = useState("")
  const [sender, setSender] = useState("")
  const [password, setPassword] = useState("")
  const [cutoff, setCutoff] = useState("11:00")
  const [newEmail, setNewEmail] = useState("")
  const [newName, setNewName] = useState("")
  const [busy, setBusy] = useState<string>("")

  const apply = useCallback((s: Settings) => {
    setSettings(s)
    setSender(s.senderEmail)
    setCutoff(s.cutoff)
  }, [])

  const load = useCallback(async () => {
    try {
      setLoadError("")
      apply(await call("/settings"))
    } catch (e: any) {
      setLoadError(e?.message || "Could not load the email settings")
    }
  }, [apply])

  useEffect(() => {
    void load()
  }, [load])

  const run = async (what: string, fn: () => Promise<void>) => {
    setBusy(what)
    try {
      await fn()
    } catch (e: any) {
      toast({ title: "Not saved", description: e?.message || "Something went wrong", variant: "destructive" })
    } finally {
      setBusy("")
    }
  }

  const saveMailbox = () =>
    run("mailbox", async () => {
      const body: Record<string, unknown> = { senderEmail: sender.trim(), cutoff: cutoff.trim() }
      if (password) body.password = password
      apply(await call("/settings", { method: "PUT", body: JSON.stringify(body) }))
      setPassword("")
      toast({ title: "Saved", description: "Attendance email settings saved." })
    })

  const setEnabled = (enabled: boolean) =>
    run("enabled", async () => {
      apply(await call("/settings", { method: "PUT", body: JSON.stringify({ enabled }) }))
    })

  const addRecipient = () =>
    run("add", async () => {
      await call("/recipients", { method: "POST", body: JSON.stringify({ email: newEmail.trim(), name: newName.trim() }) })
      setNewEmail("")
      setNewName("")
      await load()
    })

  const toggleRecipient = (r: Recipient) =>
    run(`r-${r.id}`, async () => {
      await call(`/recipients/${r.id}`, { method: "PATCH", body: JSON.stringify({ active: !r.active }) })
      await load()
    })

  const removeRecipient = (r: Recipient) => {
    if (!confirm(`Stop sending the attendance email to ${r.email}?`)) return
    void run(`r-${r.id}`, async () => {
      await call(`/recipients/${r.id}`, { method: "DELETE" })
      await load()
    })
  }

  const sendTest = () =>
    run("test", async () => {
      const r = await call("/test", { method: "POST", body: "{}" })
      toast({ title: "Test email sent", description: `Sent to ${r.recipients} address(es). Check the inbox (and spam).` })
    })

  if (loadError) {
    return (
      <Card>
        <CardContent className="py-6 space-y-3">
          <p className="text-sm text-red-600">{loadError}</p>
          <Button variant="outline" onClick={() => void load()}>Try again</Button>
        </CardContent>
      </Card>
    )
  }
  if (!settings) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground py-6">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading…
      </div>
    )
  }

  const activeCount = settings.recipients.filter((r) => r.active).length

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center justify-between">
            <span className="flex items-center"><Mail className="h-5 w-5 mr-2" />Daily attendance email</span>
            <span className="flex items-center gap-2 text-sm font-normal">
              {settings.enabled ? "On" : "Off"}
              <Switch checked={settings.enabled} disabled={busy === "enabled"} onCheckedChange={(v) => void setEnabled(v)} />
            </span>
          </CardTitle>
          <CardDescription>
            Every day at the time below, everyone on the list gets an email of who has not scanned in yet, shop by shop.
            {settings.lastSent ? ` Last sent: ${settings.lastSent}.` : " Not sent yet."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 md:grid-cols-3">
            <div className="space-y-2">
              <Label htmlFor="ae-sender">Send from (mailbox)</Label>
              <Input id="ae-sender" type="email" placeholder="attendance@ifleon.com" value={sender}
                     onChange={(e) => setSender(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="ae-password">Mailbox password</Label>
              <Input id="ae-password" type="password" autoComplete="new-password" value={password}
                     placeholder={settings.passwordSaved ? "Saved - type only to change it" : "Not set"}
                     onChange={(e) => setPassword(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="ae-time">Report time (India)</Label>
              <Input id="ae-time" type="time" value={cutoff} onChange={(e) => setCutoff(e.target.value)} />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => void saveMailbox()} disabled={busy === "mailbox"}>
              {busy === "mailbox" && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Save
            </Button>
            <Button variant="outline" onClick={() => void sendTest()} disabled={busy === "test" || !settings.mailReady || activeCount === 0}>
              {busy === "test" ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Send className="h-4 w-4 mr-2" />}
              Send a test email
            </Button>
            {settings.mailReady
              ? <Badge variant="outline" className="text-green-700 border-green-300">Mailbox ready</Badge>
              : <Badge variant="outline" className="text-amber-700 border-amber-300">Mailbox not set</Badge>}
            {settings.passwordSaved && !settings.passwordReadable && (
              <Badge variant="outline" className="text-red-700 border-red-300">Password needs to be entered again</Badge>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Who gets it</CardTitle>
          <CardDescription>{activeCount} active. Pause someone to stop it for a while without removing them.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Input className="max-w-xs" type="email" placeholder="email@example.com" value={newEmail}
                   onChange={(e) => setNewEmail(e.target.value)}
                   onKeyDown={(e) => { if (e.key === "Enter" && newEmail.trim()) void addRecipient() }} />
            <Input className="max-w-[12rem]" placeholder="Name (optional)" value={newName}
                   onChange={(e) => setNewName(e.target.value)} />
            <Button onClick={() => void addRecipient()} disabled={!newEmail.trim() || busy === "add"}>
              <Plus className="h-4 w-4 mr-1" />Add
            </Button>
          </div>
          {settings.recipients.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nobody yet. Add at least one email address.</p>
          ) : (
            <div className="divide-y rounded-md border">
              {settings.recipients.map((r) => (
                <div key={r.id} className="flex items-center justify-between gap-3 px-3 py-2">
                  <div className="min-w-0">
                    <div className={`truncate ${r.active ? "" : "text-muted-foreground line-through"}`}>{r.email}</div>
                    {r.name && <div className="text-xs text-muted-foreground">{r.name}</div>}
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="flex items-center gap-2 text-xs text-muted-foreground">
                      {r.active ? "Active" : "Paused"}
                      <Switch checked={r.active} disabled={busy === `r-${r.id}`} onCheckedChange={() => void toggleRecipient(r)} />
                    </span>
                    <Button variant="ghost" size="icon" aria-label={`Remove ${r.email}`} onClick={() => removeRecipient(r)}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
