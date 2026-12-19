package com.sonicedge.voice.audio

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import com.sonicedge.voice.MainActivity
import com.sonicedge.voice.R

class SonicAudioService : Service() {

    companion object {
        const val CHANNEL_ID = "sonic_edge_voice_channel"
        const val NOTIF_ID = 1001
        const val ACTION_START = "com.sonicedge.voice.ACTION_START"
        const val ACTION_STOP = "com.sonicedge.voice.ACTION_STOP"
        const val ACTION_APPLY = "com.sonicedge.voice.ACTION_APPLY"
        const val ACTION_TEST_TONE = "com.sonicedge.voice.ACTION_TEST_TONE"
    }

    private lateinit var engine: SonicAudioEngine
    private var lastAppliedKey: String = ""

    private val stateListener: (SonicConfig) -> Unit = { cfg ->
        if (cfg.running) {
            val key = "${cfg.nsEnabled}|${cfg.aecEnabled}|${cfg.agcEnabled}|${cfg.bassDb}|${cfg.midDb}|${cfg.trebleDb}|${cfg.clarityPct}|${cfg.footstepClarityPct}"
            if (key != lastAppliedKey) {
                lastAppliedKey = key
                engine.applyLiveEffects()
                val clarityBoost = ((cfg.clarityPct - 50) / 15).coerceIn(-2, 3)
                val stepBoost = ((cfg.footstepClarityPct * 4) / 100).coerceIn(0, 4)
                engine.applyEqualizer(cfg.bassDb, cfg.midDb, (cfg.trebleDb + clarityBoost + stepBoost).coerceIn(-12, 12))
            }
        } else {
            lastAppliedKey = ""
        }
    }

    override fun onCreate() {
        super.onCreate()
        SonicState.loadPrefs(this)
        engine = SonicAudioEngine(this)
        createChannel()
        SonicState.addListener(stateListener)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                engine.stop()
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_APPLY -> {
                engine.applyLiveEffects()
                val cfg = SonicState.current
                val clarityBoost = ((cfg.clarityPct - 50) / 15).coerceIn(-2, 3)
                val stepBoost = ((cfg.footstepClarityPct * 4) / 100).coerceIn(0, 4)
                engine.applyEqualizer(cfg.bassDb, cfg.midDb, (cfg.trebleDb + clarityBoost + stepBoost).coerceIn(-12, 12))
            }
            ACTION_TEST_TONE -> {
                engine.playTestChime()
            }
            else -> {
                val notif = buildNotification()
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
                } else {
                    startForeground(NOTIF_ID, notif)
                }
                engine.startMicMonitor()
            }
        }
        return START_STICKY
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                getString(R.string.notif_channel_name),
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                setShowBadge(false)
            }
            val nm = getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(channel)
        }
    }

    private fun buildNotification(): Notification {
        val openIntent = Intent(this, MainActivity::class.java)
        val pi = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("SONIC EDGE Active")
            .setContentText("Gaming voice filters running (AEC + NS + EQ)")
            .setSmallIcon(R.drawable.ic_sonic_emblem)
            .setContentIntent(pi)
            .setOngoing(true)
            .setSilent(true)
            .build()
    }

    override fun onDestroy() {
        SonicState.removeListener(stateListener)
        engine.stop()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null
}
