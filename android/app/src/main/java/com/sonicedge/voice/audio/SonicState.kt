package com.sonicedge.voice.audio

import android.content.Context
import java.util.concurrent.CopyOnWriteArraySet

data class SonicConfig(
    val running: Boolean = false,
    val muted: Boolean = false,
    val nsEnabled: Boolean = true,
    val aecEnabled: Boolean = true,
    val agcEnabled: Boolean = true,
    val bassDb: Int = -2,
    val midDb: Int = 3,
    val trebleDb: Int = 4,
    val gateThresholdDb: Int = -42,
    val presetId: String = "tournament",
    val fxEnabled: Boolean = true,
    val overlayActive: Boolean = false,
    val overlaySizeDp: Int = 44,
    val overlayAlphaPct: Int = 95,
    val levelDb: Double = -60.0,
    val speaking: Boolean = false,
    val lastError: String? = null
)

object SonicState {
    private const val PREFS = "sonic_edge_prefs"
    private val listeners = CopyOnWriteArraySet<(SonicConfig) -> Unit>()

    @Volatile
    var current: SonicConfig = SonicConfig()
        private set

    fun loadPrefs(context: Context) {
        val p = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        current = current.copy(
            nsEnabled = p.getBoolean("ns", true),
            aecEnabled = p.getBoolean("aec", true),
            agcEnabled = p.getBoolean("agc", true),
            bassDb = p.getInt("bass", -2).coerceIn(-12, 12),
            midDb = p.getInt("mid", 3).coerceIn(-12, 12),
            trebleDb = p.getInt("treble", 4).coerceIn(-12, 12),
            gateThresholdDb = p.getInt("gate", -42).coerceIn(-60, -20),
            presetId = p.getString("preset", "tournament") ?: "tournament",
            fxEnabled = p.getBoolean("fx", true),
            overlaySizeDp = p.getInt("ov_size", 44).coerceIn(34, 62),
            overlayAlphaPct = p.getInt("ov_alpha", 95).coerceIn(40, 100)
        )
    }

    fun update(context: Context? = null, persist: Boolean = false, transform: (SonicConfig) -> SonicConfig) {
        val next = transform(current)
        current = next
        if (persist && context != null) {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putBoolean("ns", next.nsEnabled)
                .putBoolean("aec", next.aecEnabled)
                .putBoolean("agc", next.agcEnabled)
                .putInt("bass", next.bassDb)
                .putInt("mid", next.midDb)
                .putInt("treble", next.trebleDb)
                .putInt("gate", next.gateThresholdDb)
                .putString("preset", next.presetId)
                .putBoolean("fx", next.fxEnabled)
                .putInt("ov_size", next.overlaySizeDp)
                .putInt("ov_alpha", next.overlayAlphaPct)
                .apply()
        }
        for (l in listeners) {
            l(next)
        }
    }

    fun addListener(listener: (SonicConfig) -> Unit) {
        listeners.add(listener)
        listener(current)
    }

    fun removeListener(listener: (SonicConfig) -> Unit) {
        listeners.remove(listener)
    }
}
