"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import DashboardLayout from "@/components/dashboard-layout"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Building, Save, User, Shield, RefreshCw, Hash, QrCode, ShieldCheck, AlertCircle, Loader2 } from "lucide-react"
import { invoke } from "@tauri-apps/api/core"
import { Badge } from "@/components/ui/badge"
import { toast } from "@/hooks/use-toast"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Package, Trash2, Mail } from "lucide-react"
import { BatchManagementTab } from "@/components/BatchManagementTab"
import { HSNManagementTab } from "@/components/HSNManagementTab"
import { AttendanceEmailSettings } from "@/components/attendance-email-settings"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { API_BASE } from "@/lib/api-base"
import { isAndroidApp, requestAndroidUpdateCheck } from "@/components/AndroidUpdateBanner"

interface SystemSettings {
  companyName: string
  companyAddress: string
  companyPhone: string
  companyEmail: string
  id?: number
  last_sync_id?: number
  last_sync_time?: string
}

interface GstRegistration {
  id: string
  gst_number: string
  state: string
  created_at?: string
  updated_at?: string
}

interface AdminUser {
  name: string
  email: string
  role: "super_admin" | "billing_user"
  assignedStores?: string[]
}

interface TwoFactorStatus {
  is_enabled?: boolean
  verified_at?: string | null
  updated_at?: string | null
}

interface SuperAdminUser {
  id: string
  name: string
  email: string
  role?: string
  twofa?: TwoFactorStatus | null
}

const BACKEND_API_BASE_URL = API_BASE.replace(/\/+$/g, "")

const backendApiUrl = (path: string): string => {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`
  return `${BACKEND_API_BASE_URL}${normalizedPath}`
}

const toNetworkErrorMessage = (error: unknown, path: string): string => {
  if (error instanceof TypeError && /Failed to fetch/i.test(error.message)) {
    return `Unable to reach backend at ${backendApiUrl(path)}. Ensure the backend is running.`
  }
  return error instanceof Error ? error.message : "Request failed"
}

const isTauriRuntime = (): boolean => typeof window !== "undefined" && "__TAURI__" in window

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

// Was: also invoke("ensure_backend_running") first to spin the local Python
// sidecar back up. That command no longer exists -- siri-api is a normal
// always-on remote service now, not something this app starts/restarts --
// so on a fetch failure there's nothing to do but wait out a transient
// blip and let the caller retry.
const ensureBackendReadyIfTauri = async (): Promise<void> => {
  if (!isTauriRuntime()) return

  // Wait briefly and verify health.
  for (let i = 0; i < 6; i++) {
    try {
      const health = await fetch(backendApiUrl("/health"), { cache: "no-store" })
      if (health.ok) return
    } catch {
      // Ignore and retry
    }
    await sleep(500)
  }
}

const fetchWithBackendRetry = async (path: string, init?: RequestInit): Promise<Response> => {
  const url = backendApiUrl(path)
  try {
    return await fetch(url, init)
  } catch (error) {
    const shouldRetry = error instanceof TypeError && /Failed to fetch/i.test(error.message) && isTauriRuntime()
    if (!shouldRetry) throw error
    await ensureBackendReadyIfTauri()
    return await fetch(url, init)
  }
}

const normalizeDataUrl = (value: unknown): string | null => {
  if (typeof value !== "string") return null
  const trimmed = value.trim()
  if (!trimmed) return null
  if (trimmed.startsWith("data:image/")) return trimmed
  // Some backends send raw base64 without the data URL prefix.
  if (/^[A-Za-z0-9+/=\r\n]+$/.test(trimmed) && trimmed.length > 100) {
    return `data:image/png;base64,${trimmed.replace(/\s+/g, "")}`
  }
  return null
}

const pickQrDataUrl = (payload: any): string | null => {
  const root = payload?.data && typeof payload.data === "object" ? payload.data : payload
  return (
    normalizeDataUrl(root?.qr_data_url) ||
    normalizeDataUrl(root?.qrDataUrl) ||
    normalizeDataUrl(root?.qr_data) ||
    normalizeDataUrl(root?.qrData) ||
    normalizeDataUrl(root?.qr_code) ||
    normalizeDataUrl(root?.qrCode)
  )
}

const pickOtpAuthUri = (payload: any): string | null => {
  const root = payload?.data && typeof payload.data === "object" ? payload.data : payload
  const value =
    root?.otp_auth ||
    root?.otpAuth ||
    root?.otp_auth_uri ||
    root?.otpAuthUri ||
    root?.otpauth ||
    null
  return typeof value === "string" && value.trim() ? value.trim() : null
}


interface UpdateStatus {
  available: boolean
  version?: string
  message: string
  notes?: string
}

interface UpdateCheckResult {
  available: boolean
  version?: string | null
  notes?: string | null
}

export default function SettingsPage() {
  const router = useRouter()
  const [currentUser, setCurrentUser] = useState<AdminUser | null>(null)
  const [settings, setSettings] = useState<SystemSettings>({
    companyName: "",
    companyAddress: "",
    companyPhone: "",
    companyEmail: "",
    id: undefined,
    last_sync_id: undefined,
    last_sync_time: undefined,
  })
  const [gstRegistrations, setGstRegistrations] = useState<GstRegistration[]>([])
  const [newGstNumber, setNewGstNumber] = useState("")
  const [newGstState, setNewGstState] = useState("")
  const [isAddingGst, setIsAddingGst] = useState(false)
  const [editingGstId, setEditingGstId] = useState<string | null>(null)
  const [editingGstDraft, setEditingGstDraft] = useState<{ gst_number: string; state: string }>({ gst_number: "", state: "" })
  const [isLoading, setIsLoading] = useState(false)
  const [selectedFlushCategory, setSelectedFlushCategory] = useState<"products" | "stores" | "users" | "bills" | "">("")
  const [isFirstConfirmOpen, setIsFirstConfirmOpen] = useState(false)
  const [isSecondConfirmOpen, setIsSecondConfirmOpen] = useState(false)
  const [adminUsers, setAdminUsers] = useState<AdminUser[]>([])
  const [adminUsersToKeep, setAdminUsersToKeep] = useState<string[]>([])
  const [superAdmins, setSuperAdmins] = useState<SuperAdminUser[]>([])
  const [selectedTwofaUser, setSelectedTwofaUser] = useState<string | null>(null)
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null)
  const [otpAuthUri, setOtpAuthUri] = useState<string | null>(null)
  const [verifyCode, setVerifyCode] = useState("")
  const [isInitiating2fa, setIsInitiating2fa] = useState(false)
  const [isVerifying2fa, setIsVerifying2fa] = useState(false)
  const [twofaMessage, setTwofaMessage] = useState<string | null>(null)
  const [isTwofaDialogOpen, setIsTwofaDialogOpen] = useState(false)

  const defaultSystemSettings: SystemSettings = {
    companyName: "Your Company Name Pvt Ltd",
    companyAddress: "123 Main St, City, State, ZIP",
    companyPhone: "+91 98765 43210",
    companyEmail: "info@yourcompany.com",
  };
  
  // Update checking states
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false)
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus | null>(null)
  const [isUpdateDialogOpen, setIsUpdateDialogOpen] = useState(false)

  useEffect(() => {
    const isLoggedIn = localStorage.getItem("adminLoggedIn")
    const userData = localStorage.getItem("adminUser")

    if (isLoggedIn !== "true" || !userData) {
      router.push("/")
      return
    }

    const user = JSON.parse(userData)
    setCurrentUser(user)

    if (user.role !== "super_admin") {
      router.push("/dashboard")
      return
    }

    loadSettings()
    fetchAdminUsers()
    fetchSuperAdmins()
    fetchGstRegistrations()
  }, [router])

  const fetchAdminUsers = async () => {
    try {
      const response = await fetchWithBackendRetry("/api/admin-users")
      if (response.ok) {
        const data = await response.json()
        const users = Array.isArray(data) ? data : Array.isArray(data?.adminUsers) ? data.adminUsers : []
        setAdminUsers(users)
      } else {
        console.error("Failed to fetch admin users:", response.statusText)
        toast({
          title: "Error",
          description: "Failed to load admin users for flush option.",
          variant: "destructive",
        })
      }
    } catch (error) {
      console.error("Failed to fetch admin users:", error)
      toast({
          title: "Error",
          description: toNetworkErrorMessage(error, "/api/admin-users"),
          variant: "destructive",
      })
    }
  }

  const fetchSuperAdmins = async () => {
    try {
      const response = await fetchWithBackendRetry("/api/2fa/super-admins")
      if (!response.ok) {
        throw new Error(response.statusText)
      }
      const data = await response.json()
      const admins = Array.isArray(data?.admins) ? data.admins : []
      setSuperAdmins(admins)
    } catch (error) {
      console.error("Failed to load super admins for 2FA:", error)
      toast({
        title: "Error",
        description: toNetworkErrorMessage(error, "/api/2fa/super-admins"),
        variant: "destructive",
      })
    }
  }

  const loadSettings = async () => {
    const mapToSystemSettings = (payload: any): SystemSettings => {
      const fetchedSystemSettings = payload?.systemSettings || payload || {}
      return {
        companyName: fetchedSystemSettings.companyName || fetchedSystemSettings.companyname || defaultSystemSettings.companyName,
        companyAddress: fetchedSystemSettings.companyAddress || fetchedSystemSettings.companyaddress || defaultSystemSettings.companyAddress,
        companyPhone: fetchedSystemSettings.companyPhone || fetchedSystemSettings.companyphone || defaultSystemSettings.companyPhone,
        companyEmail: fetchedSystemSettings.companyEmail || fetchedSystemSettings.companyemail || defaultSystemSettings.companyEmail,
        id: fetchedSystemSettings.id,
        last_sync_id: fetchedSystemSettings.last_sync_id,
        last_sync_time: fetchedSystemSettings.last_sync_time,
      }
    }

    try {
      const response = await fetchWithBackendRetry("/api/settings")
      if (response.ok) {
        const fullData = await response.json()
        setSettings(mapToSystemSettings(fullData))
        return
      }

      // If merged endpoint fails, attempt local-only settings endpoint.
      const localResponse = await fetchWithBackendRetry("/api/settings/local")
      if (localResponse.ok) {
        const localData = await localResponse.json()
        setSettings(mapToSystemSettings(localData))
      } else {
        // Fallback to default settings if API call fails
        setSettings(defaultSystemSettings)
        console.error("Failed to load settings from API, falling back to defaults:", response.statusText)
      }
    } catch (error) {
      // Fallback to default settings if API call fails
      setSettings(defaultSystemSettings)
      console.error("Failed to load settings:", error)
    }
  }

  const saveSettings = async () => {
    setIsLoading(true)
    try {
      const response = await fetchWithBackendRetry("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemSettings: settings, // `settings` already holds the systemSettings object
        }),
      })

      if (!response.ok) {
        throw new Error("Failed to save settings")
      }

      loadSettings()
      toast({
        title: "Settings Saved",
        description: "System settings have been updated successfully.",
      })
    } catch (error) {
      console.error("Error saving settings:", error)
      toast({
        title: "Error",
        description: toNetworkErrorMessage(error, "/api/settings"),
        variant: "destructive",
      })
    } finally {
      setIsLoading(false)
    }
  }

  // Handle check for updates button click - FIXED VERSION
  const handleCheckForUpdates = async () => {
    if (isAndroidApp()) {
      // the desktop updater commands don't exist on Android; the banner checks GitHub and shows the answer
      requestAndroidUpdateCheck();
      return;
    }
    console.log('Button clicked, isCheckingUpdate:', isCheckingUpdate);
    
    // Prevent multiple clicks while checking
    if (isCheckingUpdate) {
      console.log('Already checking, returning early');
      return;
    }

    console.log('Starting update check...');
    setIsCheckingUpdate(true);
    setUpdateStatus(null);

    try {
      console.log('Calling invoke...');
      const result = await invoke<UpdateCheckResult>('check_for_updates');
      console.log('Invoke result:', result);

      if (result.available && result.version) {
        setUpdateStatus({
          available: true,
          version: result.version,
          message: `Version ${result.version} is available!`,
          notes: result.notes ?? undefined,
        });
        setIsUpdateDialogOpen(true);
      } else {
        setUpdateStatus({
          available: false,
          message: 'You are on the latest version!',
        });

        toast({
          title: "No Updates Available",
          description: "You are already running the latest version.",
        });
      }
    } catch (error) {
      console.error('Failed to check for updates:', error);
      toast({
        title: "Error",
        description: `Failed to check for updates: ${error}`,
        variant: "destructive",
      });
    } finally {
      console.log('Resetting isCheckingUpdate to false');
      setIsCheckingUpdate(false);
    }
  };

  // Handle install update
  const handleInstallUpdate = async () => {
    try {
      toast({
        title: "Installing Update",
        description: "The update is being downloaded and installed. The application will restart.",
      })
      
      const result = await invoke<string>('install_update')
      
      toast({
        title: "Update Complete",
        description: result,
      })
      
      setUpdateStatus(null)
      setIsUpdateDialogOpen(false)
    } catch (error) {
      console.error('Failed to install update:', error)
      toast({
        title: "Error",
        description: `Failed to install update: ${error}`,
        variant: "destructive",
      })
    }
  }

  const resetTwofaState = () => {
    setQrDataUrl(null)
    setOtpAuthUri(null)
    setVerifyCode("")
    setTwofaMessage(null)
  }

  const openTwofaDialog = async (userId: string) => {
    setSelectedTwofaUser(userId)
    setIsTwofaDialogOpen(true)
    resetTwofaState()
    await handleInitiate2fa(userId)
  }

  const handleInitiate2fa = async (userId: string) => {
    setIsInitiating2fa(true)
    setSelectedTwofaUser(userId)
    resetTwofaState()

    try {
      const response = await fetchWithBackendRetry("/api/2fa/initiate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(currentUser?.email ? { "X-User-Id": currentUser.email } : {}),
        },
        body: JSON.stringify({ user_id: userId }),
      })

      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        throw new Error(data?.message || "Failed to start 2FA")
      }

      const qrUrl = pickQrDataUrl(data)
      const otpUri = pickOtpAuthUri(data)
      setQrDataUrl(qrUrl)
      setOtpAuthUri(otpUri)

      toast({
        title: "2FA secret created",
        description: qrUrl
          ? "Scan the QR code with an authenticator app and verify once."
          : "2FA secret created. QR image missing in response; use the OTP URI shown below.",
      })
    } catch (error) {
      console.error("Error initiating 2FA:", error)
      toast({
        title: "Error",
        description: toNetworkErrorMessage(error, "/api/2fa/initiate"),
        variant: "destructive",
      })
    } finally {
      setIsInitiating2fa(false)
    }
  }

  const handleVerify2fa = async () => {
    if (!selectedTwofaUser) {
      toast({
        title: "Select a user",
        description: "Choose a super admin to verify.",
        variant: "destructive",
      })
      return
    }

    if (!verifyCode.trim()) {
      toast({
        title: "Enter code",
        description: "Type the 6-digit code from the authenticator app.",
        variant: "destructive",
      })
      return
    }

    setIsVerifying2fa(true)
    try {
      const response = await fetchWithBackendRetry("/api/2fa/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user_id: selectedTwofaUser, code: verifyCode.trim() }),
      })

      const data = await response.json().catch(() => ({}))
      if (!response.ok || !data?.verified) {
        throw new Error(data?.message || "Verification failed")
      }

      setTwofaMessage("2FA verified and saved to Supabase.")
      setQrDataUrl(null)
      setOtpAuthUri(null)
      setVerifyCode("")
      fetchSuperAdmins()

      toast({
        title: "2FA Verified",
        description: "Verification successful. Secret stored for this user.",
      })
    } catch (error) {
      console.error("Error verifying 2FA:", error)
      setTwofaMessage(toNetworkErrorMessage(error, "/api/2fa/verify"))
      toast({
        title: "Error",
        description: toNetworkErrorMessage(error, "/api/2fa/verify"),
        variant: "destructive",
      })
    } finally {
      setIsVerifying2fa(false)
    }
  }

  const handleDelete2fa = async (userId: string) => {
    try {
      const response = await fetchWithBackendRetry("/api/2fa/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user_id: userId }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        throw new Error(data?.message || "Failed to delete 2FA")
      }
      toast({
        title: "2FA removed",
        description: "The user's 2FA secret has been deleted.",
      })
      fetchSuperAdmins()
      if (selectedTwofaUser === userId) {
        resetTwofaState()
        setIsTwofaDialogOpen(false)
      }
    } catch (error) {
      console.error("Error deleting 2FA:", error)
      toast({
        title: "Error",
        description: toNetworkErrorMessage(error, "/api/2fa/delete"),
        variant: "destructive",
      })
    }
  }

  const handleInputChange = (field: keyof SystemSettings, value: string | number) => {
    setSettings((prev) => ({
      ...prev,
      [field]: value,
    }))
  }

  const fetchGstRegistrations = async () => {
    try {
      const response = await fetchWithBackendRetry("/api/gst-registrations")
      if (!response.ok) throw new Error(response.statusText)
      const data = await response.json()
      setGstRegistrations(Array.isArray(data) ? data : [])
    } catch (error) {
      console.error("Failed to load GST registrations:", error)
      toast({
        title: "Error",
        description: toNetworkErrorMessage(error, "/api/gst-registrations"),
        variant: "destructive",
      })
    }
  }

  const handleAddGstRegistration = async () => {
    const gstNumber = newGstNumber.trim()
    const state = newGstState.trim()
    if (!gstNumber || !state) {
      toast({
        title: "Missing Fields",
        description: "Both GST number and state are required.",
        variant: "destructive",
      })
      return
    }
    setIsAddingGst(true)
    try {
      const response = await fetchWithBackendRetry("/api/gst-registrations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gst_number: gstNumber, state }),
      })
      if (!response.ok) {
        const err = await response.json().catch(() => ({}))
        throw new Error(err?.error || "Failed to add GST registration")
      }
      setNewGstNumber("")
      setNewGstState("")
      await fetchGstRegistrations()
      toast({
        title: "GST Added",
        description: `${gstNumber} (${state}) has been added.`,
      })
    } catch (error) {
      toast({
        title: "Error",
        description: error instanceof Error ? error.message : "Failed to add GST registration",
        variant: "destructive",
      })
    } finally {
      setIsAddingGst(false)
    }
  }

  const startEditGst = (row: GstRegistration) => {
    setEditingGstId(row.id)
    setEditingGstDraft({ gst_number: row.gst_number, state: row.state })
  }

  const cancelEditGst = () => {
    setEditingGstId(null)
    setEditingGstDraft({ gst_number: "", state: "" })
  }

  const saveEditGst = async (id: string) => {
    const gstNumber = editingGstDraft.gst_number.trim()
    const state = editingGstDraft.state.trim()
    if (!gstNumber || !state) {
      toast({ title: "Missing Fields", description: "Both fields are required.", variant: "destructive" })
      return
    }
    try {
      const response = await fetchWithBackendRetry(`/api/gst-registrations/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gst_number: gstNumber, state }),
      })
      if (!response.ok) {
        const err = await response.json().catch(() => ({}))
        throw new Error(err?.error || "Failed to update GST registration")
      }
      cancelEditGst()
      await fetchGstRegistrations()
      toast({ title: "GST Updated", description: "Changes saved." })
    } catch (error) {
      toast({
        title: "Error",
        description: error instanceof Error ? error.message : "Failed to update",
        variant: "destructive",
      })
    }
  }

  const deleteGstRegistration = async (id: string) => {
    try {
      const response = await fetchWithBackendRetry(`/api/gst-registrations/${id}`, {
        method: "DELETE",
      })
      if (!response.ok) {
        const err = await response.json().catch(() => ({}))
        throw new Error(err?.error || "Failed to delete GST registration")
      }
      await fetchGstRegistrations()
      toast({ title: "GST Deleted", description: "The registration has been removed." })
    } catch (error) {
      toast({
        title: "Cannot Delete",
        description: error instanceof Error ? error.message : "Failed to delete",
        variant: "destructive",
      })
    }
  }

  const handleFlushData = async () => {
    if (!selectedFlushCategory) {
      toast({
        title: "Select Category",
        description: "Please select a data category to flush.",
        variant: "destructive",
      })
      return
    }

    setIsLoading(true)
    try {
      const response = await fetchWithBackendRetry("/api/flush-data", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Admin-Role": currentUser?.role ?? "",
        },
        body: JSON.stringify({
          type: selectedFlushCategory,
          category: selectedFlushCategory,
          role: currentUser?.role ?? "",
          adminUsersToKeep: selectedFlushCategory === "users" ? adminUsersToKeep : [],
        }),
      })

      if (!response.ok) {
        let errorMessage = "Failed to flush data"
        try {
          const errData = await response.json()
          errorMessage = errData?.error || errData?.details || errorMessage
        } catch {
          // Ignore parsing errors and keep default message
        }
        throw new Error(errorMessage)
      }

      toast({
        title: "Data Flushed",
        description: `${selectedFlushCategory} data has been successfully erased.`,
      })
      setSelectedFlushCategory("")
      setAdminUsersToKeep([])
    } catch (error) {
      console.error("Error flushing data:", error)
      toast({
        title: "Error",
        description: toNetworkErrorMessage(error, "/api/flush-data"),
        variant: "destructive",
      })
    } finally {
      setIsLoading(false)
      setIsFirstConfirmOpen(false)
      setIsSecondConfirmOpen(false)
    }
  }


  if (!currentUser) {
    return <div>Loading...</div>
  }

  const selectedAdmin = selectedTwofaUser
    ? superAdmins.find((admin) => admin.id === selectedTwofaUser)
    : null

  return (
    <DashboardLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex justify-between items-start">
          <div>
            <h1 className="text-4xl font-bold text-gray-900">System Settings</h1>
            <p className="text-gray-600 mt-2">Configure system-wide settings and business information</p>
          </div>
        </div>

        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* User Info */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center">
                  <User className="h-5 w-5 mr-2" />
                  Current User
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex items-center space-x-4">
                  <div className="w-12 h-12 bg-blue-100 rounded-full flex items-center justify-center">
                    <Shield className="h-6 w-6 text-blue-600" />
                  </div>
                  <div>
                    <div className="font-medium text-lg">{currentUser.name}</div>
                    <div className="text-gray-500">{currentUser.email}</div>
                    <Badge className="mt-1 bg-red-100 text-red-800">Super Administrator</Badge>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Application Updates */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center">
                  <RefreshCw className="h-5 w-5 mr-2" />
                  Application Updates
                </CardTitle>
                <CardDescription>Keep your application up-to-date with the latest features and improvements</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
                  <div className="flex-1">
                    <p className="text-sm text-gray-600 mb-3">
                      Check for the latest version of the application and install updates automatically.
                    </p>

                    {/* Update Status Message - No Updates */}
                    {updateStatus && !updateStatus.available && (
                      <div className="p-3 bg-green-50 border border-green-200 rounded-md animate-[fadeIn_0.3s_ease-in]">
                        <div className="flex items-center">
                          <svg
                            className="w-5 h-5 text-green-600 mr-2"
                            fill="currentColor"
                            viewBox="0 0 20 20"
                          >
                            <path
                              fillRule="evenodd"
                              d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z"
                              clipRule="evenodd"
                            />
                          </svg>
                          <p className="text-green-800 text-sm font-medium">
                            {updateStatus.message}
                          </p>
                        </div>
                      </div>
                    )}
                  </div>

                  <Button
                    onClick={handleCheckForUpdates}
                    disabled={isCheckingUpdate}
                    className="sm:ml-4 w-full sm:w-auto"
                    type="button"
                  >
                    {isCheckingUpdate ? (
                      <>
                        <svg
                          className="animate-spin -ml-1 mr-2 h-4 w-4"
                          xmlns="http://www.w3.org/2000/svg"
                          fill="none"
                          viewBox="0 0 24 24"
                        >
                          <circle
                            className="opacity-25"
                            cx="12"
                            cy="12"
                            r="10"
                            stroke="currentColor"
                            strokeWidth="4"
                          />
                          <path
                            className="opacity-75"
                            fill="currentColor"
                            d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                          />
                        </svg>
                        Checking...
                      </>
                    ) : (
                      <>
                        <RefreshCw className="h-4 w-4 mr-2" />
                        Check for Updates
                      </>
                    )}
                  </Button>
                </div>

                {/* Update Available Dialog */}
                <AlertDialog open={isUpdateDialogOpen} onOpenChange={setIsUpdateDialogOpen}>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle className="flex items-center">
                        🎉 Update Available!
                      </AlertDialogTitle>
                      <AlertDialogDescription asChild>
                        {updateStatus && updateStatus.available && (
                          <div className="space-y-3">
                            <p className="text-base">
                              A new version <span className="font-semibold text-blue-600">{updateStatus.version}</span> is available!
                            </p>
                            {updateStatus.notes && (
                              <div className="max-h-40 overflow-y-auto whitespace-pre-line rounded-md border bg-muted/50 p-3 text-left text-sm text-foreground">
                                {updateStatus.notes}
                              </div>
                            )}
                            <p className="text-sm">
                              Would you like to download and install it now? The application will restart after installation.
                            </p>
                          </div>
                        )}
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Update Later</AlertDialogCancel>
                      <AlertDialogAction
                        onClick={handleInstallUpdate}
                        className="bg-blue-600 hover:bg-blue-700"
                      >
                        Update Now
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </CardContent>
            </Card>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
            {/* Company Information */}
            <Card className="xl:col-span-1">
              <CardHeader>
                <CardTitle className="flex items-center">
                  <Building className="h-5 w-5 mr-2" />
                  Company Information
                </CardTitle>
                <CardDescription>Basic company details that appear on bills and documents</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="companyName">Company Name</Label>
                  <Input
                    id="companyName"
                    value={settings.companyName}
                    onChange={(e) => handleInputChange("companyName", e.target.value)}
                    placeholder="Enter company name"
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="companyAddress">Company Address</Label>
                  <Input
                    id="companyAddress"
                    value={settings.companyAddress}
                    onChange={(e) => handleInputChange("companyAddress", e.target.value)}
                    placeholder="Enter company address"
                  />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-1 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="companyPhone">Phone Number</Label>
                    <Input
                      id="companyPhone"
                      value={settings.companyPhone}
                      onChange={(e) => handleInputChange("companyPhone", e.target.value)}
                      placeholder="Enter phone number"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="companyEmail">Email Address</Label>
                    <Input
                      id="companyEmail"
                      type="email"
                      value={settings.companyEmail}
                      onChange={(e) => handleInputChange("companyEmail", e.target.value)}
                      placeholder="Enter email address"
                    />
                  </div>
                </div>

                <div className="space-y-3 border-t pt-4">
                  <div className="flex items-center justify-between">
                    <Label className="text-base">GST Registrations</Label>
                    <p className="text-sm text-gray-500">One per state. Stores pick from these.</p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-[1fr_1fr_auto] gap-2 items-end">
                    <div className="space-y-1">
                      <Label htmlFor="newGstNumber" className="text-xs">GST Number</Label>
                      <Input
                        id="newGstNumber"
                        value={newGstNumber}
                        onChange={(e) => setNewGstNumber(e.target.value)}
                        placeholder="29ABCDE1234F1Z5"
                        className="font-mono"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="newGstState" className="text-xs">State</Label>
                      <Input
                        id="newGstState"
                        value={newGstState}
                        onChange={(e) => setNewGstState(e.target.value)}
                        placeholder="Karnataka"
                      />
                    </div>
                    <Button
                      onClick={handleAddGstRegistration}
                      disabled={isAddingGst || !newGstNumber.trim() || !newGstState.trim()}
                      className="bg-blue-600 hover:bg-blue-700"
                    >
                      {isAddingGst ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Hash className="h-4 w-4 mr-2" />}
                      Add GST
                    </Button>
                  </div>

                  {gstRegistrations.length === 0 ? (
                    <p className="text-sm text-gray-500 italic">No GST registrations yet. Add one above.</p>
                  ) : (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>GST Number</TableHead>
                          <TableHead>State</TableHead>
                          <TableHead className="text-right">Actions</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {gstRegistrations.map((row) => {
                          const isEditing = editingGstId === row.id
                          return (
                            <TableRow key={row.id}>
                              <TableCell className="font-mono">
                                {isEditing ? (
                                  <Input
                                    value={editingGstDraft.gst_number}
                                    onChange={(e) =>
                                      setEditingGstDraft((prev) => ({ ...prev, gst_number: e.target.value }))
                                    }
                                    className="font-mono"
                                  />
                                ) : (
                                  row.gst_number
                                )}
                              </TableCell>
                              <TableCell>
                                {isEditing ? (
                                  <Input
                                    value={editingGstDraft.state}
                                    onChange={(e) =>
                                      setEditingGstDraft((prev) => ({ ...prev, state: e.target.value }))
                                    }
                                  />
                                ) : (
                                  row.state
                                )}
                              </TableCell>
                              <TableCell className="text-right space-x-2">
                                {isEditing ? (
                                  <>
                                    <Button size="sm" onClick={() => saveEditGst(row.id)}>
                                      Save
                                    </Button>
                                    <Button size="sm" variant="outline" onClick={cancelEditGst}>
                                      Cancel
                                    </Button>
                                  </>
                                ) : (
                                  <>
                                    <Button size="sm" variant="outline" onClick={() => startEditGst(row)}>
                                      Edit
                                    </Button>
                                    <AlertDialog>
                                      <AlertDialogTrigger asChild>
                                        <Button size="sm" variant="destructive">
                                          <Trash2 className="h-4 w-4" />
                                        </Button>
                                      </AlertDialogTrigger>
                                      <AlertDialogContent>
                                        <AlertDialogHeader>
                                          <AlertDialogTitle>Delete GST registration?</AlertDialogTitle>
                                          <AlertDialogDescription>
                                            {row.gst_number} ({row.state}) will be removed. Stores already
                                            assigned to this GST must be reassigned first.
                                          </AlertDialogDescription>
                                        </AlertDialogHeader>
                                        <AlertDialogFooter>
                                          <AlertDialogCancel>Cancel</AlertDialogCancel>
                                          <AlertDialogAction
                                            onClick={() => deleteGstRegistration(row.id)}
                                            className="bg-red-600 hover:bg-red-700"
                                          >
                                            Delete
                                          </AlertDialogAction>
                                        </AlertDialogFooter>
                                      </AlertDialogContent>
                                    </AlertDialog>
                                  </>
                                )}
                              </TableCell>
                            </TableRow>
                          )
                        })}
                      </TableBody>
                    </Table>
                  )}
                </div>

                <div className="pt-2">
                  <Button onClick={saveSettings} disabled={isLoading} className="bg-green-600 hover:bg-green-700 shadow-lg">
                    <Save className="h-4 w-4 mr-2" />
                    {isLoading ? "Saving Data..." : "Save Data"}
                  </Button>
                </div>
              </CardContent>
            </Card>

            {/* Batch Management and Flush Data */}
            <Card className="xl:col-span-2">
              <CardHeader>
                <CardTitle className="flex items-center">
                  <Package className="h-5 w-5 mr-2" />
                  Batch Management & Data Utilities
                </CardTitle>
                <CardDescription>Manage product batches and advanced data operations.</CardDescription>
              </CardHeader>
              <CardContent>
                <Tabs defaultValue="batches" className="w-full">
                <TabsList className="grid w-full grid-cols-5">
                  <TabsTrigger value="batches">
                    <Package className="h-4 w-4 mr-2" />
                    Batch Management
                  </TabsTrigger>
                  <TabsTrigger value="hsn">
                    <Hash className="h-4 w-4 mr-2" />
                    HSN Codes
                  </TabsTrigger>
                  <TabsTrigger value="twofa">
                    <ShieldCheck className="h-4 w-4 mr-2" />
                    2FA
                  </TabsTrigger>
                  <TabsTrigger value="attendance-email">
                    <Mail className="h-4 w-4 mr-2" />
                    Attendance email
                  </TabsTrigger>
                  <TabsTrigger value="flush">
                    <Trash2 className="h-4 w-4 mr-2" />
                    Flush Data
                  </TabsTrigger>
                </TabsList>
                  <TabsContent value="batches" className="space-y-6">
                    <BatchManagementTab />
                  </TabsContent>
                <TabsContent value="hsn" className="space-y-6">
                  <HSNManagementTab />
                </TabsContent>

                <TabsContent value="twofa" className="space-y-6">
                    <Card>
                      <CardHeader>
                        <CardTitle className="flex items-center">
                          <ShieldCheck className="h-5 w-5 mr-2" />
                          Two-Factor Authentication
                        </CardTitle>
                        <CardDescription>
                          Generate a QR code for a super admin, verify once, and store the secret in Supabase. One secret per user.
                        </CardDescription>
                      </CardHeader>
                      <CardContent className="space-y-4">
                        <div className={superAdmins.length > 4 ? "max-h-[320px] overflow-y-auto rounded-md border" : ""}>
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Name</TableHead>
                              <TableHead>Email</TableHead>
                              <TableHead>Status</TableHead>
                              <TableHead className="text-right">Actions</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {superAdmins.length === 0 && (
                              <TableRow>
                                <TableCell colSpan={4} className="text-center text-gray-500">
                                  No super admin users found.
                                </TableCell>
                              </TableRow>
                            )}
                            {superAdmins.map((admin) => {
                              const status = admin.twofa?.is_enabled
                                ? "Verified"
                                : admin.twofa
                                  ? "Pending verification"
                                  : "Not set"
                              return (
                                <TableRow key={admin.id}>
                                  <TableCell className="font-medium">{admin.name}</TableCell>
                                  <TableCell className="text-gray-600">{admin.email}</TableCell>
                                  <TableCell>
                                    {status === "Verified" && <Badge className="bg-green-100 text-green-800">Verified</Badge>}
                                    {status === "Pending verification" && <Badge className="bg-amber-100 text-amber-800">Pending</Badge>}
                                    {status === "Not set" && <Badge variant="outline">Not set</Badge>}
                                  </TableCell>
                                  <TableCell className="text-right space-x-2">
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      onClick={() => openTwofaDialog(admin.id)}
                                      disabled={isInitiating2fa && selectedTwofaUser === admin.id}
                                    >
                                      {isInitiating2fa && selectedTwofaUser === admin.id ? (
                                        <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                                      ) : (
                                        <QrCode className="h-4 w-4 mr-2" />
                                      )}
                                      Setup / Verify
                                    </Button>
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="text-red-600 hover:text-red-700"
                                      onClick={() => handleDelete2fa(admin.id)}
                                    >
                                      Remove 2FA
                                    </Button>
                                  </TableCell>
                                </TableRow>
                              )
                            })}
                          </TableBody>
                        </Table>
                        </div>

                        <Dialog open={isTwofaDialogOpen} onOpenChange={(open) => {
                          setIsTwofaDialogOpen(open)
                          if (!open) {
                            resetTwofaState()
                            setSelectedTwofaUser(null)
                          }
                        }}>
                          <DialogContent className="max-w-3xl">
                            <DialogHeader>
                              <DialogTitle className="flex items-center gap-2">
                                <ShieldCheck className="h-5 w-5" />
                                Setup 2FA for {selectedAdmin?.name || "User"}
                              </DialogTitle>
                              <DialogDescription>
                                Scan the QR code, then enter a single 6-digit code to verify and save the secret.
                              </DialogDescription>
                            </DialogHeader>

                            {qrDataUrl || otpAuthUri ? (
                              <div className="grid gap-6 lg:grid-cols-3 items-start">
                                <div className="lg:col-span-1 flex flex-col items-center">
                                  {qrDataUrl ? (
                                    <img
                                      src={qrDataUrl}
                                      alt="2FA QR code"
                                      className="h-56 w-56 rounded-md border bg-white shadow-sm"
                                    />
                                  ) : (
                                    <div className="h-56 w-56 rounded-md border bg-gray-50 text-gray-600 text-xs flex items-center justify-center text-center p-4">
                                      QR image not available from backend response.
                                    </div>
                                  )}
                                  {otpAuthUri && (
                                    <p className="mt-3 text-xs text-gray-500 break-all text-center">
                                      {otpAuthUri}
                                    </p>
                                  )}
                                </div>

                                <div className="lg:col-span-2 space-y-3">
                                  <div className="flex items-center space-x-2">
                                    <AlertCircle className="h-4 w-4 text-blue-600" />
                                    <p className="text-sm text-gray-700">
                                      Enter the current code from the authenticator app. On success the secret is stored in Supabase.
                                    </p>
                                  </div>
                                  <div className="space-y-2">
                                    <Label htmlFor="verify-code">Authenticator Code</Label>
                                    <Input
                                      id="verify-code"
                                      value={verifyCode}
                                      onChange={(e) => setVerifyCode(e.target.value)}
                                      placeholder="123456"
                                      maxLength={6}
                                      inputMode="numeric"
                                    />
                                  </div>
                                  <div className="flex gap-3">
                                    <Button onClick={handleVerify2fa} disabled={isVerifying2fa}>
                                      {isVerifying2fa ? (
                                        <>
                                          <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                                          Verifying...
                                        </>
                                      ) : (
                                        <>
                                          <ShieldCheck className="h-4 w-4 mr-2" />
                                          Verify & Enable
                                        </>
                                      )}
                                    </Button>
                                    <Button
                                      variant="outline"
                                      disabled={isVerifying2fa}
                                      onClick={() => {
                                        resetTwofaState()
                                        if (selectedTwofaUser) handleInitiate2fa(selectedTwofaUser)
                                      }}
                                    >
                                      Regenerate QR
                                    </Button>
                                  </div>
                                  {twofaMessage && (
                                    <p className={`text-sm ${twofaMessage.toLowerCase().includes("verified") ? "text-green-700" : "text-red-600"}`}>
                                      {twofaMessage}
                                    </p>
                                  )}
                                  <div className="pt-2 border-t">
                                    <Button
                                      variant="ghost"
                                      className="text-red-600 hover:text-red-700"
                                      onClick={() => selectedTwofaUser && handleDelete2fa(selectedTwofaUser)}
                                    >
                                      Remove 2FA for this user
                                    </Button>
                                  </div>
                                </div>
                              </div>
                            ) : (
                              <div className="flex items-center justify-center py-10 text-sm text-gray-500">
                                {isInitiating2fa ? (
                                  <div className="flex items-center gap-2">
                                    <Loader2 className="h-4 w-4 animate-spin" />
                                    Generating QR code...
                                  </div>
                                ) : (
                                  "Select a user to start 2FA setup."
                                )}
                              </div>
                            )}
                          </DialogContent>
                        </Dialog>
                      </CardContent>
                    </Card>
                  </TabsContent>

                  <TabsContent value="attendance-email" className="space-y-6">
                    <AttendanceEmailSettings />
                  </TabsContent>

                  <TabsContent value="flush" className="space-y-6">
                    <Card>
                      <CardHeader>
                        <CardTitle className="flex items-center">
                          <Trash2 className="h-5 w-5 mr-2" />
                          Flush Data
                        </CardTitle>
                        <CardDescription>Permanently delete data from selected categories.</CardDescription>
                      </CardHeader>
                      <CardContent className="space-y-4">
                        <div className="space-y-2">
                          <Label htmlFor="flush-category">Select Data Category to Flush</Label>
                          <Select
                            value={selectedFlushCategory}
                            onValueChange={(value: "products" | "stores" | "users" | "bills" | "") =>
                              setSelectedFlushCategory(value)
                            }
                          >
                            <SelectTrigger id="flush-category">
                              <SelectValue placeholder="Select category" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="products">Products</SelectItem>
                              <SelectItem value="stores">Stores</SelectItem>
                              <SelectItem value="users">Users</SelectItem>
                              <SelectItem value="bills">Bills</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>

                        {selectedFlushCategory === "users" && (
                          <div className="space-y-2">
                            <Label>Select Admin Users to Keep</Label>
                            <div
                              className={`grid grid-cols-1 sm:grid-cols-2 gap-2 ${
                                adminUsers.length > 4 ? "max-h-[220px] overflow-y-auto pr-2" : ""
                              }`}
                            >
                              {adminUsers.map((admin) => (
                                <div key={admin.email} className="flex items-center space-x-2">
                                  <input
                                    type="checkbox"
                                    id={`admin-${admin.email}`}
                                    checked={adminUsersToKeep.includes(admin.email)}
                                    onChange={(e) => {
                                      if (e.target.checked) {
                                        setAdminUsersToKeep((prev) => [...prev, admin.email])
                                      } else {
                                        setAdminUsersToKeep((prev) =>
                                          prev.filter((email) => email !== admin.email)
                                        )
                                      }
                                    }}
                                    className="h-4 w-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500"
                                  />
                                  <Label htmlFor={`admin-${admin.email}`} className="font-normal">
                                    {admin.name} ({admin.email})
                                  </Label>
                                </div>
                              ))}
                            </div>
                            <p className="text-sm text-gray-500">
                              Selected admin users will NOT be deleted. All other users will be erased.
                            </p>
                          </div>
                        )}

                        <AlertDialog open={isFirstConfirmOpen} onOpenChange={setIsFirstConfirmOpen}>
                          <AlertDialogTrigger asChild>
                            <Button
                              variant="destructive"
                              disabled={!selectedFlushCategory || isLoading}
                              className="w-full"
                            >
                              Flush Selected Data
                            </Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>Are you absolutely sure?</AlertDialogTitle>
                              <AlertDialogDescription>
                                This action cannot be undone. This will permanently delete all{" "}
                                <span className="font-bold text-red-600">{selectedFlushCategory}</span> data.
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel>Cancel</AlertDialogCancel>
                              <AlertDialogAction
                                onClick={() => {
                                  setIsSecondConfirmOpen(true)
                                }}
                                className="bg-red-600 hover:bg-red-700"
                              >
                                Continue
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>

                        <AlertDialog open={isSecondConfirmOpen} onOpenChange={setIsSecondConfirmOpen}>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>Final Confirmation: Erase Data?</AlertDialogTitle>
                              <AlertDialogDescription>
                                You are about to permanently erase ALL{" "}
                                <span className="font-bold text-red-600">{selectedFlushCategory}</span> data. This
                                includes all associated records in the database. This action is irreversible.
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel>Cancel</AlertDialogCancel>
                              <AlertDialogAction
                                onClick={handleFlushData}
                                className="bg-red-600 hover:bg-red-700"
                              >
                                I Understand, Erase Data
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      </CardContent>
                    </Card>
                  </TabsContent>
                </Tabs>
              </CardContent>
            </Card>
          </div>
        </div>
      </div>

      <style jsx>{`
        @keyframes fadeIn {
          from {
            opacity: 0;
            transform: translateY(-10px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }
      `}</style>
    </DashboardLayout>
  )
}
