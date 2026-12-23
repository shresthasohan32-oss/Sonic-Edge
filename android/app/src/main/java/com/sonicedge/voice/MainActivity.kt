package com.sonicedge.voice

import android.Manifest
import android.animation.AnimatorSet
import android.animation.ObjectAnimator
import android.animation.ValueAnimator
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.animation.AccelerateDecelerateInterpolator
import android.view.animation.LinearInterpolator
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.SeekBar
import android.widget.Switch
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.sonicedge.voice.audio.SonicAudioEngine
import com.sonicedge.voice.audio.SonicAudioService
import com.sonicedge.voice.audio.SonicConfig
import com.sonicedge.voice.audio.SonicState
import com.sonicedge.voice.audio.SquadMember
import com.sonicedge.voice.compat.DeviceCompatChecker
import com.sonicedge.voice.overlay.FloatingOverlayService
import com.sonicedge.voice.squad.SquadSyncClient

class MainActivity : AppCompatActivity() {

    private val mainHandler = Handler(Looper.getMainLooper())
    private lateinit var probeEngine: SonicAudioEngine
    private var suppressControls = false
    private var selectedRole = "IGL"
    private var lastRosterSignature = ""
    private var lastRecentSignature = ""
    private var lastSentSyncKey = ""
    private var lastPersistedRoomSig = ""
    private var lastAppliedScene = -99
    private var pendingRoomAction: (() -> Unit)? = null

    // 3-scene GIF-style cycling animated anime hero backdrop
    private lateinit var bgViews: List<ImageView>
    private lateinit var vEnergySweep: View
    private var activeBgIndex = 0
    private var heroAnimSet: AnimatorSet? = null
    private var sweepAnimator: ObjectAnimator? = null
    private var fxRunning = false
    private val bgCycleRunnable = object : Runnable {
        override fun run() {
            if (!fxRunning || SonicState.current.sceneIndex >= 0) return
            cycleBackgroundScene()
            mainHandler.postDelayed(this, 5200L)
        }
    }

    // Header
    private lateinit var tvHeaderStatus: TextView
    private lateinit var tvFxLabel: TextView
    private lateinit var vFxDot: View

    // Home dashboard
    private lateinit var tvHomeMicStatus: TextView
    private lateinit var tvHomeDb: TextView
    private lateinit var pbHomeLevel: ProgressBar
    private lateinit var btnHomeMic: TextView
    private lateinit var btnHomeLaunchOverlay: TextView
    private lateinit var sbHomeSize: SeekBar
    private lateinit var sbHomeAlpha: SeekBar
    private lateinit var tvHomeSize: TextView
    private lateinit var tvHomeAlpha: TextView
    private lateinit var modeMusic: TextView
    private lateinit var modeGame: TextView
    private lateinit var modeVoice: TextView
    private lateinit var tvHomeRoomStatus: TextView
    private lateinit var btnHomeLeaveRoom: TextView
    private lateinit var etHomeHostCode: EditText
    private lateinit var tvHomeCode: TextView
    private lateinit var tvHomeCallsign: TextView
    private lateinit var tvHomeRoomNotice: TextView
    private lateinit var etHomeJoinCode: EditText
    private lateinit var homeRecentChips: LinearLayout
    private lateinit var tvHomeRecentCodes: TextView

    // Voice & Squad tab
    private lateinit var tvStatus: TextView
    private lateinit var tvLevel: TextView
    private lateinit var tvSpeakingBadge: TextView
    private lateinit var pbLevel: ProgressBar
    private lateinit var btnToggleMic: TextView
    private lateinit var btnQuickMute: TextView
    private lateinit var btnQuickDeafen: TextView
    private lateinit var btnPttMode: TextView
    private lateinit var btnPttHold: TextView
    private lateinit var swNs: Switch
    private lateinit var swAec: Switch
    private lateinit var swAgc: Switch
    private lateinit var sbClarity: SeekBar
    private lateinit var tvClarityVal: TextView
    private lateinit var sbBoost: SeekBar
    private lateinit var tvBoostVal: TextView
    private lateinit var swLimiter: Switch
    private lateinit var swMonitor: Switch
    private lateinit var sbHp: SeekBar
    private lateinit var tvHpVal: TextView
    private lateinit var etCallsign: EditText
    private lateinit var tvVoiceRoomStatus: TextView
    private lateinit var etVoiceHostCode: EditText
    private lateinit var etVoiceJoinCode: EditText
    private lateinit var btnVoiceLeave: TextView
    private lateinit var etMemberName: EditText
    private lateinit var tvRosterCount: TextView
    private lateinit var rosterContainer: LinearLayout

    // Audio EQ tab
    private lateinit var sbBass: SeekBar
    private lateinit var sbMid: SeekBar
    private lateinit var sbTreble: SeekBar
    private lateinit var sbOutGain: SeekBar
    private lateinit var sbGate: SeekBar
    private lateinit var sbFootstep: SeekBar
    private lateinit var sbBalance: SeekBar
    private lateinit var sbWidth: SeekBar
    private lateinit var tvBassVal: TextView
    private lateinit var tvMidVal: TextView
    private lateinit var tvTrebleVal: TextView
    private lateinit var tvOutGainVal: TextView
    private lateinit var tvGateVal: TextView
    private lateinit var tvFootstepVal: TextView
    private lateinit var tvBalanceVal: TextView
    private lateinit var tvWidthVal: TextView

    // Overlay tab
    private lateinit var tvOverlayPerm: TextView
    private lateinit var btnToggleOverlay: TextView
    private lateinit var sbOvSize: SeekBar
    private lateinit var tvOvSize: TextView
    private lateinit var sbOvAlpha: SeekBar
    private lateinit var tvOvAlpha: TextView
    private lateinit var swOvAutohide: Switch
    private lateinit var swOvLock: Switch

    // Device / Settings tab
    private lateinit var etServerUrl: EditText
    private lateinit var tvServerStatus: TextView

    private lateinit var tabEntries: List<Pair<TextView, View>>

    private val sceneViews by lazy {
        mapOf(
            -1 to findViewById<TextView>(R.id.scene_auto),
            0 to findViewById<TextView>(R.id.scene_wolf),
            1 to findViewById<TextView>(R.id.scene_sniper),
            2 to findViewById<TextView>(R.id.scene_hero)
        )
    }

    private val selfRoleViews by lazy {
        mapOf(
            "IGL" to findViewById<TextView>(R.id.self_role_igl),
            "Rusher" to findViewById<TextView>(R.id.self_role_rusher),
            "Sniper" to findViewById<TextView>(R.id.self_role_sniper),
            "Support" to findViewById<TextView>(R.id.self_role_support)
        )
    }

    private val roleViews by lazy {
        mapOf(
            "IGL" to findViewById<TextView>(R.id.role_igl),
            "Rusher" to findViewById<TextView>(R.id.role_rusher),
            "Sniper" to findViewById<TextView>(R.id.role_sniper),
            "Support" to findViewById<TextView>(R.id.role_support)
        )
    }

    private val voiceFxViews by lazy {
        mapOf(
            "normal" to findViewById<TextView>(R.id.vfx_normal),
            "deep" to findViewById<TextView>(R.id.vfx_deep),
            "sharp" to findViewById<TextView>(R.id.vfx_sharp),
            "radio" to findViewById<TextView>(R.id.vfx_radio)
        )
    }

    private val cornerViews by lazy {
        mapOf(
            "top-left" to findViewById<TextView>(R.id.ov_tl),
            "top-right" to findViewById<TextView>(R.id.ov_tr),
            "bottom-left" to findViewById<TextView>(R.id.ov_bl),
            "bottom-right" to findViewById<TextView>(R.id.ov_br)
        )
    }

    private val langViews by lazy {
        mapOf(
            "en" to findViewById<TextView>(R.id.lang_en),
            "hi" to findViewById<TextView>(R.id.lang_hi),
            "ne" to findViewById<TextView>(R.id.lang_ne),
            "es" to findViewById<TextView>(R.id.lang_es)
        )
    }

    private val routeViews by lazy {
        mapOf(
            "speaker" to findViewById<TextView>(R.id.route_speaker),
            "earpiece" to findViewById<TextView>(R.id.route_earpiece),
            "bluetooth" to findViewById<TextView>(R.id.route_bluetooth)
        )
    }

    private val stateListener: (SonicConfig) -> Unit = { cfg ->
        mainHandler.post { renderState(cfg) }
    }

    private fun ensureVoicePermissions(onGranted: (() -> Unit)? = null): Boolean {
        val needed = mutableListOf<String>()
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.RECORD_AUDIO)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED
        ) {
            needed.add(Manifest.permission.BLUETOOTH_CONNECT)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            needed.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        return if (needed.isNotEmpty()) {
            // Only defer room entry when RECORD_AUDIO itself is missing; optional perms shouldn't block joining
            val missingMic = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED
            pendingRoomAction = if (missingMic) onGranted else null
            ActivityCompat.requestPermissions(this, needed.toTypedArray(), 102)
            !missingMic
        } else {
            pendingRoomAction = null
            true
        }
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == 102) {
            val micGranted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.RECORD_AUDIO
            ) == PackageManager.PERMISSION_GRANTED
            val action = pendingRoomAction
            pendingRoomAction = null
            if (micGranted && action != null) {
                action()
            } else if (!micGranted && action != null) {
                Toast.makeText(
                    this,
                    "Microphone permission is required for live voice chat",
                    Toast.LENGTH_LONG
                ).show()
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        SonicState.loadPrefs(this)
        SquadSyncClient.init(this)
        setContentView(R.layout.activity_main)

        applySafeAreaInsets()
        probeEngine = SonicAudioEngine(this)
        bindViews()
        setupTabs()
        setupControls()
        populateDeviceReport()

        etCallsign.setText(SonicState.current.callsign)
        etServerUrl.setText(SonicState.current.serverUrl)
        SonicState.addListener(stateListener)
    }

    override fun onResume() {
        super.onResume()
        updateOverlayPermissionText()
        if (SonicState.current.fxEnabled) startHeroAnimations()
    }

    override fun onPause() {
        stopHeroAnimations()
        super.onPause()
    }

    private fun applySafeAreaInsets() {
        val root = findViewById<View>(R.id.root_frame)
        val header = findViewById<View>(R.id.top_header)
        val bottomNav = findViewById<View>(R.id.bottom_nav)
        val dp = resources.displayMetrics.density
        val side = (16 * dp).toInt()
        val topBase = (12 * dp).toInt()
        val botBase = (10 * dp).toInt()

        ViewCompat.setOnApplyWindowInsetsListener(root) { _, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            header.setPadding(side, topBase + bars.top, side, botBase)
            bottomNav.setPadding(0, 0, 0, bars.bottom)
            insets
        }
    }

    private fun bindViews() {
        bgViews = listOf(
            findViewById(R.id.iv_bg_wolf),
            findViewById(R.id.iv_bg_sniper),
            findViewById(R.id.iv_bg_hero)
        )
        vEnergySweep = findViewById(R.id.v_energy_sweep)
        tvHeaderStatus = findViewById(R.id.tv_header_status)
        tvFxLabel = findViewById(R.id.tv_fx_label)
        vFxDot = findViewById(R.id.v_fx_dot)

        tvHomeMicStatus = findViewById(R.id.tv_home_mic_status)
        tvHomeDb = findViewById(R.id.tv_home_db)
        pbHomeLevel = findViewById(R.id.pb_home_level)
        btnHomeMic = findViewById(R.id.btn_home_mic)
        btnHomeLaunchOverlay = findViewById(R.id.btn_home_launch_overlay)
        sbHomeSize = findViewById(R.id.sb_home_size)
        sbHomeAlpha = findViewById(R.id.sb_home_alpha)
        tvHomeSize = findViewById(R.id.tv_home_size)
        tvHomeAlpha = findViewById(R.id.tv_home_alpha)
        modeMusic = findViewById(R.id.mode_music)
        modeGame = findViewById(R.id.mode_game)
        modeVoice = findViewById(R.id.mode_voice)
        tvHomeRoomStatus = findViewById(R.id.tv_home_room_status)
        btnHomeLeaveRoom = findViewById(R.id.btn_home_leave_room)
        etHomeHostCode = findViewById(R.id.et_home_host_code)
        tvHomeCode = findViewById(R.id.tv_home_code)
        tvHomeCallsign = findViewById(R.id.tv_home_callsign)
        tvHomeRoomNotice = findViewById(R.id.tv_home_room_notice)
        etHomeJoinCode = findViewById(R.id.et_home_join_code)
        homeRecentChips = findViewById(R.id.home_recent_chips)
        tvHomeRecentCodes = findViewById(R.id.tv_home_recent_codes)

        tvStatus = findViewById(R.id.tv_status)
        tvLevel = findViewById(R.id.tv_level)
        tvSpeakingBadge = findViewById(R.id.tv_speaking_badge)
        pbLevel = findViewById(R.id.pb_level)
        btnToggleMic = findViewById(R.id.btn_toggle_mic)
        btnQuickMute = findViewById(R.id.btn_quick_mute)
        btnQuickDeafen = findViewById(R.id.btn_quick_deafen)
        btnPttMode = findViewById(R.id.btn_ptt_mode)
        btnPttHold = findViewById(R.id.btn_ptt_hold)
        swNs = findViewById(R.id.sw_ns)
        swAec = findViewById(R.id.sw_aec)
        swAgc = findViewById(R.id.sw_agc)
        sbClarity = findViewById(R.id.sb_clarity)
        tvClarityVal = findViewById(R.id.tv_clarity_val)
        sbBoost = findViewById(R.id.sb_boost)
        tvBoostVal = findViewById(R.id.tv_boost_val)
        swLimiter = findViewById(R.id.sw_limiter)
        swMonitor = findViewById(R.id.sw_monitor)
        sbHp = findViewById(R.id.sb_hp)
        tvHpVal = findViewById(R.id.tv_hp_val)
        etCallsign = findViewById(R.id.et_callsign)
        tvVoiceRoomStatus = findViewById(R.id.tv_voice_room_status)
        etVoiceHostCode = findViewById(R.id.et_voice_host_code)
        etVoiceJoinCode = findViewById(R.id.et_voice_join_code)
        btnVoiceLeave = findViewById(R.id.btn_voice_leave)
        etMemberName = findViewById(R.id.et_member_name)
        tvRosterCount = findViewById(R.id.tv_roster_count)
        rosterContainer = findViewById(R.id.roster_container)

        sbBass = findViewById(R.id.sb_bass)
        sbMid = findViewById(R.id.sb_mid)
        sbTreble = findViewById(R.id.sb_treble)
        sbOutGain = findViewById(R.id.sb_out_gain)
        sbGate = findViewById(R.id.sb_gate)
        sbFootstep = findViewById(R.id.sb_footstep)
        sbBalance = findViewById(R.id.sb_balance)
        sbWidth = findViewById(R.id.sb_width)
        tvBassVal = findViewById(R.id.tv_bass_val)
        tvMidVal = findViewById(R.id.tv_mid_val)
        tvTrebleVal = findViewById(R.id.tv_treble_val)
        tvOutGainVal = findViewById(R.id.tv_out_gain_val)
        tvGateVal = findViewById(R.id.tv_gate_val)
        tvFootstepVal = findViewById(R.id.tv_footstep_val)
        tvBalanceVal = findViewById(R.id.tv_balance_val)
        tvWidthVal = findViewById(R.id.tv_width_val)

        tvOverlayPerm = findViewById(R.id.tv_overlay_perm)
        btnToggleOverlay = findViewById(R.id.btn_toggle_overlay)
        sbOvSize = findViewById(R.id.sb_ov_size)
        tvOvSize = findViewById(R.id.tv_ov_size)
        sbOvAlpha = findViewById(R.id.sb_ov_alpha)
        tvOvAlpha = findViewById(R.id.tv_ov_alpha)
        swOvAutohide = findViewById(R.id.sw_ov_autohide)
        swOvLock = findViewById(R.id.sw_ov_lock)

        etServerUrl = findViewById(R.id.et_server_url)
        tvServerStatus = findViewById(R.id.tv_server_status)
    }

    private fun setupTabs() {
        tabEntries = listOf(
            findViewById<TextView>(R.id.nav_home) to findViewById<View>(R.id.tab_home),
            findViewById<TextView>(R.id.nav_voice) to findViewById<View>(R.id.tab_voice),
            findViewById<TextView>(R.id.nav_audio) to findViewById<View>(R.id.tab_audio),
            findViewById<TextView>(R.id.nav_overlay) to findViewById<View>(R.id.tab_overlay),
            findViewById<TextView>(R.id.nav_device) to findViewById<View>(R.id.tab_device)
        )
        tabEntries.forEachIndexed { idx, (navBtn, _) ->
            navBtn.setOnClickListener { selectTab(idx) }
        }
    }

    private fun selectTab(index: Int) {
        tabEntries.forEachIndexed { idx, (navBtn, panel) ->
            val active = idx == index
            panel.visibility = if (active) View.VISIBLE else View.GONE
            navBtn.setTextColor(
                ContextCompat.getColor(this, if (active) R.color.se_cyan else R.color.se_muted)
            )
        }
    }

    private fun setupControls() {
        findViewById<View>(R.id.btn_fx_toggle).setOnClickListener {
            SonicState.update(this, persist = true) { it.copy(fxEnabled = !it.fxEnabled) }
        }
        findViewById<View>(R.id.btn_next_scene).setOnClickListener {
            val cur = SonicState.current.sceneIndex
            val next = if (cur < 0) (activeBgIndex + 1) % bgViews.size else (cur + 1) % bgViews.size
            SonicState.update(this, persist = true) { it.copy(sceneIndex = next) }
        }
        sceneViews.forEach { (idx, view) ->
            view.setOnClickListener {
                SonicState.update(this, persist = true) { it.copy(sceneIndex = idx) }
            }
        }
        findViewById<View>(R.id.card_device_jump).setOnClickListener { selectTab(4) }

        val micToggleAction = View.OnClickListener {
            if (!SonicState.current.running) {
                val needed = mutableListOf<String>()
                if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                    needed.add(Manifest.permission.RECORD_AUDIO)
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                    ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                ) {
                    needed.add(Manifest.permission.POST_NOTIFICATIONS)
                }
                if (needed.isNotEmpty()) {
                    ActivityCompat.requestPermissions(this, needed.toTypedArray(), 101)
                    return@OnClickListener
                }
                ContextCompat.startForegroundService(
                    this,
                    Intent(this, SonicAudioService::class.java).apply { action = SonicAudioService.ACTION_START }
                )
            } else {
                startService(Intent(this, SonicAudioService::class.java).apply { action = SonicAudioService.ACTION_STOP })
            }
        }
        btnHomeMic.setOnClickListener(micToggleAction)
        btnToggleMic.setOnClickListener(micToggleAction)

        btnQuickMute.setOnClickListener {
            SonicState.update { it.copy(muted = !it.muted) }
        }
        btnQuickDeafen.setOnClickListener {
            SonicState.update { cfg ->
                val nextDeaf = !cfg.deafened
                cfg.copy(deafened = nextDeaf, muted = if (nextDeaf) true else cfg.muted)
            }
        }
        btnPttMode.setOnClickListener { SonicState.update { it.copy(pttEnabled = !it.pttEnabled, pttHeld = false) } }
        btnPttHold.setOnTouchListener { _, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> { SonicState.update { it.copy(pttHeld = true) }; true }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> { SonicState.update { it.copy(pttHeld = false) }; true }
                else -> false
            }
        }

        val overlayToggle = View.OnClickListener {
            if (!Settings.canDrawOverlays(this)) {
                startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")))
                return@OnClickListener
            }
            val intent = Intent(this, FloatingOverlayService::class.java)
            if (!SonicState.current.overlayActive) startService(intent) else stopService(intent)
        }
        btnHomeLaunchOverlay.setOnClickListener(overlayToggle)
        btnToggleOverlay.setOnClickListener(overlayToggle)

        val resetOverlay = View.OnClickListener {
            if (SonicState.current.overlayActive) {
                startService(Intent(this, FloatingOverlayService::class.java).apply { action = FloatingOverlayService.ACTION_RESET_POS })
            } else {
                getSharedPreferences("sonic_edge_overlay", MODE_PRIVATE).edit()
                    .putInt("overlay_x", 24).putInt("overlay_y", 220).apply()
            }
            Toast.makeText(this, "Overlay position reset", Toast.LENGTH_SHORT).show()
        }
        findViewById<View>(R.id.btn_home_reset_pos).setOnClickListener(resetOverlay)
        findViewById<View>(R.id.btn_reset_overlay_pos).setOnClickListener(resetOverlay)

        // Overlay snap corners
        cornerViews.forEach { (corner, view) ->
            view.setOnClickListener {
                SonicState.update(this, persist = true) { it.copy(overlayCorner = corner) }
                if (SonicState.current.overlayActive) {
                    startService(
                        Intent(this, FloatingOverlayService::class.java).apply {
                            action = FloatingOverlayService.ACTION_SNAP_CORNER
                            putExtra("corner", corner)
                        }
                    )
                }
            }
        }

        // Audio Control 3 Tiles
        modeMusic.setOnClickListener {
            SonicState.update(this, persist = true) {
                it.copy(presetId = "headphone", nsEnabled = true, aecEnabled = false, agcEnabled = true, bassDb = 2, midDb = 2, trebleDb = 3)
            }
        }
        modeGame.setOnClickListener {
            SonicState.update(this, persist = true) {
                it.copy(presetId = "tournament", nsEnabled = true, aecEnabled = true, agcEnabled = true, clarityPct = 80, bassDb = -2, midDb = 3, trebleDb = 4)
            }
        }
        modeVoice.setOnClickListener {
            SonicState.update(this, persist = true) {
                it.copy(presetId = "voice", nsEnabled = true, aecEnabled = true, agcEnabled = true, clarityPct = 90, bassDb = -4, midDb = 5, trebleDb = 2)
            }
        }

        // Appearance sliders (synced across Home & Overlay tabs)
        val sizeListener = object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(sb: SeekBar?, progress: Int, fromUser: Boolean) {
                if (!fromUser || suppressControls) return
                SonicState.update(this@MainActivity, persist = true) { it.copy(overlaySizeDp = 34 + progress) }
            }
            override fun onStartTrackingTouch(sb: SeekBar?) {}
            override fun onStopTrackingTouch(sb: SeekBar?) {}
        }
        val alphaListener = object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(sb: SeekBar?, progress: Int, fromUser: Boolean) {
                if (!fromUser || suppressControls) return
                SonicState.update(this@MainActivity, persist = true) { it.copy(overlayAlphaPct = 40 + progress) }
            }
            override fun onStartTrackingTouch(sb: SeekBar?) {}
            override fun onStopTrackingTouch(sb: SeekBar?) {}
        }
        sbHomeSize.setOnSeekBarChangeListener(sizeListener)
        sbOvSize.setOnSeekBarChangeListener(sizeListener)
        sbHomeAlpha.setOnSeekBarChangeListener(alphaListener)
        sbOvAlpha.setOnSeekBarChangeListener(alphaListener)

        swOvAutohide.setOnCheckedChangeListener { _, checked ->
            if (!suppressControls) SonicState.update(this, persist = true) { it.copy(overlayAutoHide = checked) }
        }
        swOvLock.setOnCheckedChangeListener { _, checked ->
            if (!suppressControls) SonicState.update(this, persist = true) { it.copy(overlayLocked = checked) }
        }

        // Audio output routing (Speaker / Earpiece / Bluetooth)
        routeViews.forEach { (route, view) ->
            view.setOnClickListener {
                if (route == "bluetooth" && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                    ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED
                ) {
                    ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.BLUETOOTH_CONNECT), 103)
                }
                SonicState.update(this, persist = true) { it.copy(audioRoute = route) }
                SquadSyncClient.setAudioRoute(route)
            }
        }

        // Live Squad Host / Join / Leave (real REST API + WebSocket + WebRTC voice)
        findViewById<View>(R.id.btn_home_create_room).setOnClickListener {
            if (SonicState.current.running) {
                startService(Intent(this, SonicAudioService::class.java).apply { action = SonicAudioService.ACTION_STOP })
            }
            val custom = SquadSyncClient.normalizeCode(etHomeHostCode.text.toString())
            if (etHomeHostCode.text.isNotBlank() && custom.length < 4) {
                Toast.makeText(this, "Custom host code must be 4–8 letters or numbers", Toast.LENGTH_SHORT).show()
                return@setOnClickListener
            }
            val runHost = {
                SquadSyncClient.hostRoom(custom.ifEmpty { null })
                etHomeHostCode.setText("")
                selectTab(1)
            }
            if (ensureVoicePermissions(runHost)) runHost()
        }

        findViewById<View>(R.id.btn_new_code).setOnClickListener {
            if (SonicState.current.running) {
                startService(Intent(this, SonicAudioService::class.java).apply { action = SonicAudioService.ACTION_STOP })
            }
            val custom = SquadSyncClient.normalizeCode(etVoiceHostCode.text.toString())
            if (etVoiceHostCode.text.isNotBlank() && custom.length < 4) {
                Toast.makeText(this, "Custom host code must be 4–8 letters or numbers", Toast.LENGTH_SHORT).show()
                return@setOnClickListener
            }
            val runHost = {
                SquadSyncClient.hostRoom(custom.ifEmpty { null })
                etVoiceHostCode.setText("")
            }
            if (ensureVoicePermissions(runHost)) runHost()
        }

        findViewById<View>(R.id.btn_home_join_code).setOnClickListener {
            if (SonicState.current.running) {
                startService(Intent(this, SonicAudioService::class.java).apply { action = SonicAudioService.ACTION_STOP })
            }
            val raw = SquadSyncClient.normalizeCode(etHomeJoinCode.text.toString())
            if (raw.length < 4) {
                Toast.makeText(this, "Enter a valid 4–8 character room code", Toast.LENGTH_SHORT).show()
                return@setOnClickListener
            }
            val runJoin = {
                SquadSyncClient.joinRoom(raw)
                etHomeJoinCode.setText("")
                selectTab(1)
            }
            if (ensureVoicePermissions(runJoin)) runJoin()
        }

        findViewById<View>(R.id.btn_voice_join).setOnClickListener {
            if (SonicState.current.running) {
                startService(Intent(this, SonicAudioService::class.java).apply { action = SonicAudioService.ACTION_STOP })
            }
            val raw = SquadSyncClient.normalizeCode(etVoiceJoinCode.text.toString())
            if (raw.length < 4) {
                Toast.makeText(this, "Enter a valid 4–8 character room code", Toast.LENGTH_SHORT).show()
                return@setOnClickListener
            }
            val runJoin = {
                SquadSyncClient.joinRoom(raw)
                etVoiceJoinCode.setText("")
            }
            if (ensureVoicePermissions(runJoin)) runJoin()
        }

        val leaveAction = View.OnClickListener {
            SquadSyncClient.leaveRoom()
        }
        btnHomeLeaveRoom.setOnClickListener(leaveAction)
        btnVoiceLeave.setOnClickListener(leaveAction)

        findViewById<View>(R.id.btn_home_copy).setOnClickListener {
            val code = SonicState.current.teamCode
            if (code.length < 4) {
                Toast.makeText(this, "Host a room first to get a real code", Toast.LENGTH_SHORT).show()
                return@setOnClickListener
            }
            val cm = getSystemService(CLIPBOARD_SERVICE) as ClipboardManager
            cm.setPrimaryClip(ClipData.newPlainText("SONIC EDGE Squad Code", code))
            Toast.makeText(this, "Copied $code", Toast.LENGTH_SHORT).show()
        }

        val shareAction = View.OnClickListener {
            val cfg = SonicState.current
            if (cfg.teamCode.length < 4) {
                Toast.makeText(this, "Host a room first before sharing an invite", Toast.LENGTH_SHORT).show()
                return@OnClickListener
            }
            val send = Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                putExtra(Intent.EXTRA_TEXT, SquadSyncClient.buildInviteText(cfg.teamCode, cfg.callsign))
            }
            startActivity(Intent.createChooser(send, "Share Squad Invite"))
        }
        findViewById<View>(R.id.btn_home_share).setOnClickListener(shareAction)
        findViewById<View>(R.id.btn_share_invite).setOnClickListener(shareAction)
        tvHomeCallsign.setOnClickListener { selectTab(1) }

        findViewById<View>(R.id.btn_save_callsign).setOnClickListener {
            val name = etCallsign.text.toString().trim().take(24).ifBlank { "Player" }
            SonicState.update(this, persist = true) { it.copy(callsign = name) }
            Toast.makeText(this, "Saved: $name", Toast.LENGTH_SHORT).show()
        }

        selfRoleViews.forEach { (role, view) ->
            view.setOnClickListener {
                SonicState.update(this, persist = true) { it.copy(role = role) }
            }
        }

        roleViews.forEach { (role, view) ->
            view.setOnClickListener {
                selectedRole = role
                roleViews.forEach { (r, v) ->
                    val active = r == selectedRole
                    v.setBackgroundResource(if (active) R.drawable.bg_btn_cyan else R.drawable.bg_tile)
                    v.setTextColor(ContextCompat.getColor(this, if (active) R.color.se_cyan_dark else R.color.se_text))
                }
            }
        }

        voiceFxViews.forEach { (fxId, view) ->
            view.setOnClickListener {
                SonicState.update(this, persist = true) { it.copy(voiceChanger = fxId) }
            }
        }

        findViewById<View>(R.id.btn_add_member).setOnClickListener {
            val name = etMemberName.text.toString().trim().take(20)
            if (name.isBlank()) return@setOnClickListener
            if (SonicState.current.members.size >= 7) {
                Toast.makeText(this, "Max 8 players reached", Toast.LENGTH_SHORT).show()
                return@setOnClickListener
            }
            etMemberName.setText("")
            SonicState.update(this, persist = true) { it.copy(members = it.members + SquadMember(name, selectedRole, false)) }
        }

        // Filter switches & sliders
        swNs.setOnCheckedChangeListener { _, checked ->
            if (!suppressControls) SonicState.update(this, persist = true) { it.copy(nsEnabled = checked) }
        }
        swAec.setOnCheckedChangeListener { _, checked ->
            if (!suppressControls) SonicState.update(this, persist = true) { it.copy(aecEnabled = checked) }
        }
        swAgc.setOnCheckedChangeListener { _, checked ->
            if (!suppressControls) SonicState.update(this, persist = true) { it.copy(agcEnabled = checked) }
        }
        swLimiter.setOnCheckedChangeListener { _, checked ->
            if (!suppressControls) SonicState.update(this, persist = true) { it.copy(limiterEnabled = checked) }
        }
        swMonitor.setOnCheckedChangeListener { _, checked ->
            if (!suppressControls) {
                SonicState.update { it.copy(monitorEnabled = checked) }
                if (checked) {
                    Toast.makeText(this, "Use wired headphones to prevent echo!", Toast.LENGTH_SHORT).show()
                }
            }
        }
        sbClarity.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(sb: SeekBar?, progress: Int, fromUser: Boolean) {
                if (!fromUser || suppressControls) return
                SonicState.update(this@MainActivity, persist = true) { it.copy(clarityPct = progress) }
            }
            override fun onStartTrackingTouch(sb: SeekBar?) {}
            override fun onStopTrackingTouch(sb: SeekBar?) {}
        })
        sbBoost.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(sb: SeekBar?, progress: Int, fromUser: Boolean) {
                if (!fromUser || suppressControls) return
                SonicState.update(this@MainActivity, persist = true) { it.copy(micBoostDb = progress) }
            }
            override fun onStartTrackingTouch(sb: SeekBar?) {}
            override fun onStopTrackingTouch(sb: SeekBar?) {}
        })
        sbHp.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(sb: SeekBar?, progress: Int, fromUser: Boolean) {
                if (!fromUser || suppressControls) return
                SonicState.update(this@MainActivity, persist = true) { it.copy(highPassHz = 40 + progress) }
            }
            override fun onStartTrackingTouch(sb: SeekBar?) {}
            override fun onStopTrackingTouch(sb: SeekBar?) {}
        })

        // EQ quick buttons & sliders
        findViewById<View>(R.id.eq_comp).setOnClickListener { SonicState.update(this, persist = true) { it.copy(bassDb = -2, midDb = 3, trebleDb = 4, presetId = "tournament") } }
        findViewById<View>(R.id.eq_steps).setOnClickListener { SonicState.update(this, persist = true) { it.copy(bassDb = -4, midDb = 1, trebleDb = 6, footstepClarityPct = 90, presetId = "custom") } }
        findViewById<View>(R.id.eq_voice).setOnClickListener { SonicState.update(this, persist = true) { it.copy(bassDb = -4, midDb = 5, trebleDb = 2, presetId = "voice") } }
        findViewById<View>(R.id.eq_flat).setOnClickListener { SonicState.update(this, persist = true) { it.copy(bassDb = 0, midDb = 0, trebleDb = 0, balancePct = 0, stereoWidthPct = 100, outputGainDb = 0, presetId = "balanced") } }
        findViewById<View>(R.id.eq_music).setOnClickListener { SonicState.update(this, persist = true) { it.copy(bassDb = 3, midDb = 0, trebleDb = 2, presetId = "music") } }
        findViewById<View>(R.id.btn_reset_eq).setOnClickListener { SonicState.update(this, persist = true) { it.copy(bassDb = 0, midDb = 0, trebleDb = 0, balancePct = 0, stereoWidthPct = 100, outputGainDb = 0, presetId = "balanced") } }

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

        sbOutGain.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(sb: SeekBar?, progress: Int, fromUser: Boolean) {
                if (!fromUser || suppressControls) return
                SonicState.update(this@MainActivity, persist = true) { it.copy(outputGainDb = (progress - 6).coerceIn(-6, 3)) }
            }
            override fun onStartTrackingTouch(sb: SeekBar?) {}
            override fun onStopTrackingTouch(sb: SeekBar?) {}
        })

        sbGate.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(sb: SeekBar?, progress: Int, fromUser: Boolean) {
                if (!fromUser || suppressControls) return
                SonicState.update(this@MainActivity, persist = true) { it.copy(gateThresholdDb = -60 + progress) }
            }
            override fun onStartTrackingTouch(sb: SeekBar?) {}
            override fun onStopTrackingTouch(sb: SeekBar?) {}
        })
        sbFootstep.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(sb: SeekBar?, progress: Int, fromUser: Boolean) {
                if (!fromUser || suppressControls) return
                SonicState.update(this@MainActivity, persist = true) { it.copy(footstepClarityPct = progress) }
            }
            override fun onStartTrackingTouch(sb: SeekBar?) {}
            override fun onStopTrackingTouch(sb: SeekBar?) {}
        })
        sbBalance.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(sb: SeekBar?, progress: Int, fromUser: Boolean) {
                if (!fromUser || suppressControls) return
                SonicState.update(this@MainActivity, persist = true) { it.copy(balancePct = progress - 100) }
            }
            override fun onStartTrackingTouch(sb: SeekBar?) {}
            override fun onStopTrackingTouch(sb: SeekBar?) {}
        })
        sbWidth.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(sb: SeekBar?, progress: Int, fromUser: Boolean) {
                if (!fromUser || suppressControls) return
                SonicState.update(this@MainActivity, persist = true) { it.copy(stereoWidthPct = progress) }
            }
            override fun onStartTrackingTouch(sb: SeekBar?) {}
            override fun onStopTrackingTouch(sb: SeekBar?) {}
        })

        findViewById<View>(R.id.btn_test_left).setOnClickListener { probeEngine.playDirectionalChime("left") }
        findViewById<View>(R.id.btn_test_center).setOnClickListener { probeEngine.playDirectionalChime("center") }
        findViewById<View>(R.id.btn_test_right).setOnClickListener { probeEngine.playDirectionalChime("right") }
        findViewById<View>(R.id.btn_dev_test_left).setOnClickListener { probeEngine.playDirectionalChime("left") }
        findViewById<View>(R.id.btn_dev_test_center).setOnClickListener { probeEngine.playDirectionalChime("center") }
        findViewById<View>(R.id.btn_dev_test_right).setOnClickListener { probeEngine.playDirectionalChime("right") }
        findViewById<View>(R.id.btn_test_tone).setOnClickListener { probeEngine.playDirectionalChime("center") }

        // Server URL, health test, language selector & reset all
        findViewById<View>(R.id.btn_save_server).setOnClickListener {
            val cleaned = SquadSyncClient.cleanHttpBase(etServerUrl.text.toString())
            SonicState.update(this, persist = true) { it.copy(serverUrl = cleaned) }
            etServerUrl.setText(cleaned)
            tvServerStatus.text = "Saved: $cleaned · tap Test Server to verify"
            tvServerStatus.setTextColor(ContextCompat.getColor(this, R.color.se_cyan))
            Toast.makeText(this, "Room server URL saved", Toast.LENGTH_SHORT).show()
        }

        findViewById<View>(R.id.btn_test_server).setOnClickListener {
            val raw = etServerUrl.text.toString().ifBlank { SonicState.current.serverUrl }
            val cleaned = SquadSyncClient.cleanHttpBase(raw)
            etServerUrl.setText(cleaned)
            tvServerStatus.text = "Checking live Cloud Firestore connection..."
            tvServerStatus.setTextColor(ContextCompat.getColor(this, R.color.se_amber))
            SquadSyncClient.testServerHealth(cleaned) { ok, msg ->
                tvServerStatus.text = msg
                tvServerStatus.setTextColor(ContextCompat.getColor(this, if (ok) R.color.se_green else R.color.se_red))
            }
        }

        langViews.forEach { (code, view) ->
            view.setOnClickListener {
                SonicState.update(this, persist = true) { it.copy(language = code) }
                Toast.makeText(this, "Language set to ${code.uppercase()}", Toast.LENGTH_SHORT).show()
            }
        }

        findViewById<View>(R.id.btn_reset_all).setOnClickListener {
            SquadSyncClient.leaveRoom()
            SonicState.resetPrefs(this)
            etCallsign.setText(SonicState.current.callsign)
            etServerUrl.setText(SonicState.current.serverUrl)
            lastRosterSignature = ""
            lastRecentSignature = ""
            lastAppliedScene = -99
            Toast.makeText(this, "All settings reset to defaults", Toast.LENGTH_SHORT).show()
        }
    }

    private fun cycleBackgroundScene() {
        val next = (activeBgIndex + 1) % bgViews.size
        val oldView = bgViews[activeBgIndex]
        val newView = bgViews[next]
        oldView.animate().alpha(0f).setDuration(1100L).start()
        newView.animate().alpha(0.88f).setDuration(1100L).start()
        activeBgIndex = next
    }

    private fun applyPinnedScene(sceneIdx: Int) {
        if (sceneIdx == lastAppliedScene) return
        lastAppliedScene = sceneIdx
        if (sceneIdx >= 0 && sceneIdx < bgViews.size) {
            bgViews.forEachIndexed { i, v ->
                v.animate().alpha(if (i == sceneIdx) 0.88f else 0f).setDuration(550L).start()
            }
            activeBgIndex = sceneIdx
        }
    }

    private fun startHeroAnimations() {
        if (fxRunning) return
        fxRunning = true
        vEnergySweep.visibility = View.VISIBLE
        mainHandler.removeCallbacks(bgCycleRunnable)
        if (SonicState.current.sceneIndex < 0) {
            mainHandler.postDelayed(bgCycleRunnable, 5200L)
        }

        val animators = mutableListOf<android.animation.Animator>()
        bgViews.forEach { v ->
            animators.add(ObjectAnimator.ofFloat(v, View.SCALE_X, 1.03f, 1.15f).apply {
                duration = 9000L; repeatMode = ValueAnimator.REVERSE; repeatCount = ValueAnimator.INFINITE
                interpolator = AccelerateDecelerateInterpolator()
            })
            animators.add(ObjectAnimator.ofFloat(v, View.SCALE_Y, 1.03f, 1.15f).apply {
                duration = 9000L; repeatMode = ValueAnimator.REVERSE; repeatCount = ValueAnimator.INFINITE
                interpolator = AccelerateDecelerateInterpolator()
            })
        }
        heroAnimSet = AnimatorSet().apply { playTogether(animators); start() }

        val screenW = resources.displayMetrics.widthPixels.toFloat().coerceAtLeast(720f)
        sweepAnimator = ObjectAnimator.ofFloat(vEnergySweep, View.TRANSLATION_X, -300f, screenW + 300f).apply {
            duration = 5400L; repeatMode = ValueAnimator.RESTART; repeatCount = ValueAnimator.INFINITE
            interpolator = LinearInterpolator(); start()
        }
    }

    private fun stopHeroAnimations() {
        fxRunning = false
        mainHandler.removeCallbacks(bgCycleRunnable)
        heroAnimSet?.cancel(); heroAnimSet = null
        sweepAnimator?.cancel(); sweepAnimator = null
        vEnergySweep.visibility = View.GONE
        bgViews.forEach { it.scaleX = 1.02f; it.scaleY = 1.02f }
    }

    private fun renderRecentChips(codes: List<String>) {
        val sig = codes.joinToString(",")
        if (sig == lastRecentSignature) return
        lastRecentSignature = sig

        homeRecentChips.removeAllViews()
        if (codes.isEmpty()) {
            tvHomeRecentCodes.visibility = View.VISIBLE
            tvHomeRecentCodes.text = "No recent codes yet — enter one above to join live"
            return
        }
        tvHomeRecentCodes.visibility = View.GONE
        val dp = resources.displayMetrics.density
        codes.forEachIndexed { idx, code ->
            homeRecentChips.addView(TextView(this).apply {
                text = code
                textSize = 11f
                setTypeface(typeface, android.graphics.Typeface.BOLD)
                setTextColor(ContextCompat.getColor(this@MainActivity, R.color.se_cyan))
                setBackgroundResource(R.drawable.bg_chip)
                setPadding((10 * dp).toInt(), (5 * dp).toInt(), (10 * dp).toInt(), (5 * dp).toInt())
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply {
                    if (idx > 0) leftMargin = (6 * dp).toInt()
                }
                setOnClickListener {
                    if (SonicState.current.running) {
                        startService(Intent(this@MainActivity, SonicAudioService::class.java).apply { action = SonicAudioService.ACTION_STOP })
                    }
                    val runJoin = {
                        SquadSyncClient.joinRoom(code)
                        selectTab(1)
                    }
                    if (ensureVoicePermissions(runJoin)) runJoin()
                }
            })
        }
    }

    private fun renderRoster(cfg: SonicConfig) {
        val liveSig = cfg.livePeers.joinToString(",") {
            "${it.id}:${it.displayName}:${it.role}:${it.isHost}:${it.client}:${it.muted}:${it.deafened}:${it.speaking}:${it.online}:${it.rtcState}"
        }
        val manualSig = cfg.members.joinToString(",") { "${it.name}:${it.role}:${it.muted}" }
        val sig = "${cfg.roomConnected}|${cfg.voiceConnected}|${cfg.isHost}|${cfg.callsign}|${cfg.role}|${cfg.muted}|${cfg.deafened}|${cfg.speaking}|$liveSig|$manualSig"
        if (sig == lastRosterSignature) return
        lastRosterSignature = sig

        val dp = resources.displayMetrics.density
        val totalCount = 1 + cfg.livePeers.size + if (cfg.roomConnected) 0 else cfg.members.size
        tvRosterCount.text = if (cfg.voiceConnected) {
            "$totalCount/8 Voice Live"
        } else if (cfg.roomConnected) {
            "$totalCount/8 In Room"
        } else {
            "$totalCount/8 Offline"
        }
        rosterContainer.removeAllViews()

        val selfLabel = "${cfg.callsign} (You)" + if (cfg.roomConnected && cfg.isHost) " · HOST" else ""
        val selfState = when {
            cfg.deafened -> "Deafened"
            cfg.muted -> "Muted"
            cfg.voiceConnected -> "Voice Live"
            cfg.roomConnected -> "Waiting"
            else -> "Offline"
        }
        val selfRole = "${cfg.role} · APK · $selfState"
        rosterContainer.addView(buildRosterRow(selfLabel, selfRole, cfg.muted || cfg.deafened, cfg.speaking, true, -1, dp, null))

        cfg.livePeers.forEach { p ->
            val name = p.displayName + if (p.isHost) " · HOST" else ""
            val plat = if (p.client == "android") "APK" else "WEB"
            val state = when {
                !p.online -> "Reconnecting"
                p.deafened -> "Deafened"
                p.muted -> "Muted"
                p.speaking -> "Speaking"
                p.rtcState == "connected" -> "Connected"
                p.rtcState == "failed" -> "Voice Failed"
                else -> "Connecting..."
            }
            rosterContainer.addView(buildRosterRow(name, "${p.role} · $plat · $state", p.muted || p.deafened, p.speaking, true, -1, dp, p.id))
        }

        if (!cfg.roomConnected) {
            cfg.members.forEachIndexed { idx, m ->
                rosterContainer.addView(buildRosterRow(m.name, "${m.role} · Local note", m.muted, false, false, idx, dp, null))
            }
        }
    }

    private fun buildRosterRow(
        name: String,
        subtitle: String,
        muted: Boolean,
        speaking: Boolean,
        isReadOnly: Boolean,
        index: Int,
        dp: Float,
        livePeerId: String?
    ): View {
        val wrapper = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundResource(if (speaking && !muted) R.drawable.bg_tile_active else R.drawable.bg_tile)
            setPadding((11 * dp).toInt(), (9 * dp).toInt(), (11 * dp).toInt(), (9 * dp).toInt())
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = (6 * dp).toInt()
            }
        }
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }
        val info = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        info.addView(TextView(this).apply {
            text = name; textSize = 13f; setTextColor(ContextCompat.getColor(this@MainActivity, R.color.se_text))
            setTypeface(typeface, android.graphics.Typeface.BOLD)
        })
        info.addView(TextView(this).apply {
            text = subtitle; textSize = 10f
            val col = when {
                muted || subtitle.contains("Failed") -> R.color.se_red
                subtitle.contains("Connected") || subtitle.contains("Voice Live") || speaking -> R.color.se_green
                subtitle.contains("Reconnecting") || subtitle.contains("Connecting") -> R.color.se_amber
                else -> R.color.se_cyan
            }
            setTextColor(ContextCompat.getColor(this@MainActivity, col))
        })
        row.addView(info)

        if (!isReadOnly && index >= 0) {
            row.addView(TextView(this).apply {
                text = if (muted) "UNMUTE" else "MUTE"; textSize = 10f
                setPadding((9 * dp).toInt(), (5 * dp).toInt(), (9 * dp).toInt(), (5 * dp).toInt())
                setBackgroundResource(if (muted) R.drawable.bg_btn_danger else R.drawable.bg_chip)
                setTextColor(ContextCompat.getColor(this@MainActivity, if (muted) R.color.se_red else R.color.se_text))
                setOnClickListener {
                    SonicState.update(this@MainActivity, persist = true) { cfg ->
                        cfg.copy(members = cfg.members.mapIndexed { i, m -> if (i == index) m.copy(muted = !m.muted) else m })
                    }
                }
            })
            row.addView(TextView(this).apply {
                text = "✕"; textSize = 12f
                setPadding((10 * dp).toInt(), (5 * dp).toInt(), (4 * dp).toInt(), (5 * dp).toInt())
                setTextColor(ContextCompat.getColor(this@MainActivity, R.color.se_muted))
                setOnClickListener {
                    SonicState.update(this@MainActivity, persist = true) { cfg ->
                        cfg.copy(members = cfg.members.filterIndexed { i, _ -> i != index })
                    }
                }
            })
        }
        wrapper.addView(row)

        if (livePeerId != null) {
            val volBar = SeekBar(this).apply {
                max = 150
                progress = 100
                setPadding((2 * dp).toInt(), (4 * dp).toInt(), (2 * dp).toInt(), 0)
                setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                    override fun onProgressChanged(sb: SeekBar?, progress: Int, fromUser: Boolean) {
                        if (fromUser) SquadSyncClient.setPeerVolume(livePeerId, progress / 100.0)
                    }
                    override fun onStartTrackingTouch(sb: SeekBar?) {}
                    override fun onStopTrackingTouch(sb: SeekBar?) {}
                })
            }
            wrapper.addView(volBar)
        }
        return wrapper
    }

    private fun renderState(cfg: SonicConfig) {
        suppressControls = true
        try {
            tvFxLabel.text = if (cfg.fxEnabled) "FX ON" else "FX OFF"
            vFxDot.setBackgroundResource(if (cfg.fxEnabled) R.drawable.bg_mic_circle_active else R.drawable.bg_chip)
            if (cfg.fxEnabled) startHeroAnimations() else stopHeroAnimations()

            // Scene selector pills + pin logic
            sceneViews.forEach { (idx, view) ->
                val active = idx == cfg.sceneIndex
                view.setBackgroundResource(if (active) R.drawable.bg_btn_cyan else R.drawable.bg_tile)
                view.setTextColor(ContextCompat.getColor(this, if (active) R.color.se_cyan_dark else R.color.se_text))
            }
            if (cfg.sceneIndex >= 0) {
                mainHandler.removeCallbacks(bgCycleRunnable)
                applyPinnedScene(cfg.sceneIndex)
            } else if (lastAppliedScene != -1) {
                lastAppliedScene = -1
                if (fxRunning) {
                    mainHandler.removeCallbacks(bgCycleRunnable)
                    mainHandler.postDelayed(bgCycleRunnable, 5200L)
                }
            }

            // Persist recent room codes (never persist fake active roomCode)
            val roomSig = cfg.recentCodes.joinToString(",")
            if (roomSig != lastPersistedRoomSig) {
                lastPersistedRoomSig = roomSig
                getSharedPreferences("sonic_edge_prefs", MODE_PRIVATE).edit()
                    .putString("recent_codes", cfg.recentCodes.take(6).joinToString(","))
                    .apply()
            }

            // Highlight selected audio route
            routeViews.forEach { (rt, v) ->
                val active = rt == cfg.audioRoute
                v.setBackgroundResource(if (active) R.drawable.bg_btn_cyan else R.drawable.bg_tile)
                v.setTextColor(ContextCompat.getColor(this, if (active) R.color.se_cyan_dark else R.color.se_text))
            }

            // Sync local player state to live squad room without spamming on level ticks
            if (cfg.roomConnected) {
                val syncKey = "${cfg.muted}|${cfg.deafened}|${cfg.speaking}|${cfg.role}|${cfg.callsign}|${cfg.presetId}"
                if (syncKey != lastSentSyncKey) {
                    lastSentSyncKey = syncKey
                    SquadSyncClient.sendUpdate(
                        muted = cfg.muted || cfg.deafened,
                        deafened = cfg.deafened,
                        speaking = cfg.speaking && !cfg.muted && !cfg.deafened,
                        role = cfg.role,
                        displayName = cfg.callsign.trim().ifBlank { "Player" },
                        mode = cfg.presetId
                    )
                }
            } else {
                lastSentSyncKey = ""
            }

            // Honest room badges & controls (CONNECTED only when WebRTC audio is truly live)
            tvHomeCode.text = cfg.teamCode.ifBlank { "------" }
            tvHomeCallsign.text = "Callsign: ${cfg.callsign} · ${cfg.role} ✎"
            val roomBadge = when {
                cfg.roomStatus == "connected" && cfg.voiceConnected -> "CONNECTED · ${cfg.livePeers.size + 1}/8"
                cfg.roomStatus == "hosting" && cfg.livePeers.isEmpty() -> "HOSTING · WAITING"
                cfg.roomStatus == "hosting" -> "HOSTING · ${cfg.livePeers.size + 1}/8"
                cfg.roomStatus == "joined" -> "JOINED · ${cfg.livePeers.size + 1}/8"
                cfg.roomStatus == "connecting" -> "CONNECTING..."
                cfg.roomStatus == "reconnecting" -> "RECONNECTING..."
                cfg.roomStatus == "error" -> "ERROR"
                else -> "OFFLINE"
            }
            val badgeColor = when {
                cfg.roomStatus == "connected" && cfg.voiceConnected -> R.color.se_green
                cfg.roomStatus == "hosting" || cfg.roomStatus == "joined" -> R.color.se_cyan
                cfg.roomStatus == "connecting" || cfg.roomStatus == "reconnecting" -> R.color.se_amber
                cfg.roomStatus == "error" -> R.color.se_red
                else -> R.color.se_muted
            }
            val noticeText = cfg.roomError.ifBlank { cfg.roomNotice }
            val voiceStatusText = if (cfg.roomError.isNotBlank()) {
                "$roomBadge · ${cfg.roomError}"
            } else if (cfg.roomNotice.isNotBlank()) {
                "$roomBadge · ${cfg.roomNotice}"
            } else {
                roomBadge
            }
            tvHomeRoomStatus.text = roomBadge
            tvHomeRoomStatus.setTextColor(ContextCompat.getColor(this, badgeColor))
            tvVoiceRoomStatus.text = voiceStatusText
            tvVoiceRoomStatus.setTextColor(ContextCompat.getColor(this, badgeColor))
            val showLeave = cfg.teamCode.isNotBlank() || cfg.roomStatus == "connecting" || cfg.roomStatus == "reconnecting"
            btnHomeLeaveRoom.visibility = if (showLeave) View.VISIBLE else View.GONE
            btnVoiceLeave.visibility = if (showLeave) View.VISIBLE else View.GONE

            if (noticeText.isNotBlank()) {
                tvHomeRoomNotice.visibility = View.VISIBLE
                tvHomeRoomNotice.text = noticeText
                tvHomeRoomNotice.setTextColor(
                    ContextCompat.getColor(
                        this,
                        when {
                            cfg.roomError.isNotBlank() || cfg.roomStatus == "error" -> R.color.se_red
                            cfg.voiceConnected -> R.color.se_green
                            else -> R.color.se_cyan
                        }
                    )
                )
            } else {
                tvHomeRoomNotice.visibility = View.GONE
            }

            renderRecentChips(cfg.recentCodes)
            renderRoster(cfg)

            // Self role chips
            selfRoleViews.forEach { (r, v) ->
                val active = r == cfg.role
                v.setBackgroundResource(if (active) R.drawable.bg_btn_cyan else R.drawable.bg_tile)
                v.setTextColor(ContextCompat.getColor(this, if (active) R.color.se_cyan_dark else R.color.se_text))
            }

            val effectiveMuted = cfg.muted || cfg.deafened || (cfg.pttEnabled && !cfg.pttHeld)
            tvHeaderStatus.text = when {
                cfg.lastError != null -> "Error · Tap Mic"
                cfg.voiceConnected -> "v2.4 · Voice Live · ${cfg.teamCode} (${cfg.livePeers.size + 1}/8)"
                cfg.roomStatus == "hosting" -> "v2.4 · Hosting ${cfg.teamCode} · Waiting"
                cfg.roomStatus == "joined" -> "v2.4 · Joined ${cfg.teamCode}"
                cfg.roomStatus == "reconnecting" -> "v2.4 · Reconnecting..."
                cfg.roomStatus == "error" -> "v2.4 · Room Error"
                cfg.running && effectiveMuted -> if (cfg.deafened) "v2.4 · DEAFENED" else if (cfg.pttEnabled) "v2.4 · Push-to-Talk" else "v2.4 · MUTED"
                cfg.running && cfg.limiterActive -> "v2.4 · Limiter Active"
                cfg.running -> "v2.4 · Mic Live ✓"
                else -> "v2.4 · Online · Cloud Ready"
            }

            // Home mic card
            tvHomeMicStatus.text = when {
                cfg.lastError != null -> cfg.lastError
                cfg.running && cfg.deafened -> "Deafened (Mic & Monitor Off)"
                cfg.running && cfg.muted -> "Mic Muted"
                cfg.running -> "Mic Live · AEC/NS/EQ/Lim On"
                else -> "Mic Standby · Ready"
            }
            tvHomeDb.text = "${"%.1f".format(cfg.levelDb)} dB"
            pbHomeLevel.progress = (cfg.levelDb + 60.0).toInt().coerceIn(2, 60)
            btnHomeMic.setBackgroundResource(if (cfg.running) R.drawable.bg_mic_circle_active else R.drawable.bg_mic_circle)

            // Overlay controls (Home & Overlay tabs synced)
            btnHomeLaunchOverlay.text = if (cfg.overlayActive) "✕  Hide Overlay" else "🚀  Launch Overlay  ›"
            btnToggleOverlay.text = if (cfg.overlayActive) "HIDE FLOATING OVERLAY" else "LAUNCH FLOATING OVERLAY"
            val szProg = (cfg.overlaySizeDp - 34).coerceIn(0, 28)
            val alProg = (cfg.overlayAlphaPct - 40).coerceIn(0, 60)
            sbHomeSize.progress = szProg
            sbOvSize.progress = szProg
            sbHomeAlpha.progress = alProg
            sbOvAlpha.progress = alProg
            tvHomeSize.text = "${cfg.overlaySizeDp} dp"
            tvOvSize.text = "${cfg.overlaySizeDp} dp"
            tvHomeAlpha.text = "${cfg.overlayAlphaPct}%"
            tvOvAlpha.text = "${cfg.overlayAlphaPct}%"
            swOvAutohide.isChecked = cfg.overlayAutoHide
            swOvLock.isChecked = cfg.overlayLocked

            cornerViews.forEach { (corner, view) ->
                val active = corner == cfg.overlayCorner
                view.setBackgroundResource(if (active) R.drawable.bg_btn_cyan else R.drawable.bg_tile)
                view.setTextColor(ContextCompat.getColor(this, if (active) R.color.se_cyan_dark else R.color.se_text))
            }

            // Audio Control tiles highlight
            modeMusic.setBackgroundResource(if (cfg.presetId == "headphone" || cfg.presetId == "music") R.drawable.bg_tile_active else R.drawable.bg_tile)
            modeGame.setBackgroundResource(if (cfg.presetId == "tournament") R.drawable.bg_tile_active else R.drawable.bg_tile)
            modeVoice.setBackgroundResource(if (cfg.presetId == "voice") R.drawable.bg_tile_active else R.drawable.bg_tile)

            // Voice tab
            tvStatus.text = if (cfg.running) (if (effectiveMuted) "Muted / Deafened / PTT Closed" else "Voice Engine Active") else "Mic Standby · Ready"
            tvLevel.text = "Input: ${"%.1f".format(cfg.levelDb)} dBFS"
            pbLevel.progress = (cfg.levelDb + 60.0).toInt().coerceIn(0, 60)
            tvSpeakingBadge.text = when {
                cfg.deafened -> "DEAF"
                cfg.muted -> "MUTED"
                cfg.limiterActive -> "LIM"
                cfg.speaking -> "LIVE"
                else -> "IDLE"
            }
            btnToggleMic.text = if (cfg.running) "STOP MIC ENGINE" else "START MIC ENGINE"
            btnQuickMute.text = if (cfg.muted) "UNMUTE" else "MUTE"
            btnQuickDeafen.text = if (cfg.deafened) "UNDEAF" else "DEAFEN"
            btnQuickDeafen.setBackgroundResource(if (cfg.deafened) R.drawable.bg_btn_danger else R.drawable.bg_tile)
            btnQuickDeafen.setTextColor(ContextCompat.getColor(this, if (cfg.deafened) R.color.se_red else R.color.se_text))
            btnPttMode.text = if (cfg.pttEnabled) "PTT MODE ON" else "OPEN MIC"
            btnPttHold.visibility = if (cfg.pttEnabled) View.VISIBLE else View.GONE

            swNs.isChecked = cfg.nsEnabled
            swAec.isChecked = cfg.aecEnabled
            swAgc.isChecked = cfg.agcEnabled
            sbClarity.progress = cfg.clarityPct.coerceIn(0, 100)
            tvClarityVal.text = "${cfg.clarityPct}%"
            sbBoost.progress = cfg.micBoostDb.coerceIn(0, 18)
            tvBoostVal.text = "+${cfg.micBoostDb} dB"
            swLimiter.isChecked = cfg.limiterEnabled
            swMonitor.isChecked = cfg.monitorEnabled
            sbHp.progress = (cfg.highPassHz - 40).coerceIn(0, 210)
            tvHpVal.text = "${cfg.highPassHz} Hz"

            voiceFxViews.forEach { (fxId, view) ->
                val active = fxId == cfg.voiceChanger
                view.setBackgroundResource(if (active) R.drawable.bg_btn_cyan else R.drawable.bg_tile)
                view.setTextColor(ContextCompat.getColor(this, if (active) R.color.se_cyan_dark else R.color.se_text))
            }

            sbBass.progress = (cfg.bassDb + 12).coerceIn(0, 24)
            sbMid.progress = (cfg.midDb + 12).coerceIn(0, 24)
            sbTreble.progress = (cfg.trebleDb + 12).coerceIn(0, 24)
            sbOutGain.progress = (cfg.outputGainDb + 6).coerceIn(0, 9)
            sbGate.progress = (cfg.gateThresholdDb + 60).coerceIn(0, 40)
            sbFootstep.progress = cfg.footstepClarityPct.coerceIn(0, 100)
            sbBalance.progress = (cfg.balancePct + 100).coerceIn(0, 200)
            sbWidth.progress = cfg.stereoWidthPct.coerceIn(0, 150)

            tvBassVal.text = if (cfg.bassDb > 0) "+${cfg.bassDb} dB" else "${cfg.bassDb} dB"
            tvMidVal.text = if (cfg.midDb > 0) "+${cfg.midDb} dB" else "${cfg.midDb} dB"
            tvTrebleVal.text = if (cfg.trebleDb > 0) "+${cfg.trebleDb} dB" else "${cfg.trebleDb} dB"
            tvOutGainVal.text = if (cfg.outputGainDb > 0) "+${cfg.outputGainDb} dB" else "${cfg.outputGainDb} dB"
            tvGateVal.text = "${cfg.gateThresholdDb} dB"
            tvFootstepVal.text = "${cfg.footstepClarityPct}%"
            tvBalanceVal.text = when {
                cfg.balancePct == 0 -> "Center"
                cfg.balancePct < 0 -> "L ${-cfg.balancePct}%"
                else -> "R ${cfg.balancePct}%"
            }
            tvWidthVal.text = "${cfg.stereoWidthPct}%"

            langViews.forEach { (code, view) ->
                val active = code == cfg.language
                view.setBackgroundResource(if (active) R.drawable.bg_btn_cyan else R.drawable.bg_tile)
                view.setTextColor(ContextCompat.getColor(this, if (active) R.color.se_cyan_dark else R.color.se_text))
            }
        } finally {
            suppressControls = false
        }
    }

    private fun updateOverlayPermissionText() {
        val allowed = Settings.canDrawOverlays(this)
        tvOverlayPerm.text = if (allowed) "Permission granted · Ready to float over games" else "Tap Launch below to allow 'Display over other apps'"
        tvOverlayPerm.setTextColor(ContextCompat.getColor(this, if (allowed) R.color.se_green else R.color.se_amber))
    }

    private fun populateDeviceReport() {
        val report = DeviceCompatChecker.inspect(this)
        val caps = probeEngine.checkCapabilities()
        val deviceText = "${report.manufacturer} ${report.model}".trim()
        findViewById<TextView>(R.id.tv_home_device).text = deviceText
        findViewById<TextView>(R.id.tv_home_android).text = "Android ${report.androidVersion} · ${report.refreshRateHz} Hz"
        findViewById<TextView>(R.id.tv_device_info).text = "$deviceText · Android ${report.androidVersion} (API ${report.sdkInt})"
        findViewById<TextView>(R.id.tv_compat).text = buildString {
            appendLine("Brand / Device: ${report.brand} (${report.device})")
            appendLine("SoC / Hardware: ${report.socModel} · ${report.board}")
            appendLine("CPU ABIs: ${report.abis}")
            appendLine("RAM: ${report.availRamMb} MB free / ${report.totalRamMb} MB total")
            appendLine("Build ID: ${report.buildId}")
            appendLine("Security Patch: ${report.securityPatch}")
            appendLine("Display: ${report.displayResolution} · ${report.displayDpi} DPI · ${report.refreshRateHz} Hz")
            appendLine()
            appendLine("Native Sample Rate: ${report.sampleRateHz} Hz")
            appendLine("Buffer: ${report.framesPerBuffer} frames (~${"%.1f".format(report.estBufferLatencyMs)} ms)")
            appendLine("Echo Canceler (AEC): ${if (caps.echoCancelerAvailable) "Supported ✓" else "Unavailable"}")
            appendLine("Noise Suppressor (NS): ${if (caps.noiseSuppressorAvailable) "Supported ✓" else "Unavailable"}")
            appendLine("Auto Gain Control (AGC): ${if (caps.autoGainControlAvailable) "Supported ✓" else "Unavailable"}")
            appendLine("Hardware EQ: ${if (caps.equalizerAvailable) "${caps.eqBandCount} bands (${caps.eqRangeDb})" else "Unavailable"}")
            appendLine("Outputs: ${report.connectedOutputs.joinToString(", ").ifBlank { "Default" }}")
            appendLine()
            append("Tip for this device: ${report.oemGuidance}")
        }
        findViewById<TextView>(R.id.tv_all_variants).text = report.allVariantTips.joinToString("\n\n") { (oem, tip) ->
            "• $oem\n  $tip"
        }
        findViewById<TextView>(R.id.tv_eq_status).text = if (caps.equalizerAvailable) {
            "Hardware EQ: ${caps.eqBandCount} bands (${caps.eqRangeDb})"
        } else {
            "System EQ unavailable on this device"
        }
    }

    override fun onDestroy() {
        pendingRoomAction = null
        stopHeroAnimations()
        SonicState.removeListener(stateListener)
        probeEngine.stop()
        super.onDestroy()
    }
}
