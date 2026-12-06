/**
 * Remote help opens in a window of its own (like RustDesk), one per store PC: app/remote-session/page.tsx.
 * In the desktop app that is a Tauri window (capability "remote-windows" for labels remote-*); in a plain browser a
 * popup window. Opening the same PC again brings its window to the front instead of a second one.
 */

export const REMOTE_WINDOW_PATH = "/remote-session"

/** True inside a remote-help window: the main window's updater, idle logout, sync and heartbeat stay out of it. */
export function isRemoteWindow(): boolean {
  return typeof window !== "undefined" && window.location.pathname.replace(/\.html$/, "").startsWith(REMOTE_WINDOW_PATH)
}

/** Window labels allow letters, digits and - / : _ only. */
export function remoteWindowLabel(deviceId: string): string {
  return `remote-${deviceId.replace(/[^a-zA-Z0-9_-]/g, "_")}`
}

export function remoteWindowUrl(deviceId: string): string {
  return `${REMOTE_WINDOW_PATH}?device=${encodeURIComponent(deviceId)}`
}

const inTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window

export async function openRemoteWindow(pc: { device_id: string; name: string; store_name?: string }): Promise<void> {
  const label = remoteWindowLabel(pc.device_id)
  const url = remoteWindowUrl(pc.device_id)
  const title = `${pc.store_name ? `${pc.store_name} · ` : ""}${pc.name} — Remote help`
  if (!inTauri()) {
    const w = window.open(url, label, "popup,width=1280,height=820")
    w?.focus()
    return
  }
  const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow")
  const open = await WebviewWindow.getByLabel(label)
  if (open) {
    await open.unminimize().catch(() => {})
    await open.setFocus().catch(() => {})
    return
  }
  await new Promise<void>((resolve, reject) => {
    const w = new WebviewWindow(label, { url, title, width: 1280, height: 820, minWidth: 720, minHeight: 480, center: true, focus: true })
    w.once("tauri://created", () => resolve())
    w.once("tauri://error", (e) => reject(new Error(`The remote-help window could not open: ${JSON.stringify(e.payload)}`)))
  })
}

/** Close this remote-help window (after the session). */
export async function closeThisWindow(): Promise<void> {
  if (inTauri()) {
    const { getCurrentWindow } = await import("@tauri-apps/api/window")
    await getCurrentWindow().close()
  } else {
    window.close()
  }
}
