pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositories {
        google()
        mavenCentral()
        maven("https://jitpack.io") // NewPipeExtractor is published here
    }
}
rootProject.name = "vybe-android"
include(":extractor")
if (file("local.properties").exists() || System.getenv("ANDROID_HOME") != null) include(":app")
