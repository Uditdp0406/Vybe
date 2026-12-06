package app.vybe

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Build
import android.net.wifi.WifiManager
import android.os.IBinder
import android.os.Handler
import android.os.Looper
import android.view.KeyEvent
import android.os.PowerManager
import android.support.v4.media.MediaMetadataCompat
import android.support.v4.media.session.MediaSessionCompat
import android.support.v4.media.session.PlaybackStateCompat
import androidx.core.app.NotificationCompat
import androidx.media.app.NotificationCompat.MediaStyle
import android.content.ComponentName
import android.content.ServiceConnection
import java.net.URL
import kotlin.concurrent.thread

/**
 * Keeps Vybe alive in the background: runs the extractor and Node, and shows the music
 * notification with play/pause/next/previous (also on the lock screen and for headphones).
 */
class PlayerService : Service() {
    private lateinit var session: MediaSessionCompat
    private var title = "Vybe"
    private var artist = ""
    private var playing = false
    private var coverUrl: String? = null
    @Volatile private var cover: Bitmap? = null
    private var duration = 0L
    private var position = 0L

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        instance = this
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL, "Now playing", NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) })
        session = MediaSessionCompat(this, "Vybe").apply {
            setCallback(object : MediaSessionCompat.Callback() {
                override fun onPlay() = remote("play")
                override fun onPause() = remote("pause")
                override fun onStop() = remote("pause")
                override fun onSkipToNext() = remote("next")
                override fun onSkipToPrevious() = remote("prev")
                override fun onFastForward() = remote("seekby:10")
                override fun onRewind() = remote("seekby:-10")
                override fun onSeekTo(pos: Long) = remote("seek:${pos / 1000.0}")
                override fun onMediaButtonEvent(intent: Intent): Boolean = mediaButton(intent) || super.onMediaButtonEvent(intent)
            })
            isActive = true
        }
        startInForeground()
        // The engine (extractor + Node) runs in its own process. Binding it from this foreground
        // service gives it the same priority, so music keeps playing with the screen off.
        bindService(Intent(this, NodeService::class.java), engine, Context.BIND_AUTO_CREATE or Context.BIND_IMPORTANT)
    }

    private val engine = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName?, service: IBinder?) {}
        override fun onServiceDisconnected(name: ComponentName?) {} // engine process ended; the screen shows why
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_PLAY_PAUSE -> remote(if (playing) "pause" else "play")
            ACTION_NEXT -> remote("next")
            ACTION_PREV -> remote("prev")
        }
        return START_STICKY
    }

    /** Closing the app from recent apps while nothing plays stops Vybe completely. */
    override fun onTaskRemoved(rootIntent: Intent?) {
        if (!playing) {
            stopSelf()
            android.os.Process.killProcess(android.os.Process.myPid())
        }
    }

    override fun onDestroy() {
        keepAwake(false)
        runCatching { unbindService(engine) }
        session.release()
        instance = null
        super.onDestroy()
    }

    private fun remote(cmd: String) {
        MainActivity.instance?.remote(cmd)
    }

    // Earbud and headset buttons. Most earbuds send "next" for a double tap, but some (and
    // wired headsets) send play/pause twice or three times: 1 press = play/pause,
    // 2 = next song, 3 = previous song.
    private val main = Handler(Looper.getMainLooper())
    private var presses = 0
    private val pressesDone = Runnable {
        when (presses) {
            1 -> remote(if (playing) "pause" else "play")
            2 -> remote("next")
            else -> remote("prev")
        }
        presses = 0
    }
    @Suppress("DEPRECATION")
    private fun mediaButton(intent: Intent): Boolean {
        val e = intent.getParcelableExtra<KeyEvent>(Intent.EXTRA_KEY_EVENT) ?: return false
        val code = e.keyCode
        val handled = code in setOf(
            KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, KeyEvent.KEYCODE_HEADSETHOOK, KeyEvent.KEYCODE_MEDIA_PLAY, KeyEvent.KEYCODE_MEDIA_PAUSE,
            KeyEvent.KEYCODE_MEDIA_STOP, KeyEvent.KEYCODE_MEDIA_NEXT, KeyEvent.KEYCODE_MEDIA_PREVIOUS,
            KeyEvent.KEYCODE_MEDIA_FAST_FORWARD, KeyEvent.KEYCODE_MEDIA_REWIND,
        )
        if (!handled) return false
        if (e.action != KeyEvent.ACTION_DOWN || e.repeatCount > 0) return true // one action per press
        when (code) {
            KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, KeyEvent.KEYCODE_HEADSETHOOK -> {
                presses++
                main.removeCallbacks(pressesDone)
                if (presses >= 3) pressesDone.run() else main.postDelayed(pressesDone, 400)
            }
            KeyEvent.KEYCODE_MEDIA_PLAY -> remote("play")
            KeyEvent.KEYCODE_MEDIA_PAUSE, KeyEvent.KEYCODE_MEDIA_STOP -> remote("pause")
            KeyEvent.KEYCODE_MEDIA_NEXT -> remote("next")
            KeyEvent.KEYCODE_MEDIA_PREVIOUS -> remote("prev")
            KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> remote("seekby:10")
            KeyEvent.KEYCODE_MEDIA_REWIND -> remote("seekby:-10")
        }
        return true
    }

    // While music plays with the screen off, keep the CPU and Wi-Fi awake so it doesn't stop.
    private val wake by lazy {
        (getSystemService(Context.POWER_SERVICE) as PowerManager).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Vybe:playback").apply { setReferenceCounted(false) }
    }
    @Suppress("DEPRECATION")
    private val wifi by lazy {
        (applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager)
            .createWifiLock(if (Build.VERSION.SDK_INT >= 29) WifiManager.WIFI_MODE_FULL_LOW_LATENCY else WifiManager.WIFI_MODE_FULL_HIGH_PERF, "Vybe:playback")
            .apply { setReferenceCounted(false) }
    }
    private fun keepAwake(on: Boolean) {
        if (on) { wake.acquire(4 * 60 * 60 * 1000L); if (!wifi.isHeld) wifi.acquire() }
        else { if (wake.isHeld) wake.release(); if (wifi.isHeld) wifi.release() }
    }

    /** Called from the web UI (through MainActivity's bridge) when the song or state changes. */
    fun update(t: String, a: String, c: String?, isPlaying: Boolean, dur: Double, pos: Double) {
        title = t.ifBlank { "Vybe" }
        artist = a
        if (isPlaying != playing) keepAwake(isPlaying)
        playing = isPlaying
        duration = (dur * 1000).toLong()
        position = (pos * 1000).toLong()
        if (c != coverUrl) {
            coverUrl = c
            cover = null
            if (c != null) thread {
                cover = runCatching { URL(c).openStream().use(BitmapFactory::decodeStream) }.getOrNull()
                refresh()
            }
        }
        refresh()
    }

    @Synchronized private fun refresh() {
        session.setMetadata(
            MediaMetadataCompat.Builder()
                .putString(MediaMetadataCompat.METADATA_KEY_TITLE, title)
                .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, artist)
                .putLong(MediaMetadataCompat.METADATA_KEY_DURATION, duration)
                .putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, cover)
                .build()
        )
        session.setPlaybackState(
            PlaybackStateCompat.Builder()
                .setActions(
                    // Bluetooth earbuds only treat Vybe as a player if it takes all the basic
                    // controls (stop, rewind and fast-forward too).
                    PlaybackStateCompat.ACTION_PLAY or PlaybackStateCompat.ACTION_PAUSE or PlaybackStateCompat.ACTION_PLAY_PAUSE or
                        PlaybackStateCompat.ACTION_STOP or PlaybackStateCompat.ACTION_REWIND or PlaybackStateCompat.ACTION_FAST_FORWARD or
                        PlaybackStateCompat.ACTION_SKIP_TO_NEXT or PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS or PlaybackStateCompat.ACTION_SEEK_TO
                )
                .setState(if (playing) PlaybackStateCompat.STATE_PLAYING else PlaybackStateCompat.STATE_PAUSED, position, if (playing) 1f else 0f)
                .build()
        )
        getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, build())
    }

    private fun action(icon: Int, label: String, act: String) = NotificationCompat.Action(
        icon, label,
        PendingIntent.getService(this, act.hashCode(), Intent(this, PlayerService::class.java).setAction(act), PendingIntent.FLAG_IMMUTABLE)
    )

    private fun build(): Notification {
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title)
            .setContentText(artist)
            .setLargeIcon(cover)
            .setContentIntent(open)
            .setOngoing(playing)
            .setOnlyAlertOnce(true)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .addAction(action(android.R.drawable.ic_media_previous, "Previous", ACTION_PREV))
            .addAction(
                action(
                    if (playing) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play,
                    if (playing) "Pause" else "Play", ACTION_PLAY_PAUSE
                )
            )
            .addAction(action(android.R.drawable.ic_media_next, "Next", ACTION_NEXT))
            .setStyle(MediaStyle().setMediaSession(session.sessionToken).setShowActionsInCompactView(0, 1, 2))
            .build()
    }

    private fun startInForeground() {
        val n = build()
        if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIFICATION_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
        else startForeground(NOTIFICATION_ID, n)
    }

    companion object {
        const val CHANNEL = "playback"
        const val NOTIFICATION_ID = 1
        const val ACTION_PLAY_PAUSE = "app.vybe.PLAY_PAUSE"
        const val ACTION_NEXT = "app.vybe.NEXT"
        const val ACTION_PREV = "app.vybe.PREV"
        @Volatile var instance: PlayerService? = null
        fun start(context: Context) {
            context.startForegroundService(Intent(context, PlayerService::class.java))
        }
    }
}
