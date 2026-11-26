// NewPipe's YouTube extractor behind a tiny local web server. Plain Kotlin/JVM so it can be
// tested on a computer (`gradlew :extractor:run`) as well as used inside the Android app.
plugins {
    id("org.jetbrains.kotlin.jvm")
    application
}
java { toolchain { languageVersion.set(JavaLanguageVersion.of(17)) } }
kotlin { jvmToolchain(17) }
dependencies {
    api("com.github.TeamNewPipe:NewPipeExtractor:v0.27.1")
    api("com.squareup.okhttp3:okhttp:4.12.0")
    api("org.nanohttpd:nanohttpd:2.3.1")
}
application { mainClass.set("vybe.extractor.MainKt") }
