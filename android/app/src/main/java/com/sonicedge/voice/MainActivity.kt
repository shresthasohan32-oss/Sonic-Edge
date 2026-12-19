package com.sonicedge.voice

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.View
import android.view.animation.AlphaAnimation
import android.view.animation.Animation
import android.widget.ImageView
import android.widget.ProgressBar
import android.widget.SeekBar
import android.widget.Switch
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import com.sonicedge.voice.audio.SonicAudioEngine
import com.sonicedge.voice.audio.SonicAudioService
import com.sonicedge.voice.audio.SonicConfig
import com.sonicedge.voice.audio.SonicState
import com.sonicedge.voice.compat.DeviceCompatChecker
import com.sonicedge.voice.overlay.FloatingOverlayService

class MainActivity : AppCompatActivity() {

    private val mainHandler = Handler(Looper.getMainLooper())
    private lateinit var probeEngine: SonicAudioEngine
    private var suppressControls = false

    private lateinit var ivHeroBg: ImageView
    private lateinit var tvHeaderStatus: TextView
    private lateinit var btnFxToggle: TextView
    private lateinit var tvStatus: TextView
    private lateinit var tvLevel: TextView
    private lateinit var tvSpeakingBadge: TextView
    private lateinit var pbLevel: ProgressBar
    private lateinit var btnToggleMic: TextView
    private lateinit var btnQuickMute: TextView
    private lateinit var btnQuickOverlay: TextView
    private lateinit var tvPresetDesc: TextView
    private lateinit var swNs: Switch
    private lateinit var swAec: Switch
    private lateinit var swAgc: Switch
    private lateinit var sbBass: SeekBar
    private lateinit var sbMid: SeekBar
    private lateinit var sbTreble: SeekBar
    private lateinit var sbGate: SeekBar
    private lateinit var tvBassVal: TextView
    private lateinit var tvMidVal: TextView
    private lateinit var tvTrebleVal: TextView
    private lateinit var tvGateVal: TextView
    private lateinit var tvOverlayPerm: TextView
    private lateinit var btnToggleOverlay: TextView
    private lateinit var sbOverlaySize: SeekBar
    private lateinit var sbOverlayAlpha: SeekBar
    private lateinit var tvOverlaySizeVal: TextView
    private lateinit var tvOverlayAlphaVal: TextView

    private val presetViews by lazy {
        mapOf(
            "tournament" to findViewById<TextView>(R.id.preset_tournament),
            "headphone" to findViewById<TextView>(R.id.preset_headphone),
            "lowcpu" to findViewById<TextView>(R.id.preset_lowcpu),
            "voice" to findViewById<TextView>(R.id.preset_voice),
            "balanced" to findViewById<TextView>(R.id.preset_balanced)
        )
    }

    private val stateListener: (SonicConfig) -> Unit = { cfg ->
        mainHandler.post { renderState(cfg) }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        SonicState.loadPrefs(this)
        setContentView(R.layout.activity_main)

        probeEngine = SonicAudioEngine(this)
        bindViews()
        setupTabs()
        setupControls()
        populateDeviceReport()

        SonicState.addListener(stateListener)
    }

    override fun onResume() {
        super.onResume()
        updateOverlayPermissionText()
    }

    private fun bindViews() {
        ivHeroBg = findViewById(R.id.iv_hero_bg)
        tvHeaderStatus = findViewById(R.id.tv_header_status)
        btnFxToggle = findViewById(R.id.btn_fx_toggle)
        tvStatus = findViewById(R.id.tv_status)
        tvLevel = findViewById(R.id.tv_level)
        tvSpeakingBadge = findViewById(R.id.tv_speaking_badge)
        pbLevel = findViewById(R.id.pb_level)
        btnToggleMic = findViewById(R.id.btn_toggle_mic)
        btnQuickMute = findViewById(R.id.btn_quick_mute)
        btnQuickOverlay = findViewById(R.id.btn_quick_overlay)
        tvPresetDesc = findViewById(R.id.tv_preset_desc)
        swNs = findViewById(R.id.sw_ns)
        swAec = findViewById(R.id.sw_aec)
        swAgc = findViewById(R.id.sw_agc)
        sbBass = findViewById(R.id.sb_bass)
        sbMid = findViewById(R.id.sb_mid)
        sbTreble = findViewById(R.id.sb_treble)
        sbGate = findViewById(R.id.sb_gate)
        tvBassVal = findViewById(R.id.tv_bass_val)
        tvMidVal = findViewById(R.id.tv_mid_val)
        tvTrebleVal = findViewById(R.id.tv_treble_val)
        tvGateVal = findViewById(R.id.tv_gate_val)
        tvOverlayPerm = findViewById(R.id.tv_overlay_perm)
        btnToggleOverlay = findViewById(R.id.btn_toggle_overlay)
        sbOverlaySize = findViewById(R.id.sb_overlay_size)
        sbOverlayAlpha = findViewById(R.id.sb_overlay_alpha)
        tvOverlaySizeVal = findViewById(R.id.tv_overlay_size_val)
        tvOverlayAlphaVal = findViewById(R.id.tv_overlay_alpha_val)
    }

    private fun setupTabs() {
        val tabs = listOf(
            findViewById<TextView>(R.id.nav_voice) to findViewById<View>(R.id.tab_voice),
            findViewById<TextView>(R.id.nav_audio) to findViewById<View>(R.id.tab_audio),
            findViewById<TextView>(R.id.nav_overlay) to findViewById<View>(R.id.tab_overlay),
            findViewById<TextView>(R.id.nav_device) to findViewById<View>(R.id.tab_device)
        )
        tabs.forEach { (navBtn, panel) ->
            navBtn.setOnClickListener {
                tabs.forEach { (b, p) ->
                    val active = p === panel
                    p.visibility = if (active) View.VISIBLE else View.GONE
                    b.setTextColor(
                        ContextCompat.getColor(
                            this,
                            if (active) R.color.se_cyan else R.color.se_muted
                        )
                    )
                }
            }
        }
    }

    private fun setupControls() {
        btnFxToggle.setOnClickListener {
            SonicState.update(this, persist = true) { it.copy(fxEnabled = !it.fxEnabled) }
        }

        btnToggleMic.setOnClickListener {
            if (!SonicState.current.running) {
                val needed = mutableListOf<String>()
                if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                    != PackageManager.PERMISSION_GRANTED
                ) {
                    needed.add(Manifest.permission.RECORD_AUDIO)
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                    ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED
                ) {
                    needed.add(Manifest.permission.POST_NOTIFICATIONS)
                }
                if (needed.isNotEmpty()) {
                    ActivityCompat.requestPermissions(this, needed.toTypedArray(), 101)
                    return@setOnClickListener
                }
                val startIntent = Intent(this, SonicAudioService::class.java).apply {
                    action = SonicAudioService.ACTION_START
                }
                ContextCompat.startForegroundService(this, startIntent)
            } else {
                val stopIntent = Intent(this, SonicAudioService::class.java).apply {
                    action = SonicAudioService.ACTION_STOP
                }
                startService(stopIntent)
            }
        }

        btnQuickMute.setOnClickListener {
            SonicState.update { it.copy(muted = !it.muted) }
        }

        val overlayClick = View.OnClickListener {
            if (!Settings.canDrawOverlays(this)) {
                startActivity(
                    Intent(
                        Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                        Uri.parse("package:$packageName")
                    )
                )
                return@OnClickListener
            }
            val intent = Intent(this, FloatingOverlayService::class.java)
            if (!SonicState.current.overlayActive) {
                startService(intent)
            } else {
                stopService(intent)
            }
        }
        btnToggleOverlay.setOnClickListener(overlayClick)
        btnQuickOverlay.setOnClickListener(overlayClick)

        findViewById<TextView>(R.id.btn_reset_overlay_pos).setOnClickListener {
            if (SonicState.current.overlayActive) {
                startService(
                    Intent(this, FloatingOverlayService::class.java).apply {
                        action = FloatingOverlayService.ACTION_RESET_POS
                    }
                )
            } else {
                getSharedPreferences("sonic_edge_overlay", MODE_PRIVATE).edit()
                    .putInt("overlay_x", 24)
                    .putInt("overlay_y", 220)
                    .apply()
            }
        }

        presetViews.forEach { (id, view) ->
            view.setOnClickListener { applyPreset(id) }
        }

        swNs.setOnCheckedChangeListener { _, checked ->
            if (!suppressControls) {
                SonicState.update(this, persist = true) { it.copy(nsEnabled = checked) }
            }
        }
        swAec.setOnCheckedChangeListener { _, checked ->
            if (!suppressControls) {
                SonicState.update(this, persist = true) { it.copy(aecEnabled = checked) }
            }
        }
        swAgc.setOnCheckedChangeListener { _, checked ->
            if (!suppressControls) {
                SonicState.update(this, persist = true) { it.copy(agcEnabled = checked) }
            }
        }

        val eqListener = object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(sb: SeekBar?, progress: Int, fromUser: Boolean) {
                if (!fromUser || suppressControls) return
                val db = progress - 12
                SonicState.update(this@MainActivity, persist = true) { cfg ->
                    when (sb?.id) {
                        R.id.sb_bass -> cfg.copy(bassDb = db, presetId = "custom")
                        R.id.sb_mid -> cfg.copy(midDb = db, presetId = "custom")
                        R.id.sb_treble -> cfg.copy(trebleDb = db, presetId = "custom")
                        else -> cfg
                    }
                }
            }
            override fun onStartTrackingTouch(sb: SeekBar?) {}
            override fun onStopTrackingTouch(sb: SeekBar?) {}
        }
        sbBass.setOnSeekBarChangeListener(eqListener)
        sbMid.setOnSeekBarChangeListener(eqListener)
        sbTreble.setOnSeekBarChangeListener(eqListener)

        sbGate.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(sb: SeekBar?, progress: Int, fromUser: Boolean) {
                if (!fromUser || suppressControls) return
                val threshold = -60 + progress
                SonicState.update(this@MainActivity, persist = true) { it.copy(gateThresholdDb = threshold) }
            }
            override fun onStartTrackingTouch(sb: SeekBar?) {}
            override fun onStopTrackingTouch(sb: SeekBar?) {}
        })

        findViewById<TextView>(R.id.btn_reset_eq).setOnClickListener {
            SonicState.update(this, persist = true) {
                it.copy(bassDb = 0, midDb = 0, trebleDb = 0, presetId = "balanced")
            }
        }

        findViewById<TextView>(R.id.btn_test_tone).setOnClickListener {
            probeEngine.playTestChime()
        }

        sbOverlaySize.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(sb: SeekBar?, progress: Int, fromUser: Boolean) {
                if (!fromUser || suppressControls) return
                SonicState.update(this@MainActivity, persist = true) { it.copy(overlaySizeDp = 34 + progress) }
            }
            override fun onStartTrackingTouch(sb: SeekBar?) {}
            override fun onStopTrackingTouch(sb: SeekBar?) {}
        })

        sbOverlayAlpha.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(sb: SeekBar?, progress: Int, fromUser: Boolean) {
                if (!fromUser || suppressControls) return
                SonicState.update(this@MainActivity, persist = true) { it.copy(overlayAlphaPct = 40 + progress) }
            }
            override fun onStartTrackingTouch(sb: SeekBar?) {}
            override fun onStopTrackingTouch(sb: SeekBar?) {}
        })
    }

    private fun applyPreset(id: String) {
        SonicState.update(this, persist = true) { cfg ->
            when (id) {
                "tournament" -> cfg.copy(presetId = id, nsEnabled = true, aecEnabled = true, agcEnabled = true, bassDb = -2, midDb = 3, trebleDb = 4, gateThresholdDb = -40)
                "headphone" -> cfg.copy(presetId = id, nsEnabled = true, aecEnabled = false, agcEnabled = true, bassDb = 2, midDb = 2, trebleDb = 3, gateThresholdDb = -45)
                "lowcpu" -> cfg.copy(presetId = id, nsEnabled = true, aecEnabled = false, agcEnabled = false, bassDb = 0, midDb = 0, trebleDb = 0, gateThresholdDb = -38)
                "voice" -> cfg.copy(presetId = id, nsEnabled = true, aecEnabled = true, agcEnabled = true, bassDb = -4, midDb = 5, trebleDb = 2, gateThresholdDb = -36)
                else -> cfg.copy(presetId = "balanced", nsEnabled = true, aecEnabled = true, agcEnabled = true, bassDb = 0, midDb = 0, trebleDb = 0, gateThresholdDb = -44)
            }
        }
    }

    private fun renderState(cfg: SonicConfig) {
        suppressControls = true
        try {
            // Hero FX breathing animation
            btnFxToggle.text = if (cfg.fxEnabled) "FX ON" else "FX OFF"
            btnFxToggle.setTextColor(
                ContextCompat.getColor(this, if (cfg.fxEnabled) R.color.se_cyan else R.color.se_muted)
            )
            if (cfg.fxEnabled && ivHeroBg.animation == null) {
                val pulse = AlphaAnimation(0.32f, 0.52f).apply {
                    duration = 3800L
                    repeatMode = Animation.REVERSE
                    repeatCount = Animation.INFINITE
                }
                ivHeroBg.startAnimation(pulse)
            } else if (!cfg.fxEnabled && ivHeroBg.animation != null) {
                ivHeroBg.clearAnimation()
                ivHeroBg.alpha = 0.25f
            }

            // Header & Mic status
            tvHeaderStatus.text = when {
                cfg.lastError != null -> "Error · Tap Start"
                cfg.running && cfg.muted -> "Mic Active · MUTED"
                cfg.running -> "Mic Live · AEC/NS/EQ On"
                else -> "Standby · Native DSP Ready"
            }

            tvStatus.text = when {
                cfg.lastError != null -> cfg.lastError
                cfg.running && cfg.muted -> "Microphone Muted"
                cfg.running -> "Voice Engine Active"
                else -> "Mic Standby · Ready"
            }
            tvStatus.setTextColor(
                ContextCompat.getColor(
                    this,
                    when {
                        cfg.lastError != null || cfg.muted -> R.color.se_red
                        cfg.running -> R.color.se_green
                        else -> R.color.se_cyan
                    }
                )
            )

            val gateText = when {
                !cfg.running -> "Standby"
                cfg.muted -> "Muted"
                cfg.speaking -> "Gate Open"
                else -> "Gate Closed"
            }
            tvLevel.text = "Input: ${"%.1f".format(cfg.levelDb)} dBFS · $gateText"
            pbLevel.progress = (cfg.levelDb + 60.0).toInt().coerceIn(0, 60)

            tvSpeakingBadge.text = when {
                cfg.muted -> "MUTED"
                cfg.speaking -> "LIVE"
                else -> "IDLE"
            }
            tvSpeakingBadge.setBackgroundResource(
                when {
                    cfg.muted -> R.drawable.bg_btn_danger
                    cfg.speaking -> R.drawable.bg_btn_cyan
                    else -> R.drawable.bg_btn_dark
                }
            )
            tvSpeakingBadge.setTextColor(
                ContextCompat.getColor(
                    this,
                    when {
                        cfg.muted -> R.color.se_red
                        cfg.speaking -> R.color.se_cyan_dark
                        else -> R.color.se_muted
                    }
                )
            )

            btnToggleMic.text = if (cfg.running) "STOP MIC ENGINE" else "START MIC ENGINE"
            btnToggleMic.setBackgroundResource(
                if (cfg.running) R.drawable.bg_btn_danger else R.drawable.bg_btn_cyan
            )
            btnToggleMic.setTextColor(
                ContextCompat.getColor(
                    this,
                    if (cfg.running) R.color.se_red else R.color.se_cyan_dark
                )
            )

            btnQuickMute.text = if (cfg.muted) "UNMUTE" else "MUTE"
            btnQuickMute.setBackgroundResource(
                if (cfg.muted) R.drawable.bg_btn_danger else R.drawable.bg_btn_dark
            )
            btnQuickMute.setTextColor(
                ContextCompat.getColor(
                    this,
                    if (cfg.muted) R.color.se_red else R.color.se_text
                )
            )

            // Presets
            presetViews.forEach { (id, view) ->
                val active = id == cfg.presetId
                view.setBackgroundResource(if (active) R.drawable.bg_btn_cyan else R.drawable.bg_btn_dark)
                view.setTextColor(
                    ContextCompat.getColor(
                        this,
                        if (active) R.color.se_cyan_dark else R.color.se_text
                    )
                )
            }
            tvPresetDesc.text = when (cfg.presetId) {
                "tournament" -> "Max noise cancel, echo reduction & footstep treble clarity."
                "headphone" -> "Warm punchy headset curve with echo cancel relaxed."
                "lowcpu" -> "Minimal DSP load for peak FPS & cool battery."
                "voice" -> "Boosts teammate speech frequencies, cuts rumble."
                "balanced" -> "Flat neutral EQ with standard mic cleanup."
                else -> "Custom tuned EQ & filter settings saved."
            }

            // Switches & Sliders
            swNs.isChecked = cfg.nsEnabled
            swAec.isChecked = cfg.aecEnabled
            swAgc.isChecked = cfg.agcEnabled

            sbBass.progress = (cfg.bassDb + 12).coerceIn(0, 24)
            sbMid.progress = (cfg.midDb + 12).coerceIn(0, 24)
            sbTreble.progress = (cfg.trebleDb + 12).coerceIn(0, 24)
            sbGate.progress = (cfg.gateThresholdDb + 60).coerceIn(0, 40)

            tvBassVal.text = formatDb(cfg.bassDb)
            tvMidVal.text = formatDb(cfg.midDb)
            tvTrebleVal.text = formatDb(cfg.trebleDb)
            tvGateVal.text = "${cfg.gateThresholdDb} dB"

            // Overlay Controls
            btnToggleOverlay.text = if (cfg.overlayActive) "HIDE FLOATING OVERLAY" else "LAUNCH FLOATING OVERLAY"
            btnToggleOverlay.setBackgroundResource(
                if (cfg.overlayActive) R.drawable.bg_btn_danger else R.drawable.bg_btn_cyan
            )
            btnToggleOverlay.setTextColor(
                ContextCompat.getColor(
                    this,
                    if (cfg.overlayActive) R.color.se_red else R.color.se_cyan_dark
                )
            )
            btnQuickOverlay.text = if (cfg.overlayActive) "HIDE FLOATING OVERLAY" else "LAUNCH FLOATING OVERLAY OVER GAMES"

            sbOverlaySize.progress = (cfg.overlaySizeDp - 34).coerceIn(0, 28)
            sbOverlayAlpha.progress = (cfg.overlayAlphaPct - 40).coerceIn(0, 60)
            tvOverlaySizeVal.text = "${cfg.overlaySizeDp} dp"
            tvOverlayAlphaVal.text = "${cfg.overlayAlphaPct}%"
        } finally {
            suppressControls = false
        }
    }

    private fun updateOverlayPermissionText() {
        val allowed = Settings.canDrawOverlays(this)
        tvOverlayPerm.text = if (allowed) {
            "Permission granted · Ready to float over games"
        } else {
            "Tap Launch below to allow 'Display over other apps'"
        }
        tvOverlayPerm.setTextColor(
            ContextCompat.getColor(this, if (allowed) R.color.se_green else R.color.se_amber)
        )
    }

    private fun populateDeviceReport() {
        val report = DeviceCompatChecker.inspect(this)
        val caps = probeEngine.checkCapabilities()
        findViewById<TextView>(R.id.tv_device_info).text =
            "${report.manufacturer} ${report.model} · Android ${report.androidVersion}"
        findViewById<TextView>(R.id.tv_compat).text = buildString {
            appendLine("Echo Canceler (AEC): ${if (caps.echoCancelerAvailable) "Supported ✓" else "Unavailable"}")
            appendLine("Noise Suppressor (NS): ${if (caps.noiseSuppressorAvailable) "Supported ✓" else "Unavailable"}")
            appendLine("Auto Gain Control (AGC): ${if (caps.autoGainControlAvailable) "Supported ✓" else "Unavailable"}")
            appendLine("Hardware Equalizer: ${if (caps.equalizerAvailable) "Supported ✓" else "Unavailable"}")
            appendLine("Audio Outputs: ${report.connectedOutputs.joinToString(", ").ifBlank { "Default" }}")
            appendLine()
            append(report.oemGuidance)
        }
        findViewById<TextView>(R.id.tv_eq_status).text = if (caps.equalizerAvailable) {
            "Hardware Equalizer supported on this phone ✓"
        } else {
            "System EQ unavailable on this device HAL"
        }
    }

    private fun formatDb(db: Int): String = if (db > 0) "+$db dB" else "$db dB"

    override fun onDestroy() {
        SonicState.removeListener(stateListener)
        probeEngine.stop()
        super.onDestroy()
    }
}
