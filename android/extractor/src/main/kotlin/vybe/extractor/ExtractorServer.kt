package vybe.extractor


import fi.iki.elonen.NanoHTTPD

/**
 * The extractor as a local web server, so Vybe's Node server can ask it questions:
 * GET /stream?id=…, /video?id=…, /search?q=…&n=…, /mix?id=…, /health. Listens on
 * 127.0.0.1 only: nothing outside the phone can reach it.
 */
class ExtractorServer(
    port: Int,
    /** More questions the app can answer, e.g. "media": the songs stored on the phone. */
    private val extra: Map<String, (Map<String, String>) -> Map<String, Any?>> = emptyMap(),
) : NanoHTTPD("127.0.0.1", port) {
    override fun serve(session: IHTTPSession): Response {
        val p = session.parameters.mapValues { it.value.firstOrNull().orEmpty() }
        return try {
            val body = when (session.uri.trim('/')) {
                "health" -> mapOf("ok" to true)
                "stream" -> Extractor.stream(p["id"].orEmpty(), p["format"] == "m4a")
                "video" -> Extractor.video(p["id"].orEmpty())
                "search" -> Extractor.search(p["q"].orEmpty(), p["n"]?.toIntOrNull() ?: 15)
                "mix" -> Extractor.mix(p["id"].orEmpty())
                else -> extra[session.uri.trim('/')]?.invoke(p) ?: return json(Response.Status.NOT_FOUND, mapOf("error" to "Not found"))
            }
            json(Response.Status.OK, body)
        } catch (e: Exception) {
            json(Response.Status.INTERNAL_ERROR, mapOf("error" to (e.message ?: e.javaClass.simpleName).take(300)))
        }
    }

    private fun json(status: Response.Status, body: Map<String, Any?>): Response =
        newFixedLengthResponse(status, "application/json", Json.write(body))
}
