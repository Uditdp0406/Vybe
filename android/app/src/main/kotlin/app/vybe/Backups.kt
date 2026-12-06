package app.vybe

import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Build
import android.provider.MediaStore

/**
 * Vybe's backup copy in the phone's Downloads/Vybe folder. Files an app puts in Downloads
 * stay when the app is uninstalled, so after a reinstall the person can pick it to restore.
 */
object Backups {
    private const val NAME = "Vybe backup.json"
    private const val FOLDER = "Download/Vybe"
    private const val PREF = "backup"

    /** Write the backup over Vybe's last copy (or make a new one). Android 10+. */
    fun saveCopy(context: Context, json: String) {
        if (Build.VERSION.SDK_INT < 29) return
        val prefs = context.getSharedPreferences(PREF, Context.MODE_PRIVATE)
        val bytes = json.toByteArray()
        val r = context.contentResolver
        // The copy this install made before, if it's still there and still ours.
        prefs.getString("uri", null)?.let { saved ->
            val ok = runCatching { r.openOutputStream(Uri.parse(saved), "wt")!!.use { it.write(bytes) } }.isSuccess
            if (ok) return
        }
        runCatching {
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, NAME)
                put(MediaStore.Downloads.MIME_TYPE, "application/json")
                put(MediaStore.Downloads.RELATIVE_PATH, FOLDER)
                put(MediaStore.Downloads.IS_PENDING, 1)
            }
            val uri = r.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)!!
            r.openOutputStream(uri, "wt")!!.use { it.write(bytes) }
            values.clear()
            values.put(MediaStore.Downloads.IS_PENDING, 0)
            r.update(uri, values, null, null)
            prefs.edit().putString("uri", uri.toString()).apply()
        }.onFailure { NodeRunner.log(context, "[Vybe] Couldn't save the backup copy: $it") }
    }

    /** Where the file picker should open: the Downloads folder. */
    fun downloadsFolder(): Uri? = if (Build.VERSION.SDK_INT >= 26)
        runCatching { Uri.parse("content://com.android.externalstorage.documents/document/primary%3ADownload%2FVybe") }.getOrNull()
    else null

}
