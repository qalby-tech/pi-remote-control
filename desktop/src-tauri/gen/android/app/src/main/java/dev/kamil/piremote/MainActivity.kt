package dev.kamil.piremote

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.webkit.JavascriptInterface
import android.webkit.WebView
import org.json.JSONObject
import android.content.res.Configuration
import android.graphics.Color
import android.os.Bundle
import android.view.View
import androidx.activity.enableEdgeToEdge
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  companion object { @Volatile var current: MainActivity? = null }
  private var web: WebView? = null
  @Volatile private var pendingOpen: String? = null

  /** What the pi remote page can ask this app: the push token, and which chat a tapped notification wants. */
  inner class Bridge {
    @JavascriptInterface fun pushToken(): String = Push.token(this@MainActivity)
    @JavascriptInterface fun platform(): String = "android"
    @JavascriptInterface fun deviceName(): String = "${Build.MANUFACTURER} ${Build.MODEL}".trim()
    @JavascriptInterface fun takeOpen(): String { val f = pendingOpen ?: ""; pendingOpen = null; return f }
  }

  override fun onWebViewCreate(webView: WebView) {
    web = webView
    webView.addJavascriptInterface(Bridge(), "PiNative")
    webView.setDownloadListener { url, ua, cd, mime, _ -> download(url, ua, cd, mime) }
  }

  /** Downloads (Download buttons, attachments) go to the phone's Downloads folder, signed in like the page. */
  private fun download(url: String, ua: String?, cd: String?, mime: String?) {
    try {
      val name = android.webkit.URLUtil.guessFileName(url, cd, mime)
      val req = android.app.DownloadManager.Request(android.net.Uri.parse(url))
        .setTitle(name)
        .setMimeType(mime)
        .setNotificationVisibility(android.app.DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
        .setDestinationInExternalPublicDir(android.os.Environment.DIRECTORY_DOWNLOADS, name)
      android.webkit.CookieManager.getInstance().getCookie(url)?.let { req.addRequestHeader("Cookie", it) }
      if (ua != null) req.addRequestHeader("User-Agent", ua)
      (getSystemService(DOWNLOAD_SERVICE) as android.app.DownloadManager).enqueue(req)
      android.widget.Toast.makeText(this, "Downloading $name", android.widget.Toast.LENGTH_SHORT).show()
    } catch (e: Exception) {
      android.widget.Toast.makeText(this, "Download failed: ${e.message}", android.widget.Toast.LENGTH_LONG).show()
    }
  }
  private fun js(code: String) { runOnUiThread { web?.evaluateJavascript(code, null) } }
  fun deliverToken(t: String) = js("dispatchEvent(new CustomEvent('pi-push-token',{detail:${JSONObject.quote(t)}}))")
  private fun takeIntent(i: Intent?) {
    val f = i?.getStringExtra(Push.EXTRA_OPEN) ?: return
    i.removeExtra(Push.EXTRA_OPEN)
    if (f.isEmpty()) return
    pendingOpen = f
    js("dispatchEvent(new CustomEvent('pi-open',{detail:${JSONObject.quote(f)}}))")
  }

  override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); takeIntent(intent) }
  override fun onDestroy() { if (current === this) current = null; super.onDestroy() }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    current = this
    takeIntent(intent)
    Push.init(this) { deliverToken(it) }
    val night = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
    val root = findViewById<View>(android.R.id.content)
    root.setBackgroundColor(Color.parseColor(if (night) "#0C1C2D" else "#F7F9FB"))
    WindowCompat.getInsetsController(window, root).apply {
      isAppearanceLightStatusBars = !night
      isAppearanceLightNavigationBars = !night
    }
    // Keep the page clear of the status bar, cutout, navigation bar and keyboard.
    ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
      val b = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime() or WindowInsetsCompat.Type.displayCutout())
      v.setPadding(b.left, b.top, b.right, b.bottom)
      WindowInsetsCompat.CONSUMED
    }
    val ask = mutableListOf<String>()
    if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) ask += Manifest.permission.RECORD_AUDIO
    if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) ask += Manifest.permission.POST_NOTIFICATIONS
    if (ask.isNotEmpty()) ActivityCompat.requestPermissions(this, ask.toTypedArray(), 1)
  }
}
