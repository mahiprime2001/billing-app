// Attendance management through siri-api (/api/attendance/manage/*), admin-only.
// The login token is added by the app-wide fetch patch (components/AppProviders.tsx),
// so this is a plain fetch. Errors come back as Error with siri-api's plain message.
import { API_BASE } from "./api-base"

const BASE = `${API_BASE}/api/attendance/manage`

export async function attendanceApi<T>(
  path: string,
  init?: { method?: "GET" | "POST" | "PATCH" | "DELETE"; body?: unknown },
): Promise<T> {
  const method = init?.method ?? "GET"
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: init?.body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
  })
  let data: unknown = null
  try {
    data = await response.json()
  } catch {
    /* empty or not JSON */
  }
  if (!response.ok) {
    const message = (data as { error?: string } | null)?.error
    throw new Error(message || `The server answered ${response.status}`)
  }
  return data as T
}

export function attendanceDataPath(store: string, from: string, to: string): string {
  const q = new URLSearchParams({ store: store || "all", from, to })
  return `/data?${q.toString()}`
}
