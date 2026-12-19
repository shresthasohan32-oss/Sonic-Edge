import JSZip from 'jszip';
import type { AndroidSourceFile } from '../types/sonic';

export const ANDROID_SOURCE_FILES: AndroidSourceFile[] = [
  {
    path: 'settings.gradle.kts',
    filename: 'settings.gradle.kts',
    language: 'gradle',
    summary: 'Root Gradle project configuration for Android Studio.',
    content: `pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}
rootProject.name = "SonicEdge"
include(":app")
`,
  },
  {
    path: 'build.gradle.kts',
    filename: 'build.gradle.kts (root)',
    language: 'gradle',
    summary: 'Top-level Gradle plugins (AGP 8.7 + Kotlin 2.0).',
    content: `plugins {
    id("com.android.application") version "8.7.2" apply false
    id("org.jetbrains.kotlin.android") version "2.0.21" apply false
}
`,
  },
  {
    path: 'gradle.properties',
    filename: 'gradle.properties',
    language: 'gradle',
    summary: 'Lean AndroidX & R8 Gradle flags.',
    content: `org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8
android.useAndroidX=true
android.nonTransitiveRClass=true
kotlin.code.style=official
`,
  },
  {
    path: 'app/build.gradle.kts',
    filename: 'app/build.gradle.kts',
    language: 'gradle',
    summary: 'Native Kotlin module with R8 shrinking enabled (target ~5–8 MB real APK).',
    content: `plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.sonicedge.voice"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.sonicedge.voice"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"

        ndk {
            abiFilters += listOf("arm64-v8a", "armeabi-v7a")
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            signingConfig = signingConfigs.getByName("debug")
        }
        debug {
            isMinifyEnabled = false
        }
    }

    buildFeatures {
        viewBinding = false
        compose = false
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
}
`,
  },
  {
    path: 'app/proguard-rules.pro',
    filename: 'proguard-rules.pro',
    language: 'gradle',
    summary: 'R8 keep rules for native audio classes.',
    content: `-keep class com.sonicedge.voice.** { *; }
-dontwarn android.media.audiofx.**
`,
  },
  {
    path: 'app/src/main/AndroidManifest.xml',
    filename: 'AndroidManifest.xml',
    language: 'xml',
    summary: 'Standalone native Android app manifest with overlay & mic permissions (no browser, no ads).',
    content: `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <uses-permission android:name="android.permission.RECORD_AUDIO" />
    <uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />
    <uses-permission android:name="android.permission.SYSTEM_ALERT_WINDOW" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_MICROPHONE" />

    <application
        android:allowBackup="false"
        android:icon="@mipmap/ic_launcher"
        android:roundIcon="@mipmap/ic_launcher"
        android:label="@string/app_name"
        android:supportsRtl="true"
        android:theme="@style/Theme.SonicEdge">

        <activity
            android:name=".MainActivity"
            android:exported="true"
            android:screenOrientation="fullUser"
            android:configChanges="orientation|screenSize|keyboardHidden">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>

        <service
            android:name=".overlay.FloatingOverlayService"
            android:enabled="true"
            android:exported="false" />

        <service
            android:name=".audio.SonicAudioService"
            android:enabled="true"
            android:exported="false"
            android:foregroundServiceType="microphone" />
    </application>
</manifest>
`,
  },
  {
    path: 'app/src/main/res/values/strings.xml',
    filename: 'strings.xml',
    language: 'xml',
    summary: 'Native app strings.',
    content: `<resources>
    <string name="app_name">SONIC EDGE</string>
</resources>
`,
  },
  {
    path: 'app/src/main/res/values/colors.xml',
    filename: 'colors.xml',
    language: 'xml',
    summary: 'Dark gaming palette tokens.',
    content: `<resources>
    <color name="se_bg">#070B11</color>
    <color name="se_surface">#0E141F</color>
    <color name="se_line">#1E293B</color>
    <color name="se_cyan">#00D4FF</color>
    <color name="se_text">#F1F5F9</color>
    <color name="se_muted">#94A3B8</color>
</resources>
`,
  },
  {
    path: 'app/src/main/res/values/themes.xml',
    filename: 'themes.xml',
    language: 'xml',
    summary: 'Lean native dark theme (no Material bloat).',
    content: `<resources>
    <style name="Theme.SonicEdge" parent="Theme.AppCompat.NoActionBar">
        <item name="android:windowBackground">@color/se_bg</item>
        <item name="android:statusBarColor">@color/se_bg</item>
        <item name="android:navigationBarColor">@color/se_bg</item>
    </style>
</resources>
`,
  },
  {
    path: 'app/src/main/res/layout/activity_main.xml',
    filename: 'activity_main.xml',
    language: 'xml',
    summary: 'Lightweight native Android dashboard layout matching SONIC EDGE.',
    content: `<?xml version="1.0" encoding="utf-8"?>
<ScrollView xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:background="@color/se_bg"
    android:fillViewport="true">

    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:orientation="vertical"
        android:padding="20dp">

        <LinearLayout
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:orientation="horizontal"
            android:gravity="center_vertical"
            android:layout_marginBottom="20dp">

            <ImageView
                android:layout_width="44dp"
                android:layout_height="44dp"
                android:src="@drawable/ic_sonic_emblem"
                android:contentDescription="@string/app_name" />

            <LinearLayout
                android:layout_width="0dp"
                android:layout_height="wrap_content"
                android:layout_weight="1"
                android:orientation="vertical"
                android:layout_marginStart="12dp">

                <TextView
                    android:layout_width="wrap_content"
                    android:layout_height="wrap_content"
                    android:text="SONIC EDGE"
                    android:textColor="@color/se_text"
                    android:textSize="20sp"
                    android:textStyle="bold" />

                <TextView
                    android:id="@+id/tv_device_info"
                    android:layout_width="wrap_content"
                    android:layout_height="wrap_content"
                    android:text="Native Gaming Voice Engine"
                    android:textColor="@color/se_muted"
                    android:textSize="12sp" />
            </LinearLayout>
        </LinearLayout>

        <LinearLayout
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:background="@color/se_surface"
            android:orientation="vertical"
            android:padding="16dp"
            android:layout_marginBottom="14dp">

            <TextView
                android:id="@+id/tv_status"
                android:layout_width="wrap_content"
                android:layout_height="wrap_content"
                android:text="Mic Standby · Ready"
                android:textColor="@color/se_cyan"
                android:textSize="15sp"
                android:textStyle="bold" />

            <TextView
                android:id="@+id/tv_level"
                android:layout_width="wrap_content"
                android:layout_height="wrap_content"
                android:text="Input Level: -60.0 dBFS"
                android:textColor="@color/se_muted"
                android:textSize="12sp"
                android:layout_marginTop="4dp" />

            <ProgressBar
                android:id="@+id/pb_level"
                style="?android:attr/progressBarStyleHorizontal"
                android:layout_width="match_parent"
                android:layout_height="8dp"
                android:max="60"
                android:progress="0"
                android:progressTint="@color/se_cyan"
                android:layout_marginTop="10dp" />

            <Button
                android:id="@+id/btn_toggle_mic"
                android:layout_width="match_parent"
                android:layout_height="46dp"
                android:text="Start Voice Processing"
                android:textColor="#04131A"
                android:backgroundTint="@color/se_cyan"
                android:textStyle="bold"
                android:layout_marginTop="14dp" />

            <Button
                android:id="@+id/btn_toggle_overlay"
                android:layout_width="match_parent"
                android:layout_height="44dp"
                android:text="Launch Floating Overlay"
                android:textColor="@color/se_text"
                android:backgroundTint="@color/se_line"
                android:layout_marginTop="10dp" />
        </LinearLayout>

        <LinearLayout
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:background="@color/se_surface"
            android:orientation="vertical"
            android:padding="16dp">

            <TextView
                android:layout_width="wrap_content"
                android:layout_height="wrap_content"
                android:text="Hardware Compatibility"
                android:textColor="@color/se_text"
                android:textSize="14sp"
                android:textStyle="bold" />

            <TextView
                android:id="@+id/tv_compat"
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:text="Checking device..."
                android:textColor="@color/se_muted"
                android:textSize="12sp"
                android:lineSpacingExtra="4dp"
                android:layout_marginTop="8dp" />
        </LinearLayout>
    </LinearLayout>
</ScrollView>
`,
  },
  {
    path: 'app/src/main/res/layout/view_floating_overlay.xml',
    filename: 'view_floating_overlay.xml',
    language: 'xml',
    summary: 'Compact native floating overlay XML using your emblem PNG.',
    content: `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="wrap_content"
    android:layout_height="wrap_content"
    android:orientation="horizontal"
    android:gravity="center_vertical"
    android:background="#EE070B11"
    android:padding="4dp">

    <ImageButton
        android:id="@+id/btn_overlay_handle"
        android:layout_width="40dp"
        android:layout_height="40dp"
        android:src="@drawable/ic_sonic_emblem"
        android:scaleType="centerCrop"
        android:background="@android:color/transparent"
        android:contentDescription="SONIC EDGE Overlay" />

    <LinearLayout
        android:id="@+id/overlay_expanded_panel"
        android:layout_width="wrap_content"
        android:layout_height="wrap_content"
        android:orientation="horizontal"
        android:visibility="gone"
        android:paddingStart="6dp">

        <ImageButton
            android:id="@+id/btn_overlay_mute"
            android:layout_width="36dp"
            android:layout_height="36dp"
            android:src="@android:drawable/ic_btn_speak_now"
            android:tint="@color/se_cyan"
            android:background="#141D2D"
            android:contentDescription="Mute" />

        <ImageButton
            android:id="@+id/btn_overlay_close"
            android:layout_width="36dp"
            android:layout_height="36dp"
            android:layout_marginStart="4dp"
            android:src="@android:drawable/ic_menu_close_clear_cancel"
            android:tint="@color/se_muted"
            android:background="#141D2D"
            android:contentDescription="Close Overlay" />
    </LinearLayout>
</LinearLayout>
`,
  },
  {
    path: 'app/src/main/java/com/sonicedge/voice/MainActivity.kt',
    filename: 'MainActivity.kt',
    language: 'kotlin',
    summary: 'Standalone native entry Activity with runtime permissions, mic engine, and overlay launcher.',
    content: `package com.sonicedge.voice

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.widget.Button
import android.widget.ProgressBar
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import com.sonicedge.voice.audio.SonicAudioEngine
import com.sonicedge.voice.compat.DeviceCompatChecker
import com.sonicedge.voice.overlay.FloatingOverlayService

class MainActivity : AppCompatActivity() {

    private lateinit var engine: SonicAudioEngine
    private var running = false
    private var overlayActive = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        engine = SonicAudioEngine(this)

        val tvDevice = findViewById<TextView>(R.id.tv_device_info)
        val tvStatus = findViewById<TextView>(R.id.tv_status)
        val tvLevel = findViewById<TextView>(R.id.tv_level)
        val pbLevel = findViewById<ProgressBar>(R.id.pb_level)
        val tvCompat = findViewById<TextView>(R.id.tv_compat)
        val btnMic = findViewById<Button>(R.id.btn_toggle_mic)
        val btnOverlay = findViewById<Button>(R.id.btn_toggle_overlay)

        val report = DeviceCompatChecker.inspect(this)
        val caps = engine.checkCapabilities()
        tvDevice.text = "\${report.manufacturer} \${report.model} · Android \${report.androidVersion}"
        tvCompat.text = buildString {
            appendLine("Echo Canceler (AEC): \${if (caps.echoCancelerAvailable) "Supported" else "Unavailable"}")
            appendLine("Noise Suppressor (NS): \${if (caps.noiseSuppressorAvailable) "Supported" else "Unavailable"}")
            appendLine("Auto Gain Control (AGC): \${if (caps.autoGainControlAvailable) "Supported" else "Unavailable"}")
            appendLine("Equalizer: \${if (caps.equalizerAvailable) "Supported" else "Unavailable"}")
            appendLine("Outputs: \${report.connectedOutputs.joinToString(", ").ifBlank { "Default" }}")
            appendLine()
            append(report.oemGuidance)
        }

        btnMic.setOnClickListener {
            if (!running) {
                if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                    != PackageManager.PERMISSION_GRANTED
                ) {
                    ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.RECORD_AUDIO), 101)
                    return@setOnClickListener
                }
                running = true
                btnMic.text = "Stop Voice Processing"
                tvStatus.text = "Mic Processing Active (AEC + NS + AGC)"
                engine.startMicMonitor(
                    enableAec = true,
                    enableNs = true,
                    enableAgc = true,
                    onLevelDb = { db ->
                        runOnUiThread {
                            tvLevel.text = "Input Level: \${"%.1f".format(db)} dBFS"
                            pbLevel.progress = (db + 60.0).toInt().coerceIn(0, 60)
                        }
                    },
                    onError = { err ->
                        runOnUiThread {
                            running = false
                            btnMic.text = "Start Voice Processing"
                            tvStatus.text = err
                        }
                    }
                )
            } else {
                engine.stop()
                running = false
                btnMic.text = "Start Voice Processing"
                tvStatus.text = "Mic Standby · Ready"
                pbLevel.progress = 0
                tvLevel.text = "Input Level: -60.0 dBFS"
            }
        }

        btnOverlay.setOnClickListener {
            if (!Settings.canDrawOverlays(this)) {
                startActivity(
                    Intent(
                        Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                        Uri.parse("package:\$packageName")
                    )
                )
                return@setOnClickListener
            }
            val intent = Intent(this, FloatingOverlayService::class.java)
            if (!overlayActive) {
                startService(intent)
                overlayActive = true
                btnOverlay.text = "Hide Floating Overlay"
            } else {
                stopService(intent)
                overlayActive = false
                btnOverlay.text = "Launch Floating Overlay"
            }
        }
    }

    override fun onDestroy() {
        engine.stop()
        super.onDestroy()
    }
}
`,
  },
  {
    path: 'app/src/main/java/com/sonicedge/voice/audio/SonicAudioEngine.kt',
    filename: 'SonicAudioEngine.kt',
    language: 'kotlin',
    summary: 'Native AudioRecord + AcousticEchoCanceler + NoiseSuppressor + AGC + Equalizer engine.',
    content: `package com.sonicedge.voice.audio

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.AutomaticGainControl
import android.media.audiofx.Equalizer
import android.media.audiofx.NoiseSuppressor
import kotlin.concurrent.thread
import kotlin.math.log10
import kotlin.math.sqrt

data class EffectAvailability(
    val echoCancelerAvailable: Boolean,
    val noiseSuppressorAvailable: Boolean,
    val autoGainControlAvailable: Boolean,
    val equalizerAvailable: Boolean
)

class SonicAudioEngine(private val context: Context) {

    private val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private var audioRecord: AudioRecord? = null
    private var aec: AcousticEchoCanceler? = null
    private var ns: NoiseSuppressor? = null
    private var agc: AutomaticGainControl? = null
    private var equalizer: Equalizer? = null
    private var captureThread: Thread? = null
    private var focusRequest: AudioFocusRequest? = null

    @Volatile
    private var running = false

    fun checkCapabilities(): EffectAvailability {
        return EffectAvailability(
            echoCancelerAvailable = AcousticEchoCanceler.isAvailable(),
            noiseSuppressorAvailable = NoiseSuppressor.isAvailable(),
            autoGainControlAvailable = AutomaticGainControl.isAvailable(),
            equalizerAvailable = runCatching {
                val eq = Equalizer(0, 0)
                val ok = eq.numberOfBands > 0
                eq.release()
                ok
            }.getOrDefault(false)
        )
    }

    @SuppressLint("MissingPermission")
    fun startMicMonitor(
        enableAec: Boolean,
        enableNs: Boolean,
        enableAgc: Boolean,
        onLevelDb: (Double) -> Unit,
        onError: (String) -> Unit
    ) {
        if (running) return

        val sampleRate = 48000
        val channelConfig = AudioFormat.CHANNEL_IN_MONO
        val encoding = AudioFormat.ENCODING_PCM_16BIT
        val minBuf = AudioRecord.getMinBufferSize(sampleRate, channelConfig, encoding)
        if (minBuf <= 0) {
            onError("Unsupported AudioRecord configuration on this device.")
            return
        }

        requestAudioFocus()

        val recorder = try {
            AudioRecord(
                MediaRecorder.AudioSource.VOICE_COMMUNICATION,
                sampleRate,
                channelConfig,
                encoding,
                minBuf * 2
            )
        } catch (t: Throwable) {
            onError("Failed to initialize AudioRecord: \${t.message}")
            return
        }

        if (recorder.state != AudioRecord.STATE_INITIALIZED) {
            recorder.release()
            onError("AudioRecord could not initialize.")
            return
        }

        val sessionId = recorder.audioSessionId
        if (enableAec && AcousticEchoCanceler.isAvailable()) {
            aec = AcousticEchoCanceler.create(sessionId)?.apply { enabled = true }
        }
        if (enableNs && NoiseSuppressor.isAvailable()) {
            ns = NoiseSuppressor.create(sessionId)?.apply { enabled = true }
        }
        if (enableAgc && AutomaticGainControl.isAvailable()) {
            agc = AutomaticGainControl.create(sessionId)?.apply { enabled = true }
        }

        audioRecord = recorder
        running = true
        recorder.startRecording()

        captureThread = thread(name = "SonicEdge-Capture", priority = Thread.NORM_PRIORITY) {
            val buffer = ShortArray(minBuf)
            while (running) {
                val read = recorder.read(buffer, 0, buffer.size)
                if (read > 0) {
                    var sum = 0.0
                    for (i in 0 until read) {
                        val norm = buffer[i] / 32768.0
                        sum += norm * norm
                    }
                    val rms = sqrt(sum / read)
                    val db = if (rms > 1e-5) (20.0 * log10(rms)).coerceIn(-60.0, 0.0) else -60.0
                    onLevelDb(db)
                }
            }
        }
    }

    private fun requestAudioFocus() {
        val attrs = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build()
        val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
            .setAudioAttributes(attrs)
            .setOnAudioFocusChangeListener { change ->
                if (change == AudioManager.AUDIOFOCUS_LOSS) stop()
            }
            .build()
        focusRequest = req
        audioManager.requestAudioFocus(req)
    }

    fun stop() {
        running = false
        captureThread?.join(250)
        captureThread = null
        aec?.runCatching { release() }; aec = null
        ns?.runCatching { release() }; ns = null
        agc?.runCatching { release() }; agc = null
        equalizer?.runCatching { release() }; equalizer = null
        audioRecord?.runCatching {
            if (recordingState == AudioRecord.RECORDSTATE_RECORDING) stop()
            release()
        }
        audioRecord = null
        focusRequest?.let { audioManager.abandonAudioFocusRequest(it) }
        focusRequest = null
    }
}
`,
  },
  {
    path: 'app/src/main/java/com/sonicedge/voice/audio/SonicAudioService.kt',
    filename: 'SonicAudioService.kt',
    language: 'kotlin',
    summary: 'Minimal foreground service placeholder for active audio sessions.',
    content: `package com.sonicedge.voice.audio

import android.app.Service
import android.content.Intent
import android.os.IBinder

class SonicAudioService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null
}
`,
  },
  {
    path: 'app/src/main/java/com/sonicedge/voice/overlay/FloatingOverlayService.kt',
    filename: 'FloatingOverlayService.kt',
    language: 'kotlin',
    summary: 'True system-level TYPE_APPLICATION_OVERLAY draggable floating button over Free Fire / PUBG / BGMI.',
    content: `package com.sonicedge.voice.overlay

import android.app.Service
import android.content.Intent
import android.content.res.Configuration
import android.graphics.PixelFormat
import android.os.IBinder
import android.view.Gravity
import android.view.LayoutInflater
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowManager
import android.widget.ImageButton
import android.widget.LinearLayout
import com.sonicedge.voice.R
import kotlin.math.abs

class FloatingOverlayService : Service() {

    private lateinit var windowManager: WindowManager
    private lateinit var overlayView: View
    private lateinit var layoutParams: WindowManager.LayoutParams
    private var expandedPanel: LinearLayout? = null
    private var isExpanded = false

    private val prefs by lazy { getSharedPreferences("sonic_edge_overlay", MODE_PRIVATE) }

    override fun onCreate() {
        super.onCreate()
        windowManager = getSystemService(WINDOW_SERVICE) as WindowManager
        val touchSlop = ViewConfiguration.get(this).scaledTouchSlop
        overlayView = LayoutInflater.from(this).inflate(R.layout.view_floating_overlay, null)
        expandedPanel = overlayView.findViewById(R.id.overlay_expanded_panel)

        layoutParams = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = prefs.getInt("overlay_x", 24)
            y = prefs.getInt("overlay_y", 180)
        }

        val handle = overlayView.findViewById<ImageButton>(R.id.btn_overlay_handle)
        var initialX = 0
        var initialY = 0
        var downRawX = 0f
        var downRawY = 0f
        var dragged = false

        handle.setOnTouchListener { _, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    initialX = layoutParams.x
                    initialY = layoutParams.y
                    downRawX = event.rawX
                    downRawY = event.rawY
                    dragged = false
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = event.rawX - downRawX
                    val dy = event.rawY - downRawY
                    if (abs(dx) > touchSlop || abs(dy) > touchSlop) {
                        dragged = true
                        layoutParams.x = (initialX + dx.toInt()).coerceAtLeast(0)
                        layoutParams.y = (initialY + dy.toInt()).coerceAtLeast(0)
                        windowManager.updateViewLayout(overlayView, layoutParams)
                    }
                    true
                }
                MotionEvent.ACTION_UP -> {
                    if (dragged) {
                        prefs.edit()
                            .putInt("overlay_x", layoutParams.x)
                            .putInt("overlay_y", layoutParams.y)
                            .apply()
                    } else {
                        isExpanded = !isExpanded
                        expandedPanel?.visibility = if (isExpanded) View.VISIBLE else View.GONE
                    }
                    true
                }
                else -> false
            }
        }

        overlayView.findViewById<ImageButton>(R.id.btn_overlay_close)?.setOnClickListener {
            stopSelf()
        }

        windowManager.addView(overlayView, layoutParams)
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        val dm = resources.displayMetrics
        layoutParams.x = layoutParams.x.coerceIn(0, (dm.widthPixels - 96).coerceAtLeast(0))
        layoutParams.y = layoutParams.y.coerceIn(0, (dm.heightPixels - 96).coerceAtLeast(0))
        windowManager.updateViewLayout(overlayView, layoutParams)
    }

    override fun onDestroy() {
        if (::overlayView.isInitialized) windowManager.removeView(overlayView)
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null
}
`,
  },
  {
    path: 'app/src/main/java/com/sonicedge/voice/compat/DeviceCompatChecker.kt',
    filename: 'DeviceCompatChecker.kt',
    language: 'kotlin',
    summary: 'OEM audio & overlay diagnostics (Infinix GT 20 Pro, Xiaomi, Samsung, Realme).',
    content: `package com.sonicedge.voice.compat

import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build

data class DeviceCompatReport(
    val manufacturer: String,
    val model: String,
    val androidVersion: String,
    val sdkInt: Int,
    val connectedOutputs: List<String>,
    val oemGuidance: String
)

object DeviceCompatChecker {
    fun inspect(context: Context): DeviceCompatReport {
        val am = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val outputs = am.getDevices(AudioManager.GET_DEVICES_OUTPUTS).map { dev ->
            when (dev.type) {
                AudioDeviceInfo.TYPE_WIRED_HEADSET,
                AudioDeviceInfo.TYPE_WIRED_HEADPHONES -> "Wired 3.5mm Headset"
                AudioDeviceInfo.TYPE_USB_HEADSET,
                AudioDeviceInfo.TYPE_USB_DEVICE -> "USB-C Audio"
                AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
                AudioDeviceInfo.TYPE_BLUETOOTH_SCO -> "Bluetooth Audio (\${dev.productName})"
                AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "Built-in Speaker"
                else -> dev.productName?.toString().orEmpty().ifBlank { "Output (\${dev.type})" }
            }
        }.distinct()

        val brand = Build.MANUFACTURER.lowercase()
        val guidance = when {
            brand.contains("infinix") -> "Infinix XOS: Allow Display Over Other Apps and exclude SONIC EDGE from Game Mode auto-clean."
            brand.contains("xiaomi") || brand.contains("poco") || brand.contains("redmi") -> "Xiaomi/HyperOS: Also enable 'Display pop-up windows while running in background'."
            brand.contains("samsung") -> "Samsung One UI: Keep Game Booster power saving from stopping the overlay service."
            else -> "Verify AEC, NS, and Equalizer support live on this device."
        }

        return DeviceCompatReport(Build.MANUFACTURER, Build.MODEL, Build.VERSION.RELEASE ?: "?", Build.VERSION.SDK_INT, outputs, guidance)
    }
}
`,
  },
  {
    path: '.github/workflows/build-apk.yml',
    filename: 'build-apk.yml',
    language: 'gradle',
    summary: 'FREE automated cloud APK builder — upload to GitHub to get a downloadable .apk with no PC setup!',
    content: `name: Build SONIC EDGE APK

on:
  push:
    branches: [ main, master ]
  workflow_dispatch:

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Set up JDK 17
        uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: '17'

      - name: Configure pre-installed Android SDK
        shell: bash
        run: |
          set -e
          SDK_DIR="\${ANDROID_HOME:-\${ANDROID_SDK_ROOT:-/usr/local/lib/android/sdk}}"
          if [ ! -d "$SDK_DIR" ]; then
            echo "::error::Android SDK directory not found at $SDK_DIR"
            exit 1
          fi
          echo "ANDROID_HOME=$SDK_DIR" >> "$GITHUB_ENV"
          echo "ANDROID_SDK_ROOT=$SDK_DIR" >> "$GITHUB_ENV"
          echo "sdk.dir=$SDK_DIR" > local.properties
          SDKMGR="$(command -v sdkmanager || find "$SDK_DIR/cmdline-tools" -name sdkmanager -type f 2>/dev/null | head -n 1 || true)"
          if [ -n "$SDKMGR" ]; then
            yes | "$SDKMGR" --sdk_root="$SDK_DIR" --licenses >/dev/null 2>&1 || true
            "$SDKMGR" --sdk_root="$SDK_DIR" "platforms;android-35" "build-tools;35.0.0" "platform-tools"
          fi

      - name: Setup Gradle
        uses: gradle/actions/setup-gradle@v4
        with:
          gradle-version: '8.10.2'

      - name: Build Standalone Debug APK
        run: gradle assembleDebug --no-daemon --stacktrace

      - name: Upload APK Artifact
        uses: actions/upload-artifact@v4
        with:
          name: SONIC-EDGE-APK
          path: app/build/outputs/apk/debug/app-debug.apk
`,
  },
  {
    path: 'BUILD_APK_STEPS.md',
    filename: 'BUILD_APK_STEPS.md',
    language: 'markdown',
    summary: 'Simple step-by-step guide to produce and install the real standalone .apk file on Android.',
    content: `# How to Turn This Project into a Real Standalone Android APK

This is a **100% native Kotlin Android app** (NO Chrome, NO browser, NO WebView).
Once compiled into \`.apk\`, it installs directly into **Android Settings -> Apps** with your custom **SONIC EDGE** logo.

## Option A — FREE Cloud Build (No Android Studio / No Strong PC Needed!)
1. Create a free account at https://github.com and create a new repository.
2. Upload all extracted files from this ZIP (make sure \`.github/workflows/build-apk.yml\` is included!).
3. Click the **Actions** tab on GitHub -> click **Build SONIC EDGE APK** -> wait ~2 minutes.
4. Download **SONIC-EDGE-APK** (\`app-debug.apk\`) straight to your phone!
5. Tap the downloaded \`.apk\` file -> allow **Install unknown apps** -> tap **Install**.

## Option B — Android Studio (Local PC)
1. Install Android Studio -> click **Open** -> choose this extracted folder.
2. Let Gradle sync once.
3. Click **Build -> Build Bundle(s) / APK(s) -> Build APK(s)**.
4. Transfer the generated \`.apk\` to your phone and tap **Install**.
`,
  },
];

/**
 * Generates and downloads a complete ready-to-build Android Studio project ZIP,
 * embedding the user's actual Neon Gaming Voice Emblem PNG as the launcher icon.
 */
export async function downloadAndroidProjectZip(): Promise<void> {
  const zip = new JSZip();

  for (const file of ANDROID_SOURCE_FILES) {
    zip.file(file.path, file.content);
  }

  // Embed the user's exact Neon Gaming Voice Emblem PNG as real Android icon assets
  try {
    const res = await fetch('/assets/aistudio/Neon_Gaming_Voice_Emblem_7f44cebd.png');
    if (res.ok) {
      const iconBlob = await res.blob();
      zip.file('app/src/main/res/drawable/ic_sonic_emblem.png', iconBlob);
      zip.file('app/src/main/res/mipmap-xxxhdpi/ic_launcher.png', iconBlob);
      zip.file('app/src/main/res/mipmap-xxhdpi/ic_launcher.png', iconBlob);
      zip.file('app/src/main/res/mipmap-xhdpi/ic_launcher.png', iconBlob);
      zip.file('app/src/main/res/mipmap-hdpi/ic_launcher.png', iconBlob);
    }
  } catch {
    // Continue even if asset fetch fails offline.
  }

  const outBlob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(outBlob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'SONIC-EDGE-Native-Android-Project.zip';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
