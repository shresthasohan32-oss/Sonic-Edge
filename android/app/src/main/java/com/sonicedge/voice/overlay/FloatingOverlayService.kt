package com.sonicedge.voice.overlay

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
