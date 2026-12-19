package com.sonicedge.voice.audio

import android.content.Context
import java.util.concurrent.CopyOnWriteArraySet
import kotlin.random.Random

data class SquadMember(
    val name: String,
    val role: String,
    val muted: Boolean = false
)

data class SonicConfig(
    val running: Boolean = false,
    val muted: Boolean = false,
    val pttEnabled: Boolean = false,
    val pttHeld: Boolean = false,
    val nsEnabled: Boolean = true,
    val aecEnabled: Boolean = true,
    val agcEnabled: Boolean = true,
    val clarityPct: Int = 65,
    val bassDb: Int = -2,
    val midDb: Int = 3,
    val trebleDb: Int = 4,
    val gateThresholdDb: Int = -42,
    val presetId: String = "tournament",
    val fxEnabled: Boolean = true,
    val overlayActive: Boolean = false,
    val overlaySizeDp: Int = 44,
    val overlayAlphaPct: Int = 95,
    val callsign: String = "Player",
    val teamCode: String = "SE492X",
    val members: List<SquadMember> = emptyList(),
    val levelDb: Double = -60.0,
    val speaking: Boolean = false,
    val lastError: String? = null
)

object SonicState {
    private const val PREFS = "sonic_edge_prefs"
    private const val CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
    private val listeners = CopyOnWriteArraySet<(SonicConfig) -> Unit>()

    @Volatile
    var current: SonicConfig = SonicConfig()
        private set

    fun generateTeamCode(): String {
        val sb = StringBuilder(6)
        repeat(6) {
            sb.append(CODE_ALPHABET[Random.nextInt(CODE_ALPHABET.length)])
        }
        return sb.toString()
    }

    private fun encodeMembers(list: List<SquadMember>): String {
        return list.joinToString("\n") { m ->
            val safeName = m.name.replace("|", " ").replace("\n", " ").trim()
            val safeRole = m.role.replace("|", " ").replace("\n", " ").trim()
            "$safeName|$safeRole|${if (m.muted) 1 else 0}"
        }
    }

    private fun decodeMembers(raw: String): List<SquadMember> {
        if (raw.isBlank()) return emptyList()
        return raw.lines().mapNotNull { line ->
            val parts = line.split("|")
            if (parts.size < 2 || parts[0].isBlank()) return@mapNotNull null
            SquadMember(
                name = parts[0],
                role = parts[1].ifBlank { "Member" },
                muted = parts.getOrNull(2) == "1"
            )
        }
    }

    fun loadPrefs(context: Context) {
        val p = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val savedCode = p.getString("team_code", "") ?: ""
        val code = if (savedCode.length >= 4) savedCode else generateTeamCode()
        val rawMembers = p.getString("team_members", "") ?: ""
        val members = decodeMembers(rawMembers)
        current = current.copy(
            nsEnabled = p.getBoolean("ns", true),
            aecEnabled = p.getBoolean("aec", true),
            agcEnabled = p.getBoolean("agc", true),
            clarityPct = p.getInt("clarity", 65).coerceIn(0, 100),
            bassDb = p.getInt("bass", -2).coerceIn(-12, 12),
            midDb = p.getInt("mid", 3).coerceIn(-12, 12),
            trebleDb = p.getInt("treble", 4).coerceIn(-12, 12),
            gateThresholdDb = p.getInt("gate", -42).coerceIn(-60, -20),
            presetId = p.getString("preset", "tournament") ?: "tournament",
            fxEnabled = p.getBoolean("fx", true),
            overlaySizeDp = p.getInt("ov_size", 44).coerceIn(34, 62),
            overlayAlphaPct = p.getInt("ov_alpha", 95).coerceIn(40, 100),
            callsign = p.getString("callsign", "Player") ?: "Player",
            teamCode = code,
            members = members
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
                .putInt("clarity", next.clarityPct)
                .putInt("bass", next.bassDb)
                .putInt("mid", next.midDb)
                .putInt("treble", next.trebleDb)
                .putInt("gate", next.gateThresholdDb)
                .putString("preset", next.presetId)
                .putBoolean("fx", next.fxEnabled)
                .putInt("ov_size", next.overlaySizeDp)
                .putInt("ov_alpha", next.overlayAlphaPct)
                .putString("callsign", next.callsign)
                .putString("team_code", next.teamCode)
                .putString("team_members", encodeMembers(next.members))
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
