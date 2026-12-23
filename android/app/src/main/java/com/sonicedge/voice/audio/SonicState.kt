package com.sonicedge.voice.audio

import android.content.Context
import java.util.concurrent.CopyOnWriteArraySet
import kotlin.random.Random

data class SquadMember(
    val name: String,
    val role: String,
    val muted: Boolean = false
)

data class LiveSquadPeer(
    val id: String,
    val displayName: String,
    val role: String = "IGL",
    val isHost: Boolean = false,
    val client: String = "web",
    val muted: Boolean = false,
    val deafened: Boolean = false,
    val speaking: Boolean = false
)

data class SonicConfig(
    val running: Boolean = false,
    val muted: Boolean = false,
    val deafened: Boolean = false,
    val pttEnabled: Boolean = false,
    val pttHeld: Boolean = false,
    val nsEnabled: Boolean = true,
    val aecEnabled: Boolean = true,
    val agcEnabled: Boolean = true,
    val clarityPct: Int = 65,
    val micBoostDb: Int = 0,
    val limiterEnabled: Boolean = true,
    val highPassHz: Int = 110,
    val monitorEnabled: Boolean = false,
    val voiceChanger: String = "normal",
    val footstepClarityPct: Int = 65,
    val balancePct: Int = 0, // -100 Left to +100 Right
    val stereoWidthPct: Int = 100, // 0 to 150
    val outputGainDb: Int = 0, // -6 to +3 dB
    val bassDb: Int = -2,
    val midDb: Int = 3,
    val trebleDb: Int = 4,
    val gateThresholdDb: Int = -42,
    val presetId: String = "tournament",
    val fxEnabled: Boolean = true,
    val sceneIndex: Int = -1, // -1 Auto cycle, 0 Wolf, 1 Sniper, 2 Hero
    val overlayActive: Boolean = false,
    val overlaySizeDp: Int = 44,
    val overlayAlphaPct: Int = 95,
    val overlayCorner: String = "top-left", // top-left | top-right | bottom-left | bottom-right
    val overlayLocked: Boolean = false,
    val overlayAutoHide: Boolean = false,
    val language: String = "en",
    val callsign: String = "Player",
    val role: String = "IGL",
    val teamCode: String = "SE492X",
    val serverUrl: String = "https://ais-pre-63ekfcbmvculm7wruokflu-707083037206.asia-east1.run.app",
    val roomConnected: Boolean = false,
    val isHost: Boolean = false,
    val roomStatus: String = "disconnected", // disconnected | connecting | connected | reconnecting | error
    val roomNotice: String = "",
    val livePeers: List<LiveSquadPeer> = emptyList(),
    val recentCodes: List<String> = emptyList(),
    val members: List<SquadMember> = emptyList(),
    val levelDb: Double = -60.0,
    val speaking: Boolean = false,
    val limiterActive: Boolean = false,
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
        val recentRaw = p.getString("recent_codes", "") ?: ""
        val recent = recentRaw.split(",").map { it.trim().uppercase() }.filter { it.length >= 4 }.take(6)
        val members = decodeMembers(p.getString("team_members", "") ?: "")
        current = current.copy(
            nsEnabled = p.getBoolean("ns", true),
            aecEnabled = p.getBoolean("aec", true),
            agcEnabled = p.getBoolean("agc", true),
            clarityPct = p.getInt("clarity", 65).coerceIn(0, 100),
            micBoostDb = p.getInt("mic_boost", 0).coerceIn(0, 18),
            limiterEnabled = p.getBoolean("limiter", true),
            highPassHz = p.getInt("hp_hz", 110).coerceIn(40, 250),
            monitorEnabled = false, // Always start OFF to prevent speaker feedback
            voiceChanger = p.getString("voice_fx", "normal") ?: "normal",
            footstepClarityPct = p.getInt("footstep", 65).coerceIn(0, 100),
            balancePct = p.getInt("balance", 0).coerceIn(-100, 100),
            stereoWidthPct = p.getInt("width", 100).coerceIn(0, 150),
            outputGainDb = p.getInt("out_gain", 0).coerceIn(-6, 3),
            bassDb = p.getInt("bass", -2).coerceIn(-12, 12),
            midDb = p.getInt("mid", 3).coerceIn(-12, 12),
            trebleDb = p.getInt("treble", 4).coerceIn(-12, 12),
            gateThresholdDb = p.getInt("gate", -42).coerceIn(-60, -20),
            presetId = p.getString("preset", "tournament") ?: "tournament",
            fxEnabled = p.getBoolean("fx", true),
            sceneIndex = p.getInt("scene_idx", -1).coerceIn(-1, 2),
            overlaySizeDp = p.getInt("ov_size", 44).coerceIn(34, 62),
            overlayAlphaPct = p.getInt("ov_alpha", 95).coerceIn(40, 100),
            overlayCorner = p.getString("ov_corner", "top-left") ?: "top-left",
            overlayLocked = p.getBoolean("ov_locked", false),
            overlayAutoHide = p.getBoolean("ov_autohide", false),
            language = p.getString("lang", "en") ?: "en",
            callsign = p.getString("callsign", "Player") ?: "Player",
            role = p.getString("role", "IGL") ?: "IGL",
            teamCode = code,
            serverUrl = p.getString("server_url", current.serverUrl)?.ifBlank { current.serverUrl } ?: current.serverUrl,
            recentCodes = recent,
            members = members
        )
    }

    fun resetPrefs(context: Context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().apply()
        val keptRunning = current.running
        val keptOverlay = current.overlayActive
        current = SonicConfig(
            running = keptRunning,
            overlayActive = keptOverlay,
            teamCode = generateTeamCode()
        )
        for (l in listeners) {
            l(current)
        }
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
                .putInt("mic_boost", next.micBoostDb)
                .putBoolean("limiter", next.limiterEnabled)
                .putInt("hp_hz", next.highPassHz)
                .putString("voice_fx", next.voiceChanger)
                .putInt("footstep", next.footstepClarityPct)
                .putInt("balance", next.balancePct)
                .putInt("width", next.stereoWidthPct)
                .putInt("out_gain", next.outputGainDb)
                .putInt("bass", next.bassDb)
                .putInt("mid", next.midDb)
                .putInt("treble", next.trebleDb)
                .putInt("gate", next.gateThresholdDb)
                .putString("preset", next.presetId)
                .putBoolean("fx", next.fxEnabled)
                .putInt("scene_idx", next.sceneIndex)
                .putInt("ov_size", next.overlaySizeDp)
                .putInt("ov_alpha", next.overlayAlphaPct)
                .putString("ov_corner", next.overlayCorner)
                .putBoolean("ov_locked", next.overlayLocked)
                .putBoolean("ov_autohide", next.overlayAutoHide)
                .putString("lang", next.language)
                .putString("callsign", next.callsign)
                .putString("role", next.role)
                .putString("team_code", next.teamCode)
                .putString("server_url", next.serverUrl)
                .putString("recent_codes", next.recentCodes.take(6).joinToString(","))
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
