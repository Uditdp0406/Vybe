package app.vybe

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.provider.MediaStore
import java.io.File

/**
 * The songs stored on the phone (any folder: Music, Download, WhatsApp Audio…), from
 * Android's media library. Vybe's engine asks for this list when it scans for local files,
 * then reads each file's tags and artwork itself.
 */
object MediaLibrary {
    /** Android 13+ asks for "Music and audio"; older versions for storage. */
    val PERMISSION: String =
        if (Build.VERSION.SDK_INT >= 33) Manifest.permission.READ_MEDIA_AUDIO else Manifest.permission.READ_EXTERNAL_STORAGE

    fun allowed(context: Context) = context.checkSelfPermission(PERMISSION) == PackageManager.PERMISSION_GRANTED

    fun list(context: Context): Map<String, Any?> {
        if (!allowed(context)) return mapOf("permission" to false, "files" to emptyList<String>())
        val files = mutableListOf<String>()
        @Suppress("DEPRECATION") // DATA still holds a readable path for media files
        val projection = mutableListOf(MediaStore.Audio.Media.DATA, MediaStore.Audio.Media.DURATION)
        // Songs, not ringtones, alarms or notification sounds: either marked as music, or a minute or longer.
        val where = "(${MediaStore.Audio.Media.IS_MUSIC} != 0 OR ${MediaStore.Audio.Media.DURATION} >= 60000)" +
            " AND ${MediaStore.Audio.Media.IS_RINGTONE} = 0 AND ${MediaStore.Audio.Media.IS_NOTIFICATION} = 0 AND ${MediaStore.Audio.Media.IS_ALARM} = 0" +
            " AND ${MediaStore.Audio.Media.DURATION} >= 30000"
        context.contentResolver.query(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, projection.toTypedArray(), where, null, null)?.use { c ->
            val data = c.getColumnIndexOrThrow(MediaStore.Audio.Media.DATA)
            while (c.moveToNext()) {
                val path = c.getString(data) ?: continue
                // Vybe's own downloads (copied to Music/Vybe) are already in Downloads
                if (path.contains("/Music/Vybe/")) continue
                if (File(path).canRead()) files += path
            }
        }
        return mapOf("permission" to true, "files" to files)
    }
}
