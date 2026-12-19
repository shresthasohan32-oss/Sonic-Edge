package com.sonicedge.voice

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
        tvDevice.text = "${report.manufacturer} ${report.model} · Android ${report.androidVersion}"
        tvCompat.text = buildString {
            appendLine("Echo Canceler (AEC): ${if (caps.echoCancelerAvailable) "Supported" else "Unavailable"}")
            appendLine("Noise Suppressor (NS): ${if (caps.noiseSuppressorAvailable) "Supported" else "Unavailable"}")
            appendLine("Auto Gain Control (AGC): ${if (caps.autoGainControlAvailable) "Supported" else "Unavailable"}")
            appendLine("Equalizer: ${if (caps.equalizerAvailable) "Supported" else "Unavailable"}")
            appendLine("Outputs: ${report.connectedOutputs.joinToString(", ").ifBlank { "Default" }}")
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
                            tvLevel.text = "Input Level: ${"%.1f".format(db)} dBFS"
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
                        Uri.parse("package:$packageName")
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
