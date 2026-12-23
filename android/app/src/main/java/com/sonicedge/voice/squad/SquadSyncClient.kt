package com.sonicedge.voice.squad

import android.os.Handler
import android.os.Looper
import com.sonicedge.voice.audio.LiveSquadPeer
import com.sonicedge.voice.audio.SonicState
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * Live WebSocket squad room client for the native Android APK.
 * Connects to the exact same SONIC EDGE /ws server as the web app so
 * Android and web players entering the same room code join the same room.
 */
object SquadSyncClient {

    const val DEFAULT_SERVER_URL = "https://ais-pre-63ekfcbmvculm7wruokflu-707083037206.asia-east1.run.app"

    private val mainHandler = Handler(Looper.getMainLooper())
    private val seq = AtomicInteger(0)

    private val client = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .pingInterval(25, TimeUnit.SECONDS)
        .build()

    @Volatile
    private var webSocket: WebSocket? = null

    @Volatile
    private var selfId: String = ""

    @Volatile
    private var activeRoomCode: String = ""

    @Volatile
    private var shouldStayConnected = false

    private var reconnectRunnable: Runnable? = null

    fun normalizeCode(raw: String): String {
        return raw.uppercase().replace(Regex("[^A-Z0-9]"), "").take(8)
    }

    private fun buildWsUrl(baseUrl: String): String {
        val trimmed = baseUrl.trim().trimEnd('/').ifBlank { DEFAULT_SERVER_URL }
        val wsBase = when {
            trimmed.startsWith("wss://") || trimmed.startsWith("ws://") -> trimmed
            trimmed.startsWith("https://") -> "wss://" + trimmed.removePrefix("https://")
            trimmed.startsWith("http://") -> "ws://" + trimmed.removePrefix("http://")
            else -> "wss://$trimmed"
        }
        return if (wsBase.endsWith("/ws")) wsBase else "$wsBase/ws"
    }

    private fun buildHealthUrl(baseUrl: String): String {
        val trimmed = baseUrl.trim().trimEnd('/').ifBlank { DEFAULT_SERVER_URL }
        val httpBase = when {
            trimmed.startsWith("https://") || trimmed.startsWith("http://") -> trimmed
            trimmed.startsWith("wss://") -> "https://" + trimmed.removePrefix("wss://").removeSuffix("/ws")
            trimmed.startsWith("ws://") -> "http://" + trimmed.removePrefix("ws://").removeSuffix("/ws")
            else -> "https://$trimmed"
        }
        return "$httpBase/api/health"
    }

    fun hostRoom(customCode: String? = null) {
        val cleaned = customCode?.let { normalizeCode(it) }.orEmpty()
        if (!customCode.isNullOrBlank() && cleaned.length < 4) {
            SonicState.update {
                it.copy(
                    roomStatus = "error",
                    roomNotice = "Custom host code must be 4–8 letters or numbers."
                )
            }
            return
        }
        connectAndEnter("create", cleaned.ifEmpty { null })
    }

    fun joinRoom(code: String) {
        val normalized = normalizeCode(code)
        if (normalized.length < 4) {
            SonicState.update {
                it.copy(
                    roomStatus = "error",
                    roomNotice = "Enter a valid 4–8 character room code."
                )
            }
            return
        }
        connectAndEnter("join", normalized)
    }

    private fun connectAndEnter(action: String, code: String?) {
        val mySeq = seq.incrementAndGet()
        cancelReconnect()
        closeCurrentSocket(sendLeave = true)

        shouldStayConnected = true
        activeRoomCode = code ?: ""
        selfId = ""

        val cfg = SonicState.current
        SonicState.update {
            it.copy(
                roomConnected = false,
                roomStatus = "connecting",
                isHost = false,
                livePeers = emptyList(),
                roomNotice = if (action == "join" && code != null) "Connecting to room $code..." else "Creating squad room..."
            )
        }

        val wsUrl = try {
            buildWsUrl(cfg.serverUrl)
        } catch (_: Exception) {
            SonicState.update {
                it.copy(
                    roomStatus = "error",
                    roomConnected = false,
                    roomNotice = "Invalid room server URL."
                )
            }
            return
        }

        val request = try {
            Request.Builder().url(wsUrl).build()
        } catch (_: Exception) {
            SonicState.update {
                it.copy(
                    roomStatus = "error",
                    roomConnected = false,
                    roomNotice = "Invalid room server URL. Use https://..."
                )
            }
            return
        }

        val socket = client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(ws: WebSocket, response: Response) {
                if (mySeq != seq.get() || webSocket !== ws) return
                val cur = SonicState.current
                val payload = JSONObject().apply {
                    put("type", if (action == "create") "room:create" else "room:join")
                    put("displayName", cur.callsign.trim().ifBlank { "Player" })
                    put("role", cur.role)
                    put("client", "android")
                    put("muted", cur.muted || cur.deafened)
                    put("deafened", cur.deafened)
                    put("mode", cur.presetId)
                    if (!code.isNullOrBlank()) {
                        put("code", code)
                    }
                }
                ws.send(payload.toString())
            }

            override fun onMessage(ws: WebSocket, text: String) {
                if (mySeq != seq.get() || webSocket !== ws) return
                handleMessage(text)
            }

            override fun onFailure(ws: WebSocket, t: Throwable, response: Response?) {
                if (mySeq != seq.get() || webSocket !== ws) return
                webSocket = null
                val stayed = activeRoomCode
                if (shouldStayConnected && stayed.length >= 4) {
                    SonicState.update {
                        it.copy(
                            roomConnected = false,
                            roomStatus = "reconnecting",
                            roomNotice = "Connection lost — retrying room $stayed..."
                        )
                    }
                    scheduleReconnect(stayed, mySeq)
                } else {
                    SonicState.update {
                        it.copy(
                            roomConnected = false,
                            roomStatus = "error",
                            roomNotice = "Could not reach room server (${t.message ?: "offline"})."
                        )
                    }
                }
            }

            override fun onClosed(ws: WebSocket, codeClose: Int, reason: String) {
                if (mySeq != seq.get() || webSocket !== ws) return
                webSocket = null
                val stayed = activeRoomCode
                if (shouldStayConnected && stayed.length >= 4) {
                    SonicState.update {
                        it.copy(
                            roomConnected = false,
                            roomStatus = "reconnecting",
                            roomNotice = "Disconnected — reconnecting to $stayed..."
                        )
                    }
                    scheduleReconnect(stayed, mySeq)
                } else {
                    SonicState.update {
                        it.copy(
                            roomConnected = false,
                            roomStatus = "disconnected",
                            livePeers = emptyList()
                        )
                    }
                }
            }
        })
        webSocket = socket
    }

    private fun handleMessage(raw: String) {
        val msg = runCatching { JSONObject(raw) }.getOrNull() ?: return
        when (msg.optString("type")) {
            "room:error" -> {
                val err = msg.optString("message", "Unable to join room.")
                shouldStayConnected = false
                SonicState.update {
                    it.copy(
                        roomConnected = false,
                        roomStatus = "error",
                        roomNotice = err,
                        livePeers = emptyList()
                    )
                }
            }

            "room:joined" -> {
                val code = msg.optString("code", "")
                selfId = msg.optString("selfId", "")
                activeRoomCode = code
                val amHost = msg.optBoolean("isHost", false)
                val autoCreated = msg.optBoolean("autoCreated", false)
                val peersJson = msg.optJSONArray("peers")
                val peerList = mutableListOf<LiveSquadPeer>()
                if (peersJson != null) {
                    for (i in 0 until peersJson.length()) {
                        val p = peersJson.optJSONObject(i) ?: continue
                        peerList.add(parsePeer(p))
                    }
                }
                val notice = when {
                    peerList.isEmpty() && autoCreated -> "Opened room $code as HOST — share this exact code."
                    peerList.isEmpty() -> "Hosting room $code — waiting for squadmates."
                    else -> "Joined room $code with ${peerList.size} teammate${if (peerList.size == 1) "" else "s"}."
                }
                SonicState.update { cur ->
                    val updatedRecent = (listOf(code) + cur.recentCodes.filter { it != code }).take(6)
                    cur.copy(
                        teamCode = code,
                        recentCodes = updatedRecent,
                        isHost = amHost,
                        roomConnected = true,
                        roomStatus = "connected",
                        roomNotice = notice,
                        livePeers = peerList
                    )
                }
            }

            "peer:joined" -> {
                val p = msg.optJSONObject("peer") ?: return
                val peer = parsePeer(p)
                SonicState.update { cur ->
                    if (cur.livePeers.any { it.id == peer.id }) cur
                    else cur.copy(livePeers = cur.livePeers + peer)
                }
            }

            "peer:left" -> {
                val pid = msg.optString("peerId", "")
                if (pid.isBlank()) return
                SonicState.update { cur ->
                    cur.copy(livePeers = cur.livePeers.filterNot { it.id == pid })
                }
            }

            "peer:updated" -> {
                val pid = msg.optString("peerId", "")
                val patch = msg.optJSONObject("patch") ?: return
                SonicState.update { cur ->
                    var nextHost = cur.isHost
                    if (pid == selfId && patch.has("isHost")) {
                        nextHost = patch.optBoolean("isHost", cur.isHost)
                    }
                    val updated = cur.livePeers.map { p ->
                        if (p.id != pid) p
                        else p.copy(
                            displayName = if (patch.has("displayName")) patch.optString("displayName", p.displayName) else p.displayName,
                            role = if (patch.has("role")) patch.optString("role", p.role) else p.role,
                            isHost = if (patch.has("isHost")) patch.optBoolean("isHost", p.isHost) else p.isHost,
                            muted = if (patch.has("muted")) patch.optBoolean("muted", p.muted) else p.muted,
                            deafened = if (patch.has("deafened")) patch.optBoolean("deafened", p.deafened) else p.deafened,
                            speaking = if (patch.has("speaking")) patch.optBoolean("speaking", p.speaking) else p.speaking
                        )
                    }
                    cur.copy(isHost = nextHost, livePeers = updated)
                }
            }
        }
    }

    private fun parsePeer(p: JSONObject): LiveSquadPeer {
        return LiveSquadPeer(
            id = p.optString("id", ""),
            displayName = p.optString("displayName", "Player"),
            role = p.optString("role", "IGL"),
            isHost = p.optBoolean("isHost", false),
            client = p.optString("client", "web"),
            muted = p.optBoolean("muted", false),
            deafened = p.optBoolean("deafened", false),
            speaking = p.optBoolean("speaking", false)
        )
    }

    fun sendUpdate(
        muted: Boolean? = null,
        deafened: Boolean? = null,
        speaking: Boolean? = null,
        role: String? = null,
        displayName: String? = null,
        mode: String? = null
    ) {
        val ws = webSocket ?: return
        if (!SonicState.current.roomConnected) return
        val json = JSONObject().put("type", "peer:update")
        if (muted != null) json.put("muted", muted)
        if (deafened != null) json.put("deafened", deafened)
        if (speaking != null) json.put("speaking", speaking)
        if (role != null) json.put("role", role)
        if (displayName != null) json.put("displayName", displayName)
        if (mode != null) json.put("mode", mode)
        ws.send(json.toString())
    }

    fun leaveRoom() {
        seq.incrementAndGet()
        shouldStayConnected = false
        activeRoomCode = ""
        selfId = ""
        cancelReconnect()
        closeCurrentSocket(sendLeave = true)
        SonicState.update {
            it.copy(
                roomConnected = false,
                isHost = false,
                roomStatus = "disconnected",
                roomNotice = "Left squad room.",
                livePeers = emptyList()
            )
        }
    }

    fun testServerHealth(baseUrl: String, onResult: (ok: Boolean, message: String) -> Unit) {
        val url = buildHealthUrl(baseUrl)
        val req = try {
            Request.Builder().url(url).build()
        } catch (_: Exception) {
            mainHandler.post { onResult(false, "Invalid server URL") }
            return
        }
        val startMs = System.currentTimeMillis()
        Thread {
            try {
                client.newCall(req).execute().use { resp ->
                    val ms = System.currentTimeMillis() - startMs
                    if (!resp.isSuccessful) {
                        mainHandler.post { onResult(false, "HTTP ${resp.code} from server") }
                        return@use
                    }
                    val body = resp.body?.string().orEmpty()
                    val json = runCatching { JSONObject(body) }.getOrNull()
                    val rooms = json?.optInt("activeRooms", 0) ?: 0
                    val players = json?.optInt("totalPlayers", 0) ?: 0
                    mainHandler.post {
                        onResult(true, "Online · $ms ms · $rooms rooms ($players players)")
                    }
                }
            } catch (e: Exception) {
                mainHandler.post {
                    onResult(false, "Unreachable: ${e.message ?: "network error"}")
                }
            }
        }.start()
    }

    private fun scheduleReconnect(code: String, forSeq: Int) {
        cancelReconnect()
        val r = Runnable {
            if (shouldStayConnected && seq.get() == forSeq && activeRoomCode == code) {
                connectAndEnter("join", code)
            }
        }
        reconnectRunnable = r
        mainHandler.postDelayed(r, 2500L)
    }

    private fun cancelReconnect() {
        reconnectRunnable?.let { mainHandler.removeCallbacks(it) }
        reconnectRunnable = null
    }

    private fun closeCurrentSocket(sendLeave: Boolean) {
        val old = webSocket ?: return
        webSocket = null
        if (sendLeave) {
            runCatching { old.send(JSONObject().put("type", "room:leave").toString()) }
        }
        runCatching { old.close(1000, "switch") }
    }
}
