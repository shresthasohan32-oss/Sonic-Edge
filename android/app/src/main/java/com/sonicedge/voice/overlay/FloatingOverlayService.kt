package com.sonicedge.voice.overlay

import android.app.Service
import android.content.Intent
import android.content.res.Configuration
import android.graphics.PixelFormat
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.view.Gravity
import android.view.LayoutInflater
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowManager
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.content.ContextCompat
import com.sonicedge.voice.R
import com.sonicedge.voice.audio.SonicConfig
import com.sonicedge.voice.audio.SonicState
import kotlin.math.abs

class FloatingOverlayService : Service() {

    companion object {
        const val ACTION_RESET_POS = "com.sonicedge.voice.OVERLAY_RESET_POS"
        const val ACTION_SNAP_CORNER = "com.sonicedge.voice.OVERLAY_SNAP_CORNER"
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private lateinit var windowManager: WindowManager
    private lateinit var overlayView: View
    private lateinit var layoutParams: WindowManager.LayoutParams
    private var handle: ImageButton? = null
    private var expandedPanel: LinearLayout? = null
    private var btnMute: TextView? = null
    private var btnNs: TextView? = null
    private var btnAec: TextView? = null
    private var isExpanded = false

    private val prefs by lazy { getSharedPreferences("sonic_edge_overlay", MODE_PRIVATE) }

    private val stateListener: (SonicConfig) -> Unit = { cfg ->
        mainHandler.post { renderState(cfg) }
    }

    override fun onCreate() {
        super.onCreate()
        SonicState.loadPrefs(this)
        windowManager = getSystemService(WINDOW_SERVICE) as WindowManager
        val touchSlop = ViewConfiguration.get(this).scaledTouchSlop
        overlayView = LayoutInflater.from(this).inflate(R.layout.view_floating_overlay, null)
        handle = overlayView.findViewById(R.id.btn_overlay_handle)
        expandedPanel = overlayView.findViewById(R.id.overlay_expanded_panel)
        btnMute = overlayView.findViewById(R.id.btn_overlay_mute)
        btnNs = overlayView.findViewById(R.id.btn_overlay_ns)
        btnAec = overlayView.findViewById(R.id.btn_overlay_aec)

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
            y = prefs.getInt("overlay_y", 220)
        }

        var initialX = 0
        var initialY = 0
        var downRawX = 0f
        var downRawY = 0f
        var dragged = false

        handle?.setOnTouchListener { _, event ->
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
                    if (!SonicState.current.overlayLocked && (abs(dx) > touchSlop || abs(dy) > touchSlop)) {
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

        btnMute?.setOnClickListener {
            SonicState.update { it.copy(muted = !it.muted) }
        }

        btnNs?.setOnClickListener {
            SonicState.update(this, persist = true) { it.copy(nsEnabled = !it.nsEnabled) }
        }

        btnAec?.setOnClickListener {
            SonicState.update(this, persist = true) { it.copy(aecEnabled = !it.aecEnabled) }
        }

        overlayView.findViewById<TextView>(R.id.btn_overlay_close)?.setOnClickListener {
            stopSelf()
        }

        windowManager.addView(overlayView, layoutParams)
        SonicState.update { it.copy(overlayActive = true) }
        SonicState.addListener(stateListener)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (::overlayView.isInitialized) {
            when (intent?.action) {
                ACTION_RESET_POS -> {
                    layoutParams.x = 24
                    layoutParams.y = 220
                    prefs.edit().putInt("overlay_x", 24).putInt("overlay_y", 220).apply()
                    windowManager.updateViewLayout(overlayView, layoutParams)
                }
                ACTION_SNAP_CORNER -> {
                    val corner = intent.getStringExtra("corner") ?: SonicState.current.overlayCorner
                    val dm = resources.displayMetrics
                    val margin = (14 * dm.density).toInt()
                    val sizePx = (SonicState.current.overlaySizeDp * dm.density).toInt()
                    val targetX = if (corner.endsWith("right")) (dm.widthPixels - sizePx - margin).coerceAtLeast(margin) else margin
                    val targetY = if (corner.startsWith("bottom")) (dm.heightPixels - sizePx - margin * 5).coerceAtLeast(margin) else (margin * 5)
                    layoutParams.x = targetX
                    layoutParams.y = targetY
                    prefs.edit().putInt("overlay_x", targetX).putInt("overlay_y", targetY).apply()
                    windowManager.updateViewLayout(overlayView, layoutParams)
                }
            }
        }
        return START_STICKY
    }

    private var lastRenderKey: String = ""

    private fun renderState(cfg: SonicConfig) {
        if (!::overlayView.isInitialized) return
        val key = "${cfg.muted}|${cfg.nsEnabled}|${cfg.aecEnabled}|${cfg.overlaySizeDp}|${cfg.overlayAlphaPct}|${cfg.overlayAutoHide}|${cfg.overlayLocked}"
        if (key == lastRenderKey) return
        lastRenderKey = key

        val density = resources.displayMetrics.density
        val sizePx = (cfg.overlaySizeDp * density).toInt()
        handle?.layoutParams = handle?.layoutParams?.apply {
            width = sizePx
            height = sizePx
        }
        handle?.setBackgroundResource(
            if (cfg.muted) R.drawable.bg_overlay_ring_muted else R.drawable.bg_overlay_ring
        )
        val baseAlpha = (cfg.overlayAlphaPct / 100f).coerceIn(0.4f, 1f)
        overlayView.alpha = if (cfg.overlayAutoHide && !isExpanded) (baseAlpha * 0.55f).coerceAtLeast(0.28f) else baseAlpha

        btnMute?.apply {
            text = if (cfg.muted) "MUTED" else "MIC"
            setBackgroundResource(if (cfg.muted) R.drawable.bg_btn_danger else R.drawable.bg_btn_cyan)
            setTextColor(
                ContextCompat.getColor(
                    context,
                    if (cfg.muted) R.color.se_red else R.color.se_cyan_dark
                )
            )
        }

        btnNs?.apply {
            setBackgroundResource(if (cfg.nsEnabled) R.drawable.bg_btn_cyan else R.drawable.bg_btn_dark)
            setTextColor(
                ContextCompat.getColor(
                    context,
                    if (cfg.nsEnabled) R.color.se_cyan_dark else R.color.se_muted
                )
            )
        }

        btnAec?.apply {
            setBackgroundResource(if (cfg.aecEnabled) R.drawable.bg_btn_cyan else R.drawable.bg_btn_dark)
            setTextColor(
                ContextCompat.getColor(
                    context,
                    if (cfg.aecEnabled) R.color.se_cyan_dark else R.color.se_muted
                )
            )
        }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        val dm = resources.displayMetrics
        layoutParams.x = layoutParams.x.coerceIn(0, (dm.widthPixels - 96).coerceAtLeast(0))
        layoutParams.y = layoutParams.y.coerceIn(0, (dm.heightPixels - 96).coerceAtLeast(0))
        windowManager.updateViewLayout(overlayView, layoutParams)
    }

    override fun onDestroy() {
        SonicState.removeListener(stateListener)
        SonicState.update { it.copy(overlayActive = false) }
        if (::overlayView.isInitialized) {
            runCatching { windowManager.removeView(overlayView) }
        }
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null
}
