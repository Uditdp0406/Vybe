package app.vybe

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.ActivityManager
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import android.view.WindowInsets
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

/** The whole Vybe UI, full screen, loaded from the server running inside the app. */
class MainActivity : Activity() {
    private lateinit var web: WebView
    private val main = Handler(Looper.getMainLooper())
    private val home = "http://127.0.0.1:${NodeRunner.PORT}/"

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        instance = this
        window.statusBarColor = BG
        window.navigationBarColor = BG
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
        }
        PlayerService.start(this)

        web = newWebView()
        // Android 15 draws every app edge to edge, under the status bar and the gesture bar.
        // Keep Vybe between them (and above the keyboard): the WebView sits in a plain frame
        // that is padded by the bars' size. (Padding on the WebView itself does nothing: it
        // draws its page over its own padding.) The frame's dark colour fills in behind the bars.
        frame = android.widget.FrameLayout(this).apply { setBackgroundColor(BG) }
        frame.addView(web, android.widget.FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        setContentView(frame, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        if (Build.VERSION.SDK_INT >= 30) {
            frame.setOnApplyWindowInsetsListener { v, insets ->
                val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime())
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
                WindowInsets.CONSUMED
            }
        } else {
            frame.fitsSystemWindows = true
        }
        web.loadDataWithBaseURL(null, splash("Starting Vybe…"), "text/html", "utf-8", null)
        waitForServer()
    }

    private lateinit var frame: android.widget.FrameLayout

    /**
     * The page's browser died in the background (Android does that to save memory, and the
     * screen would stay blank for good): put a fresh one in its place and load Vybe again.
     */
    private fun replaceWebView() {
        val old = web
        web = newWebView()
        frame.removeView(old)
        runCatching { old.destroy() }
        frame.addView(web, 0, android.widget.FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        web.loadDataWithBaseURL(null, splash("Starting Vybe…"), "text/html", "utf-8", null)
        waitForServer()
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun newWebView(): WebView =
        WebView(this).apply {
            setBackgroundColor(BG)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false // songs a friend starts in Listen together
            settings.allowFileAccess = false
            // Follow the phone's font size setting only a little (up to +10%): WebView would
            // otherwise blow text up by 30%+ while the layout stays the same, so it stops fitting.
            settings.textZoom = (resources.configuration.fontScale * 100).toInt().coerceIn(100, 110)
            // Keep the page (and the music) running at full priority when the screen is off.
            setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
            addJavascriptInterface(Bridge(), "VybeAndroid")
            webViewClient = object : WebViewClient() {
                // Links to other sites (YouTube, LRCLIB…) open in the browser.
                override fun shouldOverrideUrlLoading(view: WebView, req: WebResourceRequest): Boolean {
                    if (req.url.scheme == "vybe" && req.url.host == "retry") { restart(); return true }
                    if (req.url.host == "127.0.0.1") return false
                    runCatching { startActivity(Intent(Intent.ACTION_VIEW, req.url)) }
                    return true
                }

                // The page's browser process died: replace it rather than leaving a blank screen.
                override fun onRenderProcessGone(view: WebView, detail: android.webkit.RenderProcessGoneDetail): Boolean {
                    if (view === web) main.post { replaceWebView() }
                    return true
                }

                // Vybe's page itself failed to load (the engine was mid-restart): wait for it again.
                override fun onReceivedError(view: WebView, req: WebResourceRequest, error: android.webkit.WebResourceError) {
                    if (req.isForMainFrame && req.url.toString().startsWith(home) && !waiting) {
                        view.loadDataWithBaseURL(null, splash("Starting Vybe…"), "text/html", "utf-8", null)
                        waitForServer()
                    }
                }
            }
        }

    /** How the engine's server is doing right now. */
    private enum class Engine { UP, STARTING, STUCK }

    private fun probe(): Engine {
        // Nothing listening yet: it's still starting (or gone).
        val listening = runCatching {
            java.net.Socket().use { it.connect(java.net.InetSocketAddress("127.0.0.1", NodeRunner.PORT), 800) }
        }.isSuccess
        if (!listening) return Engine.STARTING
        // Listening but not answering: the process is frozen or hung. (Phones freeze background
        // apps to save battery; the system still accepts connections for a frozen process.)
        val ok = runCatching {
            (URL(home + "api/profile").openConnection() as HttpURLConnection).run {
                connectTimeout = 800
                readTimeout = 2500
                try { responseCode == 200 } finally { disconnect() }
            }
        }.getOrDefault(false)
        return if (ok) Engine.UP else Engine.STUCK
    }

    @Volatile private var waiting = false

    /**
     * Wait for the engine, then show Vybe. Node takes a second or two to start (longer on the
     * very first launch). If the engine is stuck (frozen while the app sat in the background)
     * or silently gone, end its process and let Android start a fresh one, instead of waiting
     * forever on "Starting Vybe…".
     */
    private fun waitForServer(tries: Int = 0, stuck: Int = 0, restarts: Int = 0, since: Long = System.currentTimeMillis()) {
        waiting = true
        thread {
            val state = probe()
            // If the engine failed, say so right away (with its error) instead of waiting.
            val failed = state != Engine.UP && tries > 4 && NodeRunner.crashed(this)
            val waited = System.currentTimeMillis() - since
            val restart = restarts < 2 && ((state == Engine.STUCK && stuck + 1 >= 2) || (state == Engine.STARTING && waited > 45_000))
            if (restart) restartEngine()
            main.post {
                when {
                    state == Engine.UP -> { waiting = false; NodeRunner.markHealthy(this); web.loadUrl(home) }
                    failed || tries >= 150 -> { waiting = false; showError() }
                    restart -> main.postDelayed({ waitForServer(tries + 1, 0, restarts + 1, System.currentTimeMillis()) }, 800)
                    else -> main.postDelayed({ waitForServer(tries + 1, if (state == Engine.STUCK) stuck + 1 else 0, restarts, since) }, 500)
                }
            }
        }
    }

    /** End the engine's process; the player service is bound to it, so Android starts it again. */
    private fun restartEngine() {
        NodeRunner.log(this, "[Vybe] The engine wasn't answering; restarting it.")
        val am = getSystemService(ActivityManager::class.java)
        am.runningAppProcesses?.filter { it.processName.endsWith(":node") }?.forEach { android.os.Process.killProcess(it.pid) }
        main.post { PlayerService.start(this) } // make sure something is there to bring it back
    }

    /**
     * Back from the background: if the engine stopped answering meanwhile (frozen or ended by
     * the phone), show "Starting Vybe…" and bring it back, then reload the page.
     */
    override fun onResume() {
        super.onResume()
        if (waiting || web.url?.startsWith(home) != true) return
        thread {
            if (probe() == Engine.UP) return@thread
            main.post {
                if (waiting) return@post
                web.loadDataWithBaseURL(null, splash("Starting Vybe…"), "text/html", "utf-8", null)
                waitForServer()
            }
        }
    }

    /** The engine didn't start: show its last output so the problem can be reported. */
    private fun showError() {
        val details = NodeRunner.lastLines(this).ifBlank { "No error output." }
        val safe = details.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
        val html = splash(
            "Vybe couldn't start.<br><br><a href=\"vybe://retry\" style=\"display:inline-block;padding:10px 20px;border-radius:999px;" +
                "background:linear-gradient(135deg,#ff4f9a,#ffa244);color:#fff;text-decoration:none;font-weight:600\">Try again</a>" +
                "<pre style=\"text-align:left;white-space:pre-wrap;word-break:break-word;font-size:11px;color:#8079a8;max-width:92vw;margin:24px auto 0\">$safe</pre>"
        )
        web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null)
    }

    /** Try again: restart the whole app (a fresh engine process). */
    private fun restart() {
        NodeRunner.markHealthy(this) // allow fresh attempts
        val am = getSystemService(ActivityManager::class.java)
        am.runningAppProcesses?.filter { it.processName.endsWith(":node") }?.forEach { android.os.Process.killProcess(it.pid) }
        startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
        stopService(Intent(this, PlayerService::class.java))
        Runtime.getRuntime().exit(0)
    }

    /** Media buttons in the notification → the player in the page. */
    fun remote(cmd: String) {
        main.post { web.evaluateJavascript("window.vybeRemote && window.vybeRemote(${JSONObject.quote(cmd)})", null) }
    }

    @Deprecated("Back goes back inside Vybe first")
    override fun onBackPressed() {
        // Let the page close an open panel (like Now Playing) first.
        web.evaluateJavascript("(window.vybeBack && window.vybeBack()) ? 'handled' : ''") { r ->
            if (r?.contains("handled") == true) return@evaluateJavascript
            if (web.canGoBack()) web.goBack() else moveTaskToBack(true)
        }
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        web.destroy()
        super.onDestroy()
    }

    /** What the page can ask of the app. */
    /** Android's answer to "may Vybe see your music?" → tell the page (it rescans if yes). */
    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != MUSIC_REQUEST) return
        val granted = MediaLibrary.allowed(this)
        // Asked before and turned down for good: Android won't ask again, so open Vybe's settings.
        val settings = !granted && !shouldShowRequestPermissionRationale(MediaLibrary.PERMISSION)
        if (settings) runCatching {
            startActivity(Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, android.net.Uri.parse("package:$packageName")))
        }
        runJs("window.vybeMusicPermission && window.vybeMusicPermission($granted, $settings)")
    }

    private var pendingExport: String? = null

    /** A backup file was picked (restore) or a place to save one was chosen (export). */
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        val uri = data?.data
        when (requestCode) {
            RESTORE_REQUEST -> if (resultCode == RESULT_OK && uri != null) thread(name = "restore") {
                val text = runCatching {
                    contentResolver.openInputStream(uri)!!.use { it.readBytes().also { b -> require(b.size < 40_000_000) }.toString(Charsets.UTF_8) }
                }.getOrNull()
                runJs(if (text != null) "window.vybeRestoreFile && window.vybeRestoreFile(${JSONObject.quote(text)})"
                      else "typeof toast === 'function' && toast(\"Could not read that file\")")
            }
            EXPORT_REQUEST -> {
                val json = pendingExport.also { pendingExport = null }
                if (resultCode == RESULT_OK && uri != null && json != null) thread(name = "export") {
                    val ok = runCatching { contentResolver.openOutputStream(uri, "wt")!!.use { it.write(json.toByteArray()) } }.isSuccess
                    runJs("window.vybeBackupSaved && window.vybeBackupSaved($ok)")
                }
            }
        }
    }

    /** Run a bit of JavaScript in the page (from any thread). */
    fun runJs(js: String) { main.post { if (!isDestroyed) web.evaluateJavascript(js, null) } }

    inner class Bridge {
        /** Ask to see the songs stored on the phone (Local files). */
        @JavascriptInterface
        fun requestMusicPermission() {
            main.post {
                if (MediaLibrary.allowed(this@MainActivity)) runJs("window.vybeMusicPermission && window.vybeMusicPermission(true, false)")
                else requestPermissions(arrayOf(MediaLibrary.PERMISSION), MUSIC_REQUEST)
            }
        }

        /** Download a newer release's APK and install it (see Updater). */
        @JavascriptInterface
        fun downloadUpdate(url: String) = Updater.download(this@MainActivity, url)

        /** Has the person allowed Vybe to install apps? */
        @JavascriptInterface
        fun canInstall(): Boolean = Updater.canInstall(this@MainActivity)

        /** Install the already-downloaded update (after allowing "install unknown apps"). */
        @JavascriptInterface
        fun installUpdate() {
            // The page waits for a bridge call to return; copying the APK takes a while, so do it
            // in the background (doing it here froze the screen).
            thread(name = "update-install") { Updater.install(this@MainActivity) }
        }

        /**
         * Copy a downloaded song into the phone's Music/Vybe folder, so other apps can play it.
         * Android 10+ (no storage permission needed for files an app adds itself).
         */
        @JavascriptInterface
        fun saveToMusic(json: String) {
            if (Build.VERSION.SDK_INT < 29) return
            thread(name = "save-music") {
                runCatching {
                    val j = JSONObject(json)
                    val src = java.io.File(j.getString("path")).canonicalFile
                    // only Vybe's own downloads folder
                    require(src.path.startsWith(java.io.File(filesDir, "data/downloads").canonicalPath + java.io.File.separator) && src.isFile)
                    val values = android.content.ContentValues().apply {
                        put(android.provider.MediaStore.Audio.Media.DISPLAY_NAME, j.optString("name", src.name))
                        put(android.provider.MediaStore.Audio.Media.MIME_TYPE, j.optString("mime", "audio/mp4"))
                        put(android.provider.MediaStore.Audio.Media.RELATIVE_PATH, "Music/Vybe")
                        put(android.provider.MediaStore.Audio.Media.TITLE, j.optString("title"))
                        put(android.provider.MediaStore.Audio.Media.ARTIST, j.optString("artist"))
                        put(android.provider.MediaStore.Audio.Media.ALBUM, j.optString("album"))
                        put(android.provider.MediaStore.Audio.Media.IS_MUSIC, 1)
                        put(android.provider.MediaStore.Audio.Media.IS_PENDING, 1)
                    }
                    val uri = contentResolver.insert(android.provider.MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, values)!!
                    contentResolver.openOutputStream(uri)!!.use { out -> src.inputStream().use { it.copyTo(out) } }
                    values.clear()
                    values.put(android.provider.MediaStore.Audio.Media.IS_PENDING, 0)
                    contentResolver.update(uri, values, null, null)
                }.onFailure { NodeRunner.log(this@MainActivity, "[Vybe] Couldn't save to Music: $it") }
            }
        }

        /** Post an "update available" notification. */
        @JavascriptInterface
        fun notifyUpdate(version: String) = Updater.notify(this@MainActivity, version.take(20))

        @JavascriptInterface
        fun nowPlaying(json: String) {
            val j = JSONObject(json)
            PlayerService.instance?.update(
                j.optString("title"), j.optString("artist"), j.optString("cover").takeIf { it.isNotBlank() },
                j.optBoolean("playing"), j.optDouble("duration", 0.0), j.optDouble("position", 0.0)
            )
        }

        /** Phone and app details for the usage check-in (only sent if the user leaves sharing on). */
        @JavascriptInterface
        fun deviceInfo(): String = JSONObject()
            .put("brand", android.os.Build.MANUFACTURER.replaceFirstChar { it.uppercase() })
            .put("model", android.os.Build.MODEL)
            .put("os", "Android " + android.os.Build.VERSION.RELEASE)
            .put("version", runCatching { packageManager.getPackageInfo(packageName, 0).versionName }.getOrNull() ?: "")
            .toString()

        /**
         * Keep a copy of the backup in Downloads/Vybe ("Vybe backup.json"), replacing the last
         * one. Survives uninstalling, so a reinstall can restore it. Android 10+.
         */
        @JavascriptInterface
        fun saveBackup(json: String): Boolean {
            if (Build.VERSION.SDK_INT < 29) return false
            thread(name = "backup") { Backups.saveCopy(this@MainActivity, json) }
            return true
        }

        /** Save a backup wherever the person picks (Google Drive, Downloads…). */
        @JavascriptInterface
        fun exportBackup(json: String, name: String) {
            main.post {
                pendingExport = json
                runCatching {
                    startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType("application/json").putExtra(Intent.EXTRA_TITLE, name.take(80)), EXPORT_REQUEST)
                }.onFailure { runJs("window.vybeBackupSaved && window.vybeBackupSaved(false)") }
            }
        }

        /** Pick a backup file to restore; its text goes to window.vybeRestoreFile. */
        @JavascriptInterface
        fun pickBackup() {
            main.post {
                runCatching {
                    val pick = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                        .putExtra(Intent.EXTRA_MIME_TYPES, arrayOf("application/json", "application/octet-stream", "text/plain"))
                    Backups.downloadsFolder()?.let { pick.putExtra(android.provider.DocumentsContract.EXTRA_INITIAL_URI, it) }
                    startActivityForResult(pick, RESTORE_REQUEST)
                }
            }
        }

        /** Share a Blend or Listen together code through WhatsApp, Messages, etc. */
        @JavascriptInterface
        fun share(text: String) {
            main.post {
                startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), "Send code"))
            }
        }
    }

    companion object {
        @Volatile var instance: MainActivity? = null
        private const val MUSIC_REQUEST = 7
        private const val RESTORE_REQUEST = 8
        private const val EXPORT_REQUEST = 9
        private val BG = Color.parseColor("#0b0a1a")
        private fun splash(text: String) =
            "<html><body style=\"margin:0;height:100vh;display:grid;place-items:center;background:#0b0a1a;color:#bab4da;font-family:sans-serif\">" +
                "<div style=\"text-align:center\"><div style=\"width:64px;height:64px;margin:0 auto 16px;border-radius:20px;" +
                "background:linear-gradient(135deg,#ff4f9a,#ffa244)\"></div>$text</div></body></html>"
    }
}
