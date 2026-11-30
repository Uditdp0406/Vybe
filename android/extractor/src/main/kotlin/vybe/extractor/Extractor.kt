package vybe.extractor

import org.schabi.newpipe.extractor.MediaFormat
import org.schabi.newpipe.extractor.NewPipe
import org.schabi.newpipe.extractor.ServiceList
import org.schabi.newpipe.extractor.localization.ContentCountry
import org.schabi.newpipe.extractor.localization.Localization
import org.schabi.newpipe.extractor.playlist.PlaylistInfo
import org.schabi.newpipe.extractor.search.SearchInfo
import org.schabi.newpipe.extractor.services.youtube.linkHandler.YoutubeSearchQueryHandlerFactory
import org.schabi.newpipe.extractor.stream.DeliveryMethod
import org.schabi.newpipe.extractor.stream.StreamInfo
import org.schabi.newpipe.extractor.stream.StreamInfoItem

/**
 * Answers the four questions Vybe's server asks yt-dlp on a computer, using NewPipe's
 * extractor instead (it runs on phones). The shapes match what online.js expects.
 */
object Extractor {
    private val ID = Regex("^[A-Za-z0-9_-]{11}$")
    private val yt get() = ServiceList.YouTube

    fun init(country: String = "IN") {
        NewPipe.init(OkDownloader.instance, Localization("en", "US"), ContentCountry(country))
    }

    private fun watchUrl(id: String): String {
        require(ID.matches(id)) { "Bad video id" }
        return "https://www.youtube.com/watch?v=$id"
    }

    private fun idOf(url: String): String? = Regex("[?&]v=([A-Za-z0-9_-]{11})").find(url)?.groupValues?.get(1)

    private fun item(it: StreamInfoItem): Map<String, Any?>? {
        val id = idOf(it.url) ?: return null
        return mapOf(
            "id" to id,
            "title" to it.name,
            "channel" to it.uploaderName,
            "duration" to it.duration.takeIf { d -> d > 0 },
            "view_count" to it.viewCount.takeIf { v -> v >= 0 },
        )
    }

    /** Best audio-only stream that can be fetched with plain HTTP range requests. */
    fun stream(id: String, m4a: Boolean = false): Map<String, Any?> {
        val info = StreamInfo.getInfo(yt, watchUrl(id))
        val all = info.audioStreams.filter { it.deliveryMethod == DeliveryMethod.PROGRESSIVE_HTTP && it.isUrl }
        // Skip the volume-squashed "DRC" copies when a normal one exists.
        val audio = all.filterNot { "drc" in it.content.substringAfter("xtags=", "").substringBefore("&").lowercase() }
            .ifEmpty { all }
        // Bitrate in kbps as YouTube states it, falling back to the plain bitrate (in bits/s).
        fun kbps(s: org.schabi.newpipe.extractor.stream.AudioStream): Int =
            s.averageBitrate.takeIf { it > 0 } ?: s.bitrate.takeIf { it > 0 }?.div(1000) ?: 0
        val opus = setOf(MediaFormat.WEBMA_OPUS, MediaFormat.OPUS, MediaFormat.WEBMA)
        // Best sound first: Opus (~130-160 kbps) sounds clearer than AAC at the same size;
        // never the 48-70 kbps copies when a better one exists.
        // Downloads ask for AAC (.m4a): every music app and Android's Music folder take it, unlike Opus.
        val best = (if (m4a) audio.filter { it.format == MediaFormat.M4A }.maxByOrNull { kbps(it) } else null)
            ?: audio.filter { it.format in opus && kbps(it) >= 96 }.maxByOrNull { kbps(it) }
            ?: audio.filter { it.format == MediaFormat.M4A && kbps(it) >= 96 }.maxByOrNull { kbps(it) }
            ?: audio.maxByOrNull { kbps(it) }
            ?: error("No playable audio stream")
        val mime = when (best.format) {
            MediaFormat.M4A -> "audio/mp4"
            MediaFormat.WEBMA, MediaFormat.WEBMA_OPUS, MediaFormat.OPUS -> "audio/webm"
            MediaFormat.MP3 -> "audio/mpeg"
            else -> "application/octet-stream"
        }
        return mapOf(
            "url" to best.content,
            "mime" to mime,
            "size" to best.itagItem?.contentLength?.takeIf { it > 0 },
            "duration" to info.duration.takeIf { it > 0 },
            "headers" to mapOf("User-Agent" to OkDownloader.USER_AGENT),
        )
    }

    /** Title, channel, length and views of one video. */
    fun video(id: String): Map<String, Any?> {
        val info = StreamInfo.getInfo(yt, watchUrl(id))
        return mapOf(
            "id" to id,
            "title" to info.name,
            "channel" to info.uploaderName,
            "duration" to info.duration.takeIf { it > 0 },
            "view_count" to info.viewCount.takeIf { it >= 0 },
        )
    }

    fun search(q: String, n: Int): Map<String, Any?> {
        val handler = yt.searchQHFactory.fromQuery(q, listOf(YoutubeSearchQueryHandlerFactory.VIDEOS), "")
        val info = SearchInfo.getInfo(yt, handler)
        val entries = info.relatedItems.filterIsInstance<StreamInfoItem>().mapNotNull(::item).take(n.coerceIn(1, 50))
        return mapOf("entries" to entries)
    }

    /** YouTube's Mix for a video: songs people play together with it. */
    fun mix(id: String): Map<String, Any?> {
        val info = PlaylistInfo.getInfo(yt, "${watchUrl(id)}&list=RD$id")
        return mapOf("entries" to info.relatedItems.filterIsInstance<StreamInfoItem>().mapNotNull(::item))
    }
}
