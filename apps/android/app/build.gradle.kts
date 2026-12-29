import com.github.triplet.gradle.androidpublisher.ReleaseStatus
import org.jetbrains.kotlin.gradle.dsl.JvmTarget
import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.oss.licenses)
    alias(libs.plugins.google.services)
    alias(libs.plugins.play.publisher)
}

val localProperties =
    Properties().apply {
        val localPropertiesFile = rootProject.file("local.properties")
        if (localPropertiesFile.exists()) {
            localPropertiesFile.inputStream().use(::load)
        }
    }

fun configuredProperty(name: String, defaultValue: String = ""): String =
    providers.gradleProperty(name).orElse(localProperties.getProperty(name, defaultValue)).get()

val developmentApiBaseUrl = configuredProperty("apiBaseUrl", "http://10.0.2.2:8787")
val productionApiBaseUrl = configuredProperty("productionApiBaseUrl")
// The password reset link opens in the host's browser, not the emulator, and
// the API trusts only the Web origins listed in BETTER_AUTH_TRUSTED_ORIGINS.
val developmentWebBaseUrl = configuredProperty("webBaseUrl", "http://localhost:5173")
val productionWebBaseUrl = configuredProperty("productionWebBaseUrl", "https://filoreader.app")
val releaseKeystorePath = configuredProperty("releaseKeystorePath")
val releaseKeystorePassword = configuredProperty("releaseKeystorePassword")
val releaseKeyAlias = configuredProperty("releaseKeyAlias")
val releaseKeyPassword = configuredProperty("releaseKeyPassword")
// `just android release` passes the commit count so every upload gets a higher code.
val appVersionCode = configuredProperty("versionCode", "1").toInt()
val playServiceAccountKeyPath = configuredProperty("playServiceAccountKeyPath")
// "alpha" is the Play Console's default closed testing track.
val playTrack = configuredProperty("playTrack", "alpha")

fun asBuildConfigString(value: String): String =
    "\"${value.replace("\\", "\\\\").replace("\"", "\\\"")}\""

fun validateProductionConfiguration() {
    require(productionApiBaseUrl == "https://api.filoreader.app") {
        "Release builds require productionApiBaseUrl=https://api.filoreader.app"
    }
    require(productionWebBaseUrl == "https://filoreader.app") {
        "Release builds require productionWebBaseUrl=https://filoreader.app"
    }
}

fun validateReleaseSigningConfiguration() {
    require(releaseKeystorePath.isNotBlank()) {
        "Release builds require releaseKeystorePath in local.properties"
    }
    require(rootProject.file(releaseKeystorePath).isFile) {
        "Release keystore was not found at $releaseKeystorePath"
    }
    require(releaseKeystorePassword.isNotBlank() && releaseKeyAlias.isNotBlank() && releaseKeyPassword.isNotBlank()) {
        "Release builds require release keystore credentials in local.properties"
    }
}

fun validatePlayPublishingConfiguration() {
    require(playServiceAccountKeyPath.isNotBlank()) {
        "Publishing to Google Play requires playServiceAccountKeyPath in local.properties"
    }
    require(rootProject.file(playServiceAccountKeyPath).isFile) {
        "Play service account key was not found at $playServiceAccountKeyPath"
    }
    require(appVersionCode > 1) {
        "Publishing to Google Play requires -PversionCode (use just android release)"
    }
}

gradle.taskGraph.whenReady {
    if (allTasks.any { it.name.contains("Release") }) {
        validateProductionConfiguration()
        validateReleaseSigningConfiguration()
    }
    if (allTasks.any { it.name.startsWith("publish") }) {
        validatePlayPublishingConfiguration()
    }
}

android {
    namespace = "com.filo.app"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.filo.app"
        minSdk = 24
        targetSdk = 36
        versionCode = appVersionCode
        versionName = "1.0"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        vectorDrawables {
            useSupportLibrary = true
        }
    }

    // The licenses of the bundled assets, for every platform.
    sourceSets["main"].assets.srcDir("../../../shared/licenses")

    signingConfigs {
        create("release") {
            // Debug builds work without a keystore; release builds validate it above.
            if (releaseKeystorePath.isNotBlank()) storeFile = rootProject.file(releaseKeystorePath)
            storePassword = releaseKeystorePassword
            keyAlias = releaseKeyAlias
            keyPassword = releaseKeyPassword
        }
    }

    buildTypes {
        debug {
            buildConfigField("String", "API_BASE_URL", asBuildConfigString(developmentApiBaseUrl))
            buildConfigField("String", "WEB_BASE_URL", asBuildConfigString(developmentWebBaseUrl))
        }

        release {
            buildConfigField("String", "API_BASE_URL", asBuildConfigString(productionApiBaseUrl))
            buildConfigField("String", "WEB_BASE_URL", asBuildConfigString(productionWebBaseUrl))
            signingConfig = signingConfigs.getByName("release")
            // R8 shrinks and obfuscates the release; the default rules keep
            // @JavascriptInterface methods, and libraries ship their own rules.
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
        }
    }

    compileOptions {
        isCoreLibraryDesugaringEnabled = true
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlin {
        compilerOptions {
            jvmTarget.set(JvmTarget.JVM_17)
        }
    }

    buildFeatures {
        buildConfig = true
        compose = true
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
            excludes += "META-INF/versions/9/OSGI-INF/MANIFEST.MF"
        }
    }

    // Keep every supported locale in the base APK for platform resources and
    // previews. The app UI uses its own observable language preference so a
    // selection is applied without recreating the Activity.
    bundle {
        language {
            enableSplit = false
        }
    }
}

play {
    if (playServiceAccountKeyPath.isNotBlank()) {
        serviceAccountCredentials.set(rootProject.file(playServiceAccountKeyPath))
    }
    track.set(playTrack)
    defaultToAppBundles.set(true)
    releaseStatus.set(ReleaseStatus.COMPLETED)
}

dependencies {
    coreLibraryDesugaring(libs.desugar.jdk.libs)
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.activity.compose)
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.ui.graphics)
    implementation(libs.androidx.compose.ui.tooling.preview)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.navigation.compose)
    implementation(libs.google.material)
    implementation(libs.mlkit.translate)
    implementation(libs.mlkit.language.id)
    implementation(platform(libs.firebase.bom))
    implementation(libs.firebase.analytics)

    testImplementation(libs.junit)
    androidTestImplementation(libs.androidx.junit)
    androidTestImplementation(libs.androidx.espresso.core)
    androidTestImplementation(platform(libs.androidx.compose.bom))
    androidTestImplementation(libs.androidx.compose.ui.test.junit4)
    debugImplementation(libs.androidx.compose.ui.tooling)
    debugImplementation(libs.androidx.compose.ui.test.manifest)
}
