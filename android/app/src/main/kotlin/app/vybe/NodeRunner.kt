package app.vybe

import android.content.Context
import android.system.Os
import android.util.Log
import java.io.File
import java.util.Locale
import java.util.zip.ZipInputStream

/** Runs Vybe's Node server inside the app. Node can only be started once per process. */
object NodeRunner {
    const val PORT = 48480            // Vybe's server (the UI loads from here)
    const val EXTRACTOR_PORT = 48481  // NewPipe extractor
    @Volatile private var started = false

    init { System.loadLibrary("vybenode") }
    private external fun startNode(args: Array<String>): Int

    fun start(context: Context) {
        if (started) return
        started = true
        val project = unpack(context)
        val data = File(context.filesDir, "data").apply { mkdirs() }
        val music = File(context.filesDir, "music").apply { mkdirs() }
        val env = mapOf(
            "PORT" to PORT.toString(),
            "HOST" to "127.0.0.1",
            "VYBE_DATA" to data.absolutePath,
            "VYBE_EXTRACTOR" to "http://127.0.0.1:$EXTRACTOR_PORT",
            "MUSIC_DIR" to music.absolutePath,
            "COUNTRY" to (Locale.getDefault().country.takeIf { it.length == 2 } ?: "IN"),
            "HOME" to context.filesDir.absolutePath,
            "TMPDIR" to context.cacheDir.absolutePath,
        )
        env.forEach { (k, v) -> Os.setenv(k, v, true) }
        // Node needs a big stack; run it on its own thread.
        Thread(null, {
            val code = startNode(arrayOf("node", File(project, "server.js").absolutePath))
            Log.e("VybeNode", "Node exited with code $code")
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
