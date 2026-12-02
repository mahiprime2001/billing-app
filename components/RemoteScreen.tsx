"use client"

/** The store PC's screen for one remote-help session: status line, Full screen / End, and the live picture. */
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Loader2, Maximize2, Monitor, PhoneOff } from "lucide-react"
import { remotePhaseLabel, type RemoteSession } from "@/hooks/useRemoteSession"

export function RemoteScreen({ s, onClose, fill = false }: { s: RemoteSession; onClose: () => void; fill?: boolean }) {
  const { target, phase, note, stats, live, inSession } = s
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
      {note && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          {inSession && !live && <Loader2 className="h-4 w-4 animate-spin" />}
          {note}
        </div>
      )}
      <div
        ref={s.stageRef}
        tabIndex={0}
        {...s.handlers}
        className={`relative w-full overflow-hidden rounded-md bg-black outline-none focus:ring-2 focus:ring-blue-500 ${fill ? "min-h-0 flex-1" : ""}`}
        style={{ aspectRatio: fill ? undefined : "16 / 9", cursor: live ? "crosshair" : "default" }}
      >
        <video ref={s.videoRef} autoPlay playsInline muted className="h-full w-full object-contain" />
        {live && (
          <div className="pointer-events-none absolute bottom-2 left-2 rounded bg-black/60 px-2 py-1 text-xs text-white">
            Click the picture, then use the mouse and keyboard as if you were at the store
          </div>
        )}
      </div>
    </div>
  )
}
