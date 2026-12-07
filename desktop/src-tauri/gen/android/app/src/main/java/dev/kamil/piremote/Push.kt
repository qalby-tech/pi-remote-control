package dev.kamil.piremote

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import org.json.JSONObject

/**
 * Native push for pi remote.
 *
 * Firebase is set up at run time from assets/google-services.json (the file the Firebase console gives you),
 * so the app builds and runs without it; it just gets no push until the file is added.
 * The pi remote server sends data-only FCM messages; this app turns them into notifications,
 * and tapping one opens that chat.
 */
object Push {
  private const val TAG = "PiPush"
  const val CHANNEL = "pi-chats"
  const val EXTRA_OPEN = "pi_open"
  private const val PREFS = "pi-push"

  fun init(ctx: Context, onToken: (String) -> Unit) {
    if (!ensureFirebase(ctx)) return
    channel(ctx)
    try {
      FirebaseMessaging.getInstance().token
        .addOnSuccessListener { t -> if (!t.isNullOrEmpty()) { save(ctx, t); onToken(t) } }
        .addOnFailureListener { e -> Log.w(TAG, "token failed", e) }
    } catch (e: Exception) { Log.w(TAG, "FCM unavailable", e) }
  }

  fun token(ctx: Context): String = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("token", "") ?: ""
  fun save(ctx: Context, t: String) { ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("token", t).apply() }

  /** Reads google-services.json from assets and starts Firebase with it. False when the file is missing. */
  fun ensureFirebase(ctx: Context): Boolean {
    if (FirebaseApp.getApps(ctx).isNotEmpty()) return true
    return try {
      val j = JSONObject(ctx.assets.open("google-services.json").bufferedReader().use { it.readText() })
      val project = j.getJSONObject("project_info")
      val clients = j.getJSONArray("client")
      var client: JSONObject? = null
      for (i in 0 until clients.length()) {
        val c = clients.getJSONObject(i)
        val pkg = c.getJSONObject("client_info").getJSONObject("android_client_info").optString("package_name")
        if (pkg == ctx.packageName) { client = c; break }
      }
      if (client == null) { Log.w(TAG, "google-services.json has no client for ${ctx.packageName}"); return false }
      val opts = FirebaseOptions.Builder()
        .setApplicationId(client.getJSONObject("client_info").getString("mobilesdk_app_id"))
        .setApiKey(client.getJSONArray("api_key").getJSONObject(0).getString("current_key"))
        .setProjectId(project.getString("project_id"))
        .setGcmSenderId(project.getString("project_number"))
        .apply { project.optString("storage_bucket").takeIf { it.isNotEmpty() }?.let { setStorageBucket(it) } }
        .build()
      FirebaseApp.initializeApp(ctx, opts)
      true
    } catch (e: java.io.FileNotFoundException) {
      Log.i(TAG, "no google-services.json in assets: push is off"); false
    } catch (e: Exception) {
      Log.w(TAG, "Firebase setup failed", e); false
    }
  }

  fun channel(ctx: Context) {
    if (Build.VERSION.SDK_INT < 26) return
    val nm = ctx.getSystemService(NotificationManager::class.java)
    if (nm.getNotificationChannel(CHANNEL) == null) {
      nm.createNotificationChannel(NotificationChannel(CHANNEL, "Chats", NotificationManager.IMPORTANCE_HIGH).apply {
        description = "A chat finished or needs your answer"
      })
    }
  }

  fun show(ctx: Context, title: String, body: String, file: String) {
    channel(ctx)
    val open = Intent(ctx, MainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
      putExtra(EXTRA_OPEN, file)
    }
    val id = if (file.isNotEmpty()) file.hashCode() else 1
    val pi = PendingIntent.getActivity(ctx, id, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    val n = NotificationCompat.Builder(ctx, CHANNEL)
      .setSmallIcon(R.drawable.ic_stat_pi)
      .setContentTitle(title)
      .setContentText(body)
      .setStyle(NotificationCompat.BigTextStyle().bigText(body))
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setCategory(NotificationCompat.CATEGORY_MESSAGE)
      .setAutoCancel(true)
      .setContentIntent(pi)
      .build()
    try { NotificationManagerCompat.from(ctx).notify(id, n) } catch (e: SecurityException) { Log.w(TAG, "notifications not allowed") }
  }
}

class PiMessagingService : FirebaseMessagingService() {
  override fun onNewToken(token: String) {
    Push.save(this, token)
    MainActivity.current?.deliverToken(token)
  }

  override fun onMessageReceived(msg: RemoteMessage) {
    val d = msg.data
    val title = d["title"] ?: msg.notification?.title ?: "pi"
    val body = d["body"] ?: msg.notification?.body ?: ""
    Push.show(this, title, body, d["file"] ?: "")
  }
}
