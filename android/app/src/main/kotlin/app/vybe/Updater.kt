package app.vybe

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.provider.Settings
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

/**
 * Updates from GitHub Releases. The page finds a newer release; this downloads its APK,
 * checks it really is a newer Vybe, and hands it to Android's installer, which asks the
 * person to confirm (Android never lets an app update itself silently). Android also only
 * accepts the update if it's signed with the same key as the installed app.
 */
object Updater {
    // Only APKs attached to Vybe's own releases are ever downloaded.
    private const val RELEASES = "https://github.com/Uditdp0406/Vybe/releases/download/"
    private const val CHANNEL = "updates"
    private const val NOTIFY_ID = 2

    @Volatile private var busy = false
    @Volatile private var installing = 0L // when an install was handed to Android (one at a time)
    @Volatile private var confirm: Intent? = null // Android's "update this app?" screen, while it waits for an answer
    private fun apkFile(context: Context) = File(context.cacheDir, "update/vybe-update.apk")

    /** Tell the page how it's going: { state, progress?, message? }. */
    private fun report(state: String, progress: Int? = null, message: String? = null) {
        val j = JSONObject().put("state", state)
        if (progress != null) j.put("progress", progress)
        if (message != null) j.put("message", message)
        MainActivity.instance?.runJs("window.vybeUpdate && window.vybeUpdate(${j})")
    }

    fun canInstall(context: Context) = Build.VERSION.SDK_INT < 26 || context.packageManager.canRequestPackageInstalls()

    /** The APK at this address is already here, complete and newer than the installed Vybe. */
    private fun alreadyHere(context: Context, url: String): Boolean = runCatching {
        val apk = apkFile(context)
        val version = context.packageManager.getPackageArchiveInfo(apk.path, 0)?.versionName
        version != null && url.endsWith("-$version.apk") && run { check(context, apk); true }
    }.getOrDefault(false)

    fun download(context: Context, url: String) {
        if (busy) return
        if (!url.startsWith(RELEASES) || !url.endsWith(".apk")) { report("error", message = "That isn't a Vybe release"); return }
        busy = true
        thread(name = "update") {
            try {
                if (alreadyHere(context, url)) { install(context); return@thread }
                val out = apkFile(context).apply { parentFile?.mkdirs(); delete() }
                val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 15_000; readTimeout = 30_000; instanceFollowRedirects = true
                }
                if (conn.responseCode != 200) throw IllegalStateException("GitHub answered ${conn.responseCode}")
                val total = conn.contentLengthLong
                var done = 0L
                var last = -1
                conn.inputStream.use { input ->
                    out.outputStream().use { o ->
                        val buf = ByteArray(64 * 1024)
                        while (true) {
                            val n = input.read(buf)
                            if (n < 0) break
                            o.write(buf, 0, n)
                            done += n
                            val pct = if (total > 0) (done * 100 / total).toInt() else -1
                            if (pct != last) { last = pct; report("downloading", pct) }
                        }
                    }
                }
                report("checking")
                check(context, out)
                install(context)
            } catch (e: Exception) {
                report("error", message = e.message ?: "Download failed")
            } finally {
                busy = false
            }
        }
    }

    /** It must be Vybe, and newer than what's installed. */
    private fun check(context: Context, apk: File) {
        val pm = context.packageManager
        val info = pm.getPackageArchiveInfo(apk.path, 0) ?: throw IllegalStateException("The download is damaged; try again")
        if (info.packageName != context.packageName) throw IllegalStateException("That file isn't Vybe")
        val mine = pm.getPackageInfo(context.packageName, 0)
        val newCode = if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else info.versionCode.toLong()
        val myCode = if (Build.VERSION.SDK_INT >= 28) mine.longVersionCode else mine.versionCode.toLong()
        if (newCode <= myCode) throw IllegalStateException("You already have this version")
    }

    /** Hand the downloaded APK to Android's installer (asks for the "install apps" permission first if needed). */
    fun install(context: Context) {
        val apk = apkFile(context)
        if (!apk.isFile) { report("error", message = "Download the update first"); return }
        if (!canInstall(context)) {
            report("permission")
            val settings = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            android.os.Handler(android.os.Looper.getMainLooper()).post {
                runCatching { (MainActivity.instance ?: context).startActivity(settings) }
                    .onFailure { report("error", message = "Open Settings → Apps → Vybe → Install unknown apps, allow it, then tap Update again") }
            }
            return
        }
        // Android's question is still open (the person left it without answering): show it again.
        confirm?.let { c ->
            report("confirm")
            if (runCatching { (MainActivity.instance ?: context).startActivity(c.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }.isSuccess) return
            confirm = null
        }
        if (System.currentTimeMillis() - installing < 60_000) { report("installing"); return } // being handed to Android
        installing = System.currentTimeMillis()
        report("installing")
        try {
            val installer = context.packageManager.packageInstaller
            val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
            params.setAppPackageName(context.packageName)
            val id = installer.createSession(params)
            installer.openSession(id).use { session ->
                session.openWrite("vybe.apk", 0, apk.length()).use { out ->
                    apk.inputStream().use { it.copyTo(out) }
                    session.fsync(out)
                }
                val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
                val pending = PendingIntent.getBroadcast(context, id, Intent(context, InstallResult::class.java).setPackage(context.packageName), flags)
                session.commit(pending.intentSender)
            }
        } catch (e: Exception) {
            installing = 0L
            report("error", message = e.message ?: "Couldn't start the installer")
        }
    }

    /** A notification, so people hear about an update even with Vybe in the background. */
    fun notify(context: Context, version: String) {
        val nm = context.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL, "App updates", NotificationManager.IMPORTANCE_DEFAULT))
        val open = PendingIntent.getActivity(
            context, 3, Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val n = android.app.Notification.Builder(context, CHANNEL)
            .setSmallIcon(android.R.drawable.stat_sys_download_done)
            .setContentTitle("Vybe $version is available")
            .setContentText("Tap to update from inside the app")
            .setContentIntent(open)
            .setAutoCancel(true)
            .build()
        runCatching { nm.notify(NOTIFY_ID, n) }
    }

    /** Android's installer reports back here. */
    class InstallResult : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
            installing = 0L // Android has it now
            if (status != PackageInstaller.STATUS_PENDING_USER_ACTION) Updater.confirm = null
            when (intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
                PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                    // Android's "Do you want to update this app?" screen
                    @Suppress("DEPRECATION")
                    val ask = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
                    Updater.confirm = ask
                    report("confirm")
                    if (ask != null) runCatching { (MainActivity.instance ?: context).startActivity(ask.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                }
                PackageInstaller.STATUS_SUCCESS -> report("done") // (Vybe restarts as the new version)
                PackageInstaller.STATUS_FAILURE_ABORTED -> report("cancelled")
                else -> report("error", message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: "The update didn't install")
            }
        }
    }
}
