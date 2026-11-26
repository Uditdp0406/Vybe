package vybe.extractor

/** For testing on a computer: `gradle :extractor:run --args="4900"`. */
fun main(args: Array<String>) {
    val port = args.firstOrNull()?.toIntOrNull() ?: 4900
    Extractor.init()
    ExtractorServer(port).start(fi.iki.elonen.NanoHTTPD.SOCKET_READ_TIMEOUT, false)
    println("Vybe extractor listening on http://127.0.0.1:$port")
    Thread.currentThread().join()
}
