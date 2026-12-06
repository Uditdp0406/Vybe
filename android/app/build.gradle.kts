// Vybe for Android: Vybe's own Node server (via nodejs-mobile) + NewPipe's extractor in place
// of yt-dlp + the same web UI in a full-screen WebView, with a media notification.
import java.util.zip.ZipFile

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val repoRoot = rootDir.parentFile                       // the Vybe repo
// nodejs-mobile (bin/<abi>/libnode.so + include/), kept outside the repo because it's large:
// set VYBE_LIBNODE, or unpack it to %LOCALAPPDATA%/vybe-build/libnode (or android/app/libnode).
val nodeMobile = listOfNotNull(
    System.getenv("VYBE_LIBNODE")?.let(::File),
    System.getenv("LOCALAPPDATA")?.let { File(it, "vybe-build/libnode") },
    file("libnode"),
).firstOrNull { File(it, "include/node/node.h").exists() }
    ?: error("nodejs-mobile not found: unpack nodejs-mobile-v18.20.4-android.zip and set VYBE_LIBNODE to that folder")

android {
    namespace = "app.vybe"
    compileSdk = 35
    ndkVersion = "27.2.12479018"

    defaultConfig {
        applicationId = "app.vybe.player"
        minSdk = 26
        targetSdk = 35
        versionCode = 13
        versionName = "1.4.4"
        // Phones are ARM. For the x86_64 emulator, build with -Pvybe.abis=x86_64
        ndk { abiFilters += ((findProperty("vybe.abis") as String?)?.split(",") ?: listOf("arm64-v8a", "armeabi-v7a")) }
        externalNativeBuild { cmake { arguments += listOf("-DANDROID_STL=c++_shared", "-DNODE_DIR=${nodeMobile.absolutePath.replace('\\', '/')}") } }
    }
    externalNativeBuild {
        cmake {
            path = file("src/main/cpp/CMakeLists.txt")
            version = "3.31.4" // 3.22 from the SDK needs the Visual C++ runtime on Windows
            // CMake's working files go next to the other build output, outside the repo/OneDrive.
            buildStagingDirectory = layout.buildDirectory.dir("cxx").get().asFile
        }
    }
    sourceSets["main"].jniLibs.srcDir(File(nodeMobile, "bin"))
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
        isCoreLibraryDesugaringEnabled = true // NewPipeExtractor uses newer Java APIs
    }
    kotlinOptions { jvmTarget = "17" }
    // Every Vybe release must be signed with the same key, or phones refuse the update.
    // It's this PC's Android debug key (backed up outside the repo); on another PC pass
    // -Pvybe.keystore=path\to\vybe-signing.keystore. The build stops if the key isn't there,
    // rather than quietly signing with a different one.
    signingConfigs {
        create("vybe") {
            val path = (project.findProperty("vybe.keystore") as String?)
                ?: File(System.getProperty("user.home"), ".android/debug.keystore").path
            storeFile = File(path).also { require(it.isFile) { "Vybe signing key not found at $it (see 'Vybe signing key' backup)" } }
            storePassword = "android"
            keyAlias = "androiddebugkey"
            keyPassword = "android"
        }
    }
    buildTypes {
        release { isMinifyEnabled = false; signingConfig = signingConfigs.getByName("vybe") }
    }
    packaging {
        jniLibs { useLegacyPackaging = true }
        resources { excludes += listOf("META-INF/*.kotlin_module", "META-INF/DEPENDENCIES", "META-INF/LICENSE*", "META-INF/NOTICE*") }
    }
}

dependencies {
    implementation(project(":extractor"))
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.media:media:1.7.0")
    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs_nio:2.1.3")
}

// Pack Vybe's server (the same files you run on a computer) into one zip in the app's
// assets. The app unpacks it on first launch and after updates.
val packNodeProject by tasks.registering(Zip::class) {
    from(repoRoot) {
        include("server.js", "online.js", "recommend.js", "blend.js", "search.js", "lyrics.js", "romanize.js", "package.json", "public/**", "node_modules/**")
    }
    // Node for Android can't load Unicode property data, so \p{â€¦} patterns are a syntax error
    // there. express's path-to-regexp uses them only to check route parameter names (Vybe's are
    // plain ASCII like :id): give the app's copy equivalent ASCII-plus-any-non-ASCII ranges.
    filesMatching("node_modules/path-to-regexp/dist/index.js") {
        filter { line ->
            line.replace("\\p{ID_Start}", "A-Za-z\\u00aa-\\uffff")
                .replace("\\p{ID_Continue}", "0-9A-Za-z_\\u00aa-\\uffff")
        }
    }
    // Fail the build if any other \p{â€¦} pattern sneaks into what the app loads.
    doLast {
        val zip = archiveFile.get().asFile
        ZipFile(zip).use { z ->
            val bad = z.entries().toList().filter { it.name.endsWith(".js") && !it.name.contains("/music-metadata/") && !it.name.contains("/file-type/") && !it.name.contains("/strtok3/") && !it.name.contains("/token-types/") }
                .filter { e -> z.getInputStream(e).bufferedReader().readText().let { Regex("""\\[pP]\{""").containsMatchIn(it.replace(Regex("""//[^\n]*"""), "")) } }
                .map { it.name }
            if (bad.isNotEmpty()) throw GradleException("These files use \\p{â€¦} regex patterns, which Node on Android rejects: $bad")
        }
    }
    archiveFileName.set("nodejs-project.zip")
    destinationDirectory.set(layout.buildDirectory.dir("generated/node-assets"))
}
android.sourceSets["main"].assets.srcDir(layout.buildDirectory.dir("generated/node-assets"))
tasks.named("preBuild") { dependsOn(packNodeProject) }
