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

class MainActivity : AppCompatActivity() {

    private val mainHandler = Handler(Looper.getMainLooper())
    private lateinit var probeEngine: SonicAudioEngine
    private var suppressControls = false
    private var selectedRole = "IGL"
    private var lastRosterSignature = ""
    private var heroAnimSet: AnimatorSet? = null
    private var sweepAnimator: ObjectAnimator? = null
    private var fxCurrentlyRunning = false

    private lateinit var ivHeroBg: ImageView
    private lateinit var vEnergySweep: View
    private lateinit var tvHeaderStatus: TextView
    private lateinit var btnFxToggle: TextView

    // Team views
    private lateinit var tvTeamCode: TextView
    private lateinit var etCallsign: EditText
    private lateinit var etMemberName: EditText
    private lateinit var tvRosterCount: TextView
    private lateinit var rosterContainer: LinearLayout

    // Voice views
    private lateinit var tvStatus: TextView
    private lateinit var tvLevel: TextView
    private lateinit var tvSpeakingBadge: TextView
    private lateinit var pbLevel: ProgressBar
    private lateinit var btnToggleMic: TextView
    private lateinit var btnQuickMute: TextView
    private lateinit var btnPttMode: TextView
    private lateinit var btnPttHold: TextView
    private lateinit var btnQuickOverlay: TextView
    private lateinit var tvPresetDesc: TextView
    private lateinit var swNs: Switch
    private lateinit var swAec: Switch
    private lateinit var swAgc: Switch
    private lateinit var sbClarity: SeekBar
    private lateinit var tvClarityVal: TextView

    // Audio views
    private lateinit var sbBass: SeekBar
    private lateinit var sbMid: SeekBar
    private lateinit var sbTreble: SeekBar
    private lateinit var sbGate: SeekBar
    private lateinit var tvBassVal: TextView
    private lateinit var tvMidVal: TextView
    private lateinit var tvTrebleVal: TextView
    private lateinit var tvGateVal: TextView

    // Overlay views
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

    private val roleViews by lazy {
        mapOf(
            "IGL" to findViewById<TextView>(R.id.role_igl),
            "Rusher" to findViewById<TextView>(R.id.role_rusher),
            "Sniper" to findViewById<TextView>(R.id.role_sniper),
            "Support" to findViewById<TextView>(R.id.role_support)
        )
    }

    private val stateListener: (SonicConfig) -> Unit = { cfg ->
        mainHandler.post { renderState(cfg) }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        SonicState.loadPrefs(this)
        setContentView(R.layout.activity_main)

        applySafeAreaInsets()
        probeEngine = SonicAudioEngine(this)
        bindViews()
        setupTabs()
        setupTeamControls()
        setupControls()
        populateDeviceReport()

        etCallsign.setText(SonicState.current.callsign)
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

    /**
     * Pad header for notch/punch-hole status bar and bottom bar for Android gesture pill
     * so placement stays comfortable on every Android phone (including Android 15 edge-to-edge).
     */
    private fun applySafeAreaInsets() {
        val root = findViewById<View>(R.id.root_frame)
        val header = findViewById<View>(R.id.top_header)
        val bottomNav = findViewById<View>(R.id.bottom_nav)
        val dp = resources.displayMetrics.density

        val baseTop = (12 * dp).toInt()
        val baseBottom = (10 * dp).toInt()
        val side = (16 * dp).toInt()

        ViewCompat.setOnApplyWindowInsetsListener(root) { _, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            header.setPadding(side, baseTop + bars.top, side, baseBottom)
            bottomNav.setPadding(0, 0, 0, bars.bottom)
            insets
        }
    }

    private fun bindViews() {
        ivHeroBg = findViewById(R.id.iv_hero_bg)
        vEnergySweep = findViewById(R.id.v_energy_sweep)
        tvHeaderStatus = findViewById(R.id.tv_header_status)
        btnFxToggle = findViewById(R.id.btn_fx_toggle)

        tvTeamCode = findViewById(R.id.tv_team_code)
        etCallsign = findViewById(R.id.et_callsign)
        etMemberName = findViewById(R.id.et_member_name)
        tvRosterCount = findViewById(R.id.tv_roster_count)
        rosterContainer = findViewById(R.id.roster_container)

        tvStatus = findViewById(R.id.tv_status)
        tvLevel = findViewById(R.id.tv_level)
        tvSpeakingBadge = findViewById(R.id.tv_speaking_badge)
        pbLevel = findViewById(R.id.pb_level)
        btnToggleMic = findViewById(R.id.btn_toggle_mic)
        btnQuickMute = findViewById(R.id.btn_quick_mute)
        btnPttMode = findViewById(R.id.btn_ptt_mode)
        btnPttHold = findViewById(R.id.btn_ptt_hold)
        btnQuickOverlay = findViewById(R.id.btn_quick_overlay)
        tvPresetDesc = findViewById(R.id.tv_preset_desc)
        swNs = findViewById(R.id.sw_ns)
        swAec = findViewById(R.id.sw_aec)
        swAgc = findViewById(R.id.sw_agc)
        sbClarity = findViewById(R.id.sb_clarity)
        tvClarityVal = findViewById(R.id.tv_clarity_val)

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
            findViewById<TextView>(R.id.nav_team) to findViewById<View>(R.id.tab_team),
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

    private fun setupTeamControls() {
        findViewById<TextView>(R.id.btn_new_code).setOnClickListener {
            val newCode = SonicState.generateTeamCode()
            SonicState.update(this, persist = true) { it.copy(teamCode = newCode) }
            Toast.makeText(this, "New squad code: $newCode", Toast.LENGTH_SHORT).show()
        }

        findViewById<TextView>(R.id.btn_copy_code).setOnClickListener {
            val code = SonicState.current.teamCode
            val cm = getSystemService(CLIPBOARD_SERVICE) as ClipboardManager
            cm.setPrimaryClip(ClipData.newPlainText("SONIC EDGE Squad Code", code))
            Toast.makeText(this, "Copied code $code", Toast.LENGTH_SHORT).show()
        }

        findViewById<TextView>(R.id.btn_share_invite).setOnClickListener {
            val cfg = SonicState.current
            val shareText = "Join my SONIC EDGE squad! Code: ${cfg.teamCode} (Leader: ${cfg.callsign})"
            val send = Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                putExtra(Intent.EXTRA_TEXT, shareText)
            }
            startActivity(Intent.createChooser(send, "Share Squad Invite"))
        }

        findViewById<TextView>(R.id.btn_save_callsign).setOnClickListener {
            val name = etCallsign.text.toString().trim().take(24).ifBlank { "Player" }
            SonicState.update(this, persist = true) { it.copy(callsign = name) }
            Toast.makeText(this, "Callsign saved: $name", Toast.LENGTH_SHORT).show()
        }

        roleViews.forEach { (role, view) ->
            view.setOnClickListener {
                selectedRole = role
                updateRoleButtons()
            }
        }

        findViewById<TextView>(R.id.btn_add_member).setOnClickListener {
            val name = etMemberName.text.toString().trim().take(20)
            if (name.isBlank()) {
                Toast.makeText(this, "Enter teammate name first", Toast.LENGTH_SHORT).show()
                return@setOnClickListener
            }
            if (SonicState.current.members.size >= 7) {
                Toast.makeText(this, "Max 8 squad players reached", Toast.LENGTH_SHORT).show()
                return@setOnClickListener
            }
            etMemberName.setText("")
            SonicState.update(this, persist = true) { cfg ->
                cfg.copy(members = cfg.members + SquadMember(name, selectedRole, false))
            }
        }
    }

    private fun updateRoleButtons() {
        roleViews.forEach { (role, view) ->
            val active = role == selectedRole
            view.setBackgroundResource(if (active) R.drawable.bg_btn_cyan else R.drawable.bg_btn_dark)
            view.setTextColor(
                ContextCompat.getColor(this, if (active) R.color.se_cyan_dark else R.color.se_text)
            )
        }
    }

    private fun renderRoster(cfg: SonicConfig) {
        val sig = "${cfg.callsign}|" + cfg.members.joinToString(",") { "${it.name}:${it.role}:${it.muted}" }
        if (sig == lastRosterSignature) return
        lastRosterSignature = sig

        val dp = resources.displayMetrics.density
        tvRosterCount.text = "${cfg.members.size + 1}/8 Players"
        rosterContainer.removeAllViews()

        // Leader (You)
        rosterContainer.addView(buildRosterRow("${cfg.callsign} (You)", "Leader", false, isSelf = true, index = -1, dp = dp))

        // Teammates
        cfg.members.forEachIndexed { idx, member ->
            rosterContainer.addView(buildRosterRow(member.name, member.role, member.muted, isSelf = false, index = idx, dp = dp))
        }
    }

    private fun buildRosterRow(
        name: String,
        role: String,
        muted: Boolean,
        isSelf: Boolean,
        index: Int,
        dp: Float
    ): View {
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundResource(R.drawable.bg_btn_dark)
            val padH = (12 * dp).toInt()
            val padV = (10 * dp).toInt()
            setPadding(padH, padV, padH, padV)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = (6 * dp).toInt()
            }
        }

        val info = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        info.addView(TextView(this).apply {
            text = name
            textSize = 13f
            setTextColor(ContextCompat.getColor(this@MainActivity, R.color.se_text))
            setTypeface(typeface, android.graphics.Typeface.BOLD)
        })
        info.addView(TextView(this).apply {
            text = if (muted) "$role · Muted" else role
            textSize = 11f
            setTextColor(
                ContextCompat.getColor(
                    this@MainActivity,
                    if (muted) R.color.se_red else R.color.se_cyan
                )
            )
        })
        row.addView(info)

        if (!isSelf && index >= 0) {
            val muteBtn = TextView(this).apply {
                text = if (muted) "UNMUTE" else "MUTE"
                textSize = 10f
                gravity = Gravity.CENTER
                setPadding((10 * dp).toInt(), (6 * dp).toInt(), (10 * dp).toInt(), (6 * dp).toInt())
                setBackgroundResource(if (muted) R.drawable.bg_btn_danger else R.drawable.bg_card)
                setTextColor(
                    ContextCompat.getColor(
                        this@MainActivity,
                        if (muted) R.color.se_red else R.color.se_text
                    )
                )
                setOnClickListener {
                    SonicState.update(this@MainActivity, persist = true) { cfg ->
                        cfg.copy(members = cfg.members.mapIndexed { i, m ->
                            if (i == index) m.copy(muted = !m.muted) else m
                        })
                    }
                }
            }
            row.addView(muteBtn)

            val delBtn = TextView(this).apply {
                text = "✕"
                textSize = 12f
                gravity = Gravity.CENTER
                setPadding((10 * dp).toInt(), (6 * dp).toInt(), (6 * dp).toInt(), (6 * dp).toInt())
                setTextColor(ContextCompat.getColor(this@MainActivity, R.color.se_muted))
                setOnClickListener {
                    SonicState.update(this@MainActivity, persist = true) { cfg ->
                        cfg.copy(members = cfg.members.filterIndexed { i, _ -> i != index })
                    }
                }
            }
            row.addView(delBtn)
        }
        return row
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
                startService(Intent(this, SonicAudioService::class.java).apply {
                    action = SonicAudioService.ACTION_STOP
                })
            }
        }

        btnQuickMute.setOnClickListener {
            SonicState.update { it.copy(muted = !it.muted) }
        }

        btnPttMode.setOnClickListener {
            SonicState.update { it.copy(pttEnabled = !it.pttEnabled, pttHeld = false) }
        }

        btnPttHold.setOnTouchListener { _, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    SonicState.update { it.copy(pttHeld = true) }
                    true
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    SonicState.update { it.copy(pttHeld = false) }
                    true
                }
                else -> false
            }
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
            if (!SonicState.current.overlayActive) startService(intent) else stopService(intent)
        }
        btnToggleOverlay.setOnClickListener(overlayClick)
        btnQuickOverlay.setOnClickListener(overlayClick)

        findViewById<TextView>(R.id.btn_reset_overlay_pos).setOnClickListener {
            if (SonicState.current.overlayActive) {
                startService(Intent(this, FloatingOverlayService::class.java).apply {
                    action = FloatingOverlayService.ACTION_RESET_POS
                })
            } else {
                getSharedPreferences("sonic_edge_overlay", MODE_PRIVATE).edit()
                    .putInt("overlay_x", 24)
                    .putInt("overlay_y", 220)
                    .apply()
            }
            Toast.makeText(this, "Overlay position reset", Toast.LENGTH_SHORT).show()
        }

        presetViews.forEach { (id, view) ->
            view.setOnClickListener { applyPreset(id) }
        }

        swNs.setOnCheckedChangeListener { _, checked ->
            if (!suppressControls) SonicState.update(this, persist = true) { it.copy(nsEnabled = checked) }
        }
        swAec.setOnCheckedChangeListener { _, checked ->
            if (!suppressControls) SonicState.update(this, persist = true) { it.copy(aecEnabled = checked) }
        }
        swAgc.setOnCheckedChangeListener { _, checked ->
            if (!suppressControls) SonicState.update(this, persist = true) { it.copy(agcEnabled = checked) }
        }

        sbClarity.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(sb: SeekBar?, progress: Int, fromUser: Boolean) {
                if (!fromUser || suppressControls) return
                SonicState.update(this@MainActivity, persist = true) { it.copy(clarityPct = progress) }
            }
            override fun onStartTrackingTouch(sb: SeekBar?) {}
            override fun onStopTrackingTouch(sb: SeekBar?) {}
        })

        // Quick EQ preset pills
        findViewById<TextView>(R.id.eq_comp).setOnClickListener {
            SonicState.update(this, persist = true) { it.copy(bassDb = -2, midDb = 3, trebleDb = 4, presetId = "tournament") }
        }
        findViewById<TextView>(R.id.eq_steps).setOnClickListener {
            SonicState.update(this, persist = true) { it.copy(bassDb = -4, midDb = 1, trebleDb = 6, presetId = "custom") }
        }
        findViewById<TextView>(R.id.eq_voice).setOnClickListener {
            SonicState.update(this, persist = true) { it.copy(bassDb = -4, midDb = 5, trebleDb = 2, presetId = "voice") }
        }
        findViewById<TextView>(R.id.eq_flat).setOnClickListener {
            SonicState.update(this, persist = true) { it.copy(bassDb = 0, midDb = 0, trebleDb = 0, presetId = "balanced") }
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
                SonicState.update(this@MainActivity, persist = true) { it.copy(gateThresholdDb = -60 + progress) }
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

    private fun startHeroAnimations() {
        if (fxCurrentlyRunning) return
        fxCurrentlyRunning = true
        vEnergySweep.visibility = View.VISIBLE

        val scaleX = ObjectAnimator.ofFloat(ivHeroBg, View.SCALE_X, 1.04f, 1.16f).apply {
            duration = 9500L
            repeatMode = ValueAnimator.REVERSE
            repeatCount = ValueAnimator.INFINITE
            interpolator = AccelerateDecelerateInterpolator()
        }
        val scaleY = ObjectAnimator.ofFloat(ivHeroBg, View.SCALE_Y, 1.04f, 1.16f).apply {
            duration = 9500L
            repeatMode = ValueAnimator.REVERSE
            repeatCount = ValueAnimator.INFINITE
            interpolator = AccelerateDecelerateInterpolator()
        }
        val panX = ObjectAnimator.ofFloat(ivHeroBg, View.TRANSLATION_X, -24f, 24f).apply {
            duration = 12000L
            repeatMode = ValueAnimator.REVERSE
            repeatCount = ValueAnimator.INFINITE
            interpolator = AccelerateDecelerateInterpolator()
        }
        heroAnimSet = AnimatorSet().apply {
            playTogether(scaleX, scaleY, panX)
            start()
        }

        val screenW = resources.displayMetrics.widthPixels.toFloat().coerceAtLeast(720f)
        sweepAnimator = ObjectAnimator.ofFloat(vEnergySweep, View.TRANSLATION_X, -320f, screenW + 320f).apply {
            duration = 5600L
            repeatMode = ValueAnimator.RESTART
            repeatCount = ValueAnimator.INFINITE
            interpolator = LinearInterpolator()
            start()
        }
    }

    private fun stopHeroAnimations() {
        fxCurrentlyRunning = false
        heroAnimSet?.cancel()
        heroAnimSet = null
        sweepAnimator?.cancel()
        sweepAnimator = null
        ivHeroBg.scaleX = 1.03f
        ivHeroBg.scaleY = 1.03f
        ivHeroBg.translationX = 0f
        vEnergySweep.visibility = View.GONE
    }

    private fun applyPreset(id: String) {
        SonicState.update(this, persist = true) { cfg ->
            when (id) {
                "tournament" -> cfg.copy(presetId = id, nsEnabled = true, aecEnabled = true, agcEnabled = true, clarityPct = 80, bassDb = -2, midDb = 3, trebleDb = 4, gateThresholdDb = -40)
                "headphone" -> cfg.copy(presetId = id, nsEnabled = true, aecEnabled = false, agcEnabled = true, clarityPct = 65, bassDb = 2, midDb = 2, trebleDb = 3, gateThresholdDb = -45)
                "lowcpu" -> cfg.copy(presetId = id, nsEnabled = true, aecEnabled = false, agcEnabled = false, clarityPct = 50, bassDb = 0, midDb = 0, trebleDb = 0, gateThresholdDb = -38)
                "voice" -> cfg.copy(presetId = id, nsEnabled = true, aecEnabled = true, agcEnabled = true, clarityPct = 90, bassDb = -4, midDb = 5, trebleDb = 2, gateThresholdDb = -36)
                else -> cfg.copy(presetId = "balanced", nsEnabled = true, aecEnabled = true, agcEnabled = true, clarityPct = 55, bassDb = 0, midDb = 0, trebleDb = 0, gateThresholdDb = -44)
            }
        }
    }

    private fun renderState(cfg: SonicConfig) {
        suppressControls = true
        try {
            // Animated Anime Hero Backdrop toggle
            btnFxToggle.text = if (cfg.fxEnabled) "FX ON" else "FX OFF"
            btnFxToggle.setTextColor(
                ContextCompat.getColor(this, if (cfg.fxEnabled) R.color.se_cyan else R.color.se_muted)
            )
            if (cfg.fxEnabled) startHeroAnimations() else stopHeroAnimations()

            // Team
            tvTeamCode.text = cfg.teamCode
            renderRoster(cfg)

            // Header & Mic status
            val effectiveMuted = cfg.muted || (cfg.pttEnabled && !cfg.pttHeld)
            tvHeaderStatus.text = when {
                cfg.lastError != null -> "Error · Tap Start"
                cfg.running && effectiveMuted -> if (cfg.pttEnabled) "v2.1 · Push-to-Talk" else "v2.1 · MUTED"
                cfg.running -> "v2.1 · Mic Live (AEC/NS/EQ)"
                else -> "v2.1 · Native DSP Ready"
            }

            tvStatus.text = when {
                cfg.lastError != null -> cfg.lastError
                cfg.running && cfg.muted -> "Microphone Muted"
                cfg.running && cfg.pttEnabled && !cfg.pttHeld -> "PTT Standby · Hold to Talk"
                cfg.running -> "Voice Engine Active"
                else -> "Mic Standby · Ready"
            }
            tvStatus.setTextColor(
                ContextCompat.getColor(
                    this,
                    when {
                        cfg.lastError != null || cfg.muted -> R.color.se_red
                        cfg.running && (!cfg.pttEnabled || cfg.pttHeld) -> R.color.se_green
                        else -> R.color.se_cyan
                    }
                )
            )

            val gateText = when {
                !cfg.running -> "Standby"
                cfg.muted -> "Muted"
                cfg.pttEnabled && !cfg.pttHeld -> "PTT Closed"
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
            btnToggleMic.setBackgroundResource(if (cfg.running) R.drawable.bg_btn_danger else R.drawable.bg_btn_cyan)
            btnToggleMic.setTextColor(ContextCompat.getColor(this, if (cfg.running) R.color.se_red else R.color.se_cyan_dark))

            btnQuickMute.text = if (cfg.muted) "UNMUTE" else "MUTE"
            btnQuickMute.setBackgroundResource(if (cfg.muted) R.drawable.bg_btn_danger else R.drawable.bg_btn_dark)
            btnQuickMute.setTextColor(ContextCompat.getColor(this, if (cfg.muted) R.color.se_red else R.color.se_text))

            btnPttMode.text = if (cfg.pttEnabled) "PTT MODE ON" else "OPEN MIC"
            btnPttMode.setBackgroundResource(if (cfg.pttEnabled) R.drawable.bg_btn_cyan else R.drawable.bg_btn_dark)
            btnPttMode.setTextColor(ContextCompat.getColor(this, if (cfg.pttEnabled) R.color.se_cyan_dark else R.color.se_text))
            btnPttHold.visibility = if (cfg.pttEnabled) View.VISIBLE else View.GONE
            btnPttHold.setBackgroundResource(if (cfg.pttHeld) R.drawable.bg_btn_cyan else R.drawable.bg_btn_dark)
            btnPttHold.setTextColor(ContextCompat.getColor(this, if (cfg.pttHeld) R.color.se_cyan_dark else R.color.se_cyan))

            // Presets
            presetViews.forEach { (id, view) ->
                val active = id == cfg.presetId
                view.setBackgroundResource(if (active) R.drawable.bg_btn_cyan else R.drawable.bg_btn_dark)
                view.setTextColor(ContextCompat.getColor(this, if (active) R.color.se_cyan_dark else R.color.se_text))
            }
            tvPresetDesc.text = when (cfg.presetId) {
                "tournament" -> "Max noise cancel, echo reduction & footstep treble clarity."
                "headphone" -> "Warm punchy headset curve with echo cancel relaxed."
                "lowcpu" -> "Minimal DSP load for peak FPS & cool battery."
                "voice" -> "Boosts teammate speech frequencies, cuts rumble."
                "balanced" -> "Flat neutral EQ with standard mic cleanup."
                else -> "Custom tuned EQ & filter settings saved."
            }

            // Filters & EQ
            swNs.isChecked = cfg.nsEnabled
            swAec.isChecked = cfg.aecEnabled
            swAgc.isChecked = cfg.agcEnabled
            sbClarity.progress = cfg.clarityPct.coerceIn(0, 100)
            tvClarityVal.text = "${cfg.clarityPct}%"

            sbBass.progress = (cfg.bassDb + 12).coerceIn(0, 24)
            sbMid.progress = (cfg.midDb + 12).coerceIn(0, 24)
            sbTreble.progress = (cfg.trebleDb + 12).coerceIn(0, 24)
            sbGate.progress = (cfg.gateThresholdDb + 60).coerceIn(0, 40)

            tvBassVal.text = formatDb(cfg.bassDb)
            tvMidVal.text = formatDb(cfg.midDb)
            tvTrebleVal.text = formatDb(cfg.trebleDb)
            tvGateVal.text = "${cfg.gateThresholdDb} dB"

            // Overlay
            btnToggleOverlay.text = if (cfg.overlayActive) "HIDE FLOATING OVERLAY" else "LAUNCH FLOATING OVERLAY"
            btnToggleOverlay.setBackgroundResource(if (cfg.overlayActive) R.drawable.bg_btn_danger else R.drawable.bg_btn_cyan)
            btnToggleOverlay.setTextColor(ContextCompat.getColor(this, if (cfg.overlayActive) R.color.se_red else R.color.se_cyan_dark))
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
        stopHeroAnimations()
        SonicState.removeListener(stateListener)
        probeEngine.stop()
        super.onDestroy()
    }
}
