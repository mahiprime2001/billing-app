package com.siriadmin.dev

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.webkit.JavascriptInterface
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

/**
 * In-app update for the tablet (window.SiriApkUpdater in the page; used by components/AndroidUpdateBanner.tsx).
 * start(url) downloads the new APK from this app's GitHub releases into the app's cache folder (no browser,
 * nothing in Downloads), then opens Android's installer; the person taps Install once. Android never lets an
 * app outside a store update itself silently, so that one tap stays. The APK is signed with the same release
 * key as this app, otherwise Android refuses it.
 */
class ApkUpdater(private val activity: Activity) {
  companion object {
    private const val ALLOWED = "https://github.com/mahiprime2001/billing-app/releases/download/"
  }

  @Volatile private var state = "idle" // idle | downloading | ready | failed
  @Volatile private var done = 0L
  @Volatile private var total = -1L
  @Volatile private var error = ""

  private fun apk(): File = File(File(activity.cacheDir, "updates").apply { mkdirs() }, "update.apk")

  /** Starts the download (only from this app's own GitHub releases). false = refused. */
  @JavascriptInterface
  fun start(url: String): Boolean {
    if (!url.startsWith(ALLOWED) || !url.endsWith(".apk")) return false
    synchronized(this) {
      if (state == "downloading") return true
      state = "downloading"; done = 0; total = -1; error = ""
    }
    thread(name = "apk-update") {
      try {
        val target = apk()
        val part = File(target.parentFile, "update.apk.part")
        val conn = URL(url).openConnection() as HttpURLConnection
        conn.instanceFollowRedirects = true // GitHub hands the file over from its download host
        conn.connectTimeout = 20_000
        conn.readTimeout = 60_000
        try {
          if (conn.responseCode !in 200..299) throw IOException("download answered ${conn.responseCode}")
          total = conn.contentLengthLong
          conn.inputStream.use { input ->
            part.outputStream().use { out ->
              val buf = ByteArray(64 * 1024)
              while (true) {
                val n = input.read(buf)
                if (n < 0) break
                out.write(buf, 0, n)
                done += n
              }
            }
          }
        } finally {
          conn.disconnect()
        }
        if (total > 0 && done != total) throw IOException("download stopped early")
        target.delete()
        if (!part.renameTo(target)) throw IOException("could not save the update")
        state = "ready"
        activity.runOnUiThread { openInstaller() }
      } catch (e: Exception) {
        error = e.message ?: e.toString()
        state = "failed"
      }
    }
    return true
  }

  /** {"state","done","total","error"} for the progress bar. */
  @JavascriptInterface
  fun progress(): String =
    JSONObject().put("state", state).put("done", done).put("total", total).put("error", error).toString()

  /** Opens the installer again (after "allow installs" or if it was closed).
   *  "installer" | "permission" (sent to the allow-installs screen) | "missing" (download first). */
  @JavascriptInterface
  fun install(): String {
    if (state != "ready" || !apk().exists()) return "missing"
    val answer = if (needsPermission()) "permission" else "installer"
    activity.runOnUiThread { openInstaller() }
    return answer
  }

  private fun needsPermission(): Boolean =
    Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !activity.packageManager.canRequestPackageInstalls()

  private fun openInstaller() {
    try {
      if (needsPermission()) {
        // once per tablet: "Allow from this source" for Siri Admin
        activity.startActivity(
          Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}"))
        )
        return
      }
      val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", apk())
      activity.startActivity(
        Intent(Intent.ACTION_VIEW)
          .setDataAndType(uri, "application/vnd.android.package-archive")
          .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
      )
    } catch (e: Exception) {
      error = e.message ?: e.toString()
      state = "failed"
    }
  }
}
