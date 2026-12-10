package com.siriadmin.dev

import android.os.Bundle
import android.view.ViewGroup
import android.webkit.WebView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  // In-app update: the page reaches it as window.SiriApkUpdater (see ApkUpdater.kt). Added here because
  // this runs before the first page is loaded.
  override fun onWebViewCreate(webView: WebView) {
    webView.addJavascriptInterface(ApkUpdater(this), "SiriApkUpdater")
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    // Keep the webview out of the status/navigation bar areas: pad the
    // content root by the system bar insets (works whether or not the OS
    // forces edge-to-edge, unlike enableEdgeToEdge + CSS safe areas, which
    // Android webviews don't report reliably).
    val root = findViewById<ViewGroup>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
      val bars = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
      )
      view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
      WindowInsetsCompat.CONSUMED
    }
  }
}
