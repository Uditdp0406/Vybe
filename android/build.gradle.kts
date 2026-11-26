plugins {
    id("com.android.application") version "8.7.3" apply false
    id("org.jetbrains.kotlin.android") version "2.0.21" apply false
    id("org.jetbrains.kotlin.jvm") version "2.0.21" apply false
}

// Keep build output out of the repo folder (it's large, and OneDrive locks files it syncs).
val outRoot = File(System.getenv("LOCALAPPDATA") ?: System.getProperty("java.io.tmpdir"), "vybe-build/out")
allprojects { layout.buildDirectory.set(File(outRoot, project.name)) }
