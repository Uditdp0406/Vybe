package app.vybe

import android.content.Context
import android.system.Os
import java.io.File
import java.util.Locale
import java.util.zip.ZipInputStream

/**
 * Runs Vybe's Node server. Lives in NodeService's own process (":node"): Node can only be
 * started once per process, and if it exits it takes that process with it, not the app.
 */
object NodeRunner {
    const val PORT = 48480            // Vybe's server (the UI loads from here)
    const val EXTRACTOR_PORT = 48481  // NewPipe extractor
    @Volatile private var started = false

    private external fun startNode(args: Array<String>): Int

    /** Node's console output, so the app's screen can show it if something goes wrong. */
    fun logFile(context: Context) = File(context.filesDir, "node.log")
    fun log(context: Context, line: String) {
        runCatching { logFile(context).appendText(line + "\n") }
    }

    /** Last lines of Node's output, for showing an error on screen. */
    fun lastLines(context: Context, n: Int = 14): String =
        runCatching { logFile(context).readLines().filter { it.isNotBlank() }.takeLast(n).joinToString("\n") }.getOrDefault("")

    /** True if Node printed its "it crashed" footer since the last start. */
    fun crashed(context: Context): Boolean =
        runCatching { logFile(context).readLines().any { it.startsWith("Node.js v") || it.startsWith("[Vybe] Stopped") } }.getOrDefault(false)

    /** True if the engine started 3+ times in the last 2 minutes (it keeps failing). */
    fun tooManyRestarts(context: Context): Boolean {
        val f = File(context.filesDir, "node.starts")
        val now = System.currentTimeMillis()
        val recent = runCatching { f.readLines().mapNotNull { it.toLongOrNull() } }.getOrDefault(emptyList()).filter { now - it < 120_000 }
        runCatching { f.writeText((recent + now).joinToString("\n")) }
        return recent.size >= 3
    }

    /** Called once the server answers: it's healthy, so forget earlier restarts. */
    fun markHealthy(context: Context) {
        File(context.filesDir, "node.starts").delete()
    }

    fun start(context: Context) {
        if (started) return
        started = true
        logFile(context).writeText("") // fresh log for this start
        System.loadLibrary("vybenode")
        val project = unpack(context)
        val data = File(context.filesDir, "data").apply { mkdirs() }
        val music = File(context.filesDir, "music").apply { mkdirs() }
        val env = mapOf(
            "PORT" to PORT.toString(),
            "HOST" to "127.0.0.1",
            "VYBE_DATA" to data.absolutePath,
            "VYBE_EXTRACTOR" to "http://127.0.0.1:$EXTRACTOR_PORT",
            "VYBE_LOG" to logFile(context).absolutePath, // native code copies Node's output here
            "MUSIC_DIR" to music.absolutePath,
            "COUNTRY" to "IN", // India by default; change it in the app
            "HOME" to context.filesDir.absolutePath,
            "TMPDIR" to context.cacheDir.absolutePath,
        )
        env.forEach { (k, v) -> Os.setenv(k, v, true) }
        // Node needs a big stack; run it on its own thread.
        Thread(null, {
            val code = startNode(arrayOf("node", File(project, "server.js").absolutePath))
            log(context, "[Vybe] Node exited with code $code")
            // Node can only start once per process. End this one: the player service is bound
            // to it, so Android starts a fresh engine (otherwise the app waits forever).
            android.os.Process.killProcess(android.os.Process.myPid())
        }, "node", 16L * 1024 * 1024).start()
    }

    /** Unpack the bundled server (assets/nodejs-project.zip) when the app is new or updated. */
    private fun unpack(context: Context): File {
        val dir = File(context.filesDir, "nodejs-project")
        val stamp = File(context.filesDir, "nodejs-project.version")
        val version = context.packageManager.getPackageInfo(context.packageName, 0).lastUpdateTime.toString()
        if (dir.exists() && stamp.exists() && stamp.readText() == version) return dir
        dir.deleteRecursively()
        dir.mkdirs()
        context.assets.open("nodejs-project.zip").use { input ->
            ZipInputStream(input).use { zip ->
                generateSequence { zip.nextEntry }.forEach { e ->
                    val out = File(dir, e.name)
                    // never write outside the folder
                    if (!out.canonicalPath.startsWith(dir.canonicalPath + File.separator)) return@forEach
                    if (e.isDirectory) out.mkdirs() else { out.parentFile?.mkdirs(); out.outputStream().use { zip.copyTo(it) } }
                }
            }
        }
        stamp.writeText(version)
        return dir
    }
}
