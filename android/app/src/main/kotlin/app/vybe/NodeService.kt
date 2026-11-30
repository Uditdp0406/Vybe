package app.vybe

import android.app.Service
import android.content.Intent
import android.os.Binder
import android.os.IBinder
import vybe.extractor.Extractor
import vybe.extractor.ExtractorServer
import kotlin.concurrent.thread

/**
 * Runs Vybe's engine (NewPipe extractor + Node server) in its own process (":node", see the
 * manifest). If Node fails and exits, only this process ends: the app stays open and shows
 * the error instead of closing. PlayerService keeps it bound, so it lives as long as the app.
 */
class NodeService : Service() {
    private val binder = Binder()
    override fun onBind(intent: Intent?): IBinder = binder

    override fun onCreate() {
        super.onCreate()
        // Unpacking and loading Node take a few seconds: never on the main thread.
        thread(name = "engine") {
            if (NodeRunner.tooManyRestarts(this)) {
                NodeRunner.log(this, "[Vybe] Stopped restarting after repeated failures.")
                return@thread
            }
            runCatching {
                Extractor.init("IN")
                // "media": the songs stored on the phone, for the local files scan
                ExtractorServer(NodeRunner.EXTRACTOR_PORT, mapOf("media" to { _ -> MediaLibrary.list(this) })).start(30_000, true)
            }.onFailure { NodeRunner.log(this, "[Vybe] Extractor failed to start: $it") }
            runCatching { NodeRunner.start(this) }
                .onFailure { NodeRunner.log(this, "[Vybe] Node failed to start: $it") }
        }
    }
}
