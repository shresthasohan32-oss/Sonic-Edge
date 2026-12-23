package com.sonicedge.voice.squad

import android.content.Context
import android.os.Handler
import android.os.Looper
import com.sonicedge.voice.audio.LiveSquadPeer
import com.sonicedge.voice.audio.SonicState
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.net.URLEncoder
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * Real REST + WebSocket + WebRTC squad client for the native Android APK.
 * Registers rooms through POST /api/rooms/host, verifies codes via POST /api/rooms/join,
 * removes membership via POST /api/rooms/leave, attaches /ws for real-time signaling,
 * and establishes genuine two-way WebRTC voice via SonicWebRtcManager.
 */
object SquadSyncClient {

    const val DEFAULT_SERVER_URL = "https://ais-pre-63ekfcbmvculm7wruokflu-707083037206.asia-east1.run.app"
    private val JSON_TYPE = "application/json; charset=utf-8".toMediaType()

    private val mainHandler = Handler(Looper.getMainLooper())
    private val seq = AtomicInteger(0)

    private val client = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .pingInterval(20, TimeUnit.SECONDS)
        .build()

    @Volatile private var webSocket: WebSocket? = null
    @Volatile private var selfId: String = ""
    @Volatile private var activeRoomCode: String = ""
    @Volatile private var roomToken: String = ""
    @Volatile private var shouldStayConnected = false
    @Volatile private var rtcManager: SonicWebRtcManager? = null
    @Volatile private var appContext: Context? = null

    private var reconnectRunnable: Runnable? = null

    fun init(context: Context) {
        appContext = context.applicationContext
        if (rtcManager == null) {
            rtcManager = SonicWebRtcManager(
                context = context.applicationContext,
                sendSignal = { targetId, signal ->
                    sendWs(
                        JSONObject().apply {
                            put("type", "rtc:signal")
                            put("targetId", targetId)
                            put("signal", signal)
                        }
                    )
                },
                onPeerState = { peerId, rtcSt ->
                    SonicState.update { cur ->
                        val updated = cur.livePeers.map { p ->
                            if (p.id == peerId) p.copy(rtcState = rtcSt) else p
                        }
                        val hasVoice = updated.any { it.rtcState == "connected" }
                        val nextStatus = computeStatus(cur.roomConnected, cur.isHost, updated, hasVoice, cur.roomStatus)
                        cur.copy(livePeers = updated, voiceConnected = hasVoice, roomStatus = nextStatus)
                    }
                    sendUpdate(rtcState = rtcSt)
                }
            )
        }
    }

    private fun computeStatus(
        wsOpen: Boolean,
        isHost: Boolean,
        peers: List<LiveSquadPeer>,
        voiceConnected: Boolean,
        currentStatus: String
    ): String {
        if (!wsOpen) return currentStatus
        if (peers.isEmpty()) return if (isHost) "hosting" else "joined"
        if (voiceConnected) return "connected"
        if (peers.any { it.rtcState == "connecting" }) return if (isHost) "hosting" else "joined"
        return "reconnecting"
    }

    fun normalizeCode(raw: String): String {
        return raw.uppercase().replace(Regex("[^A-Z0-9]"), "").take(8)
    }

    private fun cleanHttpBase(baseUrl: String): String {
        val trimmed = baseUrl.trim().trimEnd('/').ifBlank { DEFAULT_SERVER_URL }
        return when {
            trimmed.startsWith("https://") || trimmed.startsWith("http://") -> trimmed
            trimmed.startsWith("wss://") -> "https://" + trimmed.removePrefix("wss://").removeSuffix("/ws")
            trimmed.startsWith("ws://") -> "http://" + trimmed.removePrefix("ws://").removeSuffix("/ws")
            else -> "https://$trimmed"
        }
    }

    private fun buildWsUrl(baseUrl: String): String {
        val httpBase = cleanHttpBase(baseUrl)
        val wsBase = when {
            httpBase.startsWith("https://") -> "wss://" + httpBase.removePrefix("https://")
            httpBase.startsWith("http://") -> "ws://" + httpBase.removePrefix("http://")
            else -> "wss://$httpBase"
        }
        return if (wsBase.endsWith("/ws")) wsBase else "$wsBase/ws"
    }

    fun hostRoom(customCode: String? = null) {
        val cleaned = customCode?.let { normalizeCode(it) }.orEmpty()
        if (!customCode.isNullOrBlank() && cleaned.length < 4) {
            SonicState.update {
                it.copy(
                    roomStatus = "error",
                    roomError = "Custom host code must be 4–8 letters or numbers.",
                    roomNotice = ""
                )
            }
            return
        }
        enterRoomViaRest("/api/rooms/host", cleaned.ifEmpty { null })
    }

    fun joinRoom(code: String) {
        val normalized = normalizeCode(code)
        if (normalized.length < 4) {
            SonicState.update {
                it.copy(
                    roomStatus = "error",
                    roomError = "Enter a valid 4–8 character room code.",
                    roomNotice = ""
                )
            }
            return
        }
        enterRoomViaRest("/api/rooms/join", normalized)
    }

    fun setAudioRoute(route: String) {
        rtcManager?.applyAudioRoute(route)
    }

    fun setPeerVolume(peerId: String, volume: Double) {
        rtcManager?.setPeerVolume(peerId, volume)
    }

    fun retryConnection() {
        val code = activeRoomCode
        val pid = selfId
        val tok = roomToken
        if (code.length >= 4 && pid.isNotBlank() && tok.isNotBlank()) {
            val mySeq = seq.incrementAndGet()
            shouldStayConnected = true
            val baseHttp = cleanHttpBase(SonicState.current.serverUrl)
            SonicState.update {
                it.copy(roomStatus = "connecting", roomError = "", roomNotice = "Retrying connection to $code...")
            }
            Thread {
                fetchIceServers(baseHttp, code, pid, tok)
                mainHandler.post {
                    if (mySeq == seq.get() && shouldStayConnected) {
                        openSignalingSocket(code, pid, tok, mySeq)
                    }
                }
            }.start()
        } else if (code.length >= 4) {
            joinRoom(code)
        }
    }

    private fun applyIcePayload(json: JSONObject?) {
        if (json == null) return
        val arr = json.optJSONArray("iceServers")
        if (arr != null && arr.length() > 0) {
            rtcManager?.setIceServersFromJson(arr)
        }
        if (json.has("turnConfigured")) {
            val turnOk = json.optBoolean("turnConfigured", false)
            SonicState.update { it.copy(turnConfigured = turnOk) }
        }
    }

    private fun fetchIceServers(baseHttp: String, code: String? = null, peerId: String? = null, tok: String? = null) {
        val useAuth = !code.isNullOrBlank() && !peerId.isNullOrBlank() && !tok.isNullOrBlank()
        val url = if (useAuth) {
            val qCode = URLEncoder.encode(code, "UTF-8")
            val qPeer = URLEncoder.encode(peerId, "UTF-8")
            "$baseHttp/api/ice-servers?code=$qCode&peerId=$qPeer"
        } else {
            "$baseHttp/api/ice-servers"
        }
        val builder = runCatching { Request.Builder().url(url).header("Cache-Control", "no-store") }.getOrNull() ?: return
        if (useAuth) {
            builder.header("Authorization", "Bearer $tok")
        }
        runCatching {
            client.newCall(builder.build()).execute().use { resp ->
                if (!resp.isSuccessful) return
                val json = runCatching { JSONObject(resp.body?.string().orEmpty()) }.getOrNull() ?: return
                applyIcePayload(json)
            }
        }
    }

    private fun enterRoomViaRest(endpoint: String, code: String?) {
        val mySeq = seq.incrementAndGet()
        cancelReconnect()
        closeCurrentSocket()
        rtcManager?.closeAll()

        shouldStayConnected = true
        val cur = SonicState.current
        val baseHttp = cleanHttpBase(cur.serverUrl)

        SonicState.update {
            it.copy(
                roomConnected = false,
                voiceConnected = false,
                roomStatus = "connecting",
                roomError = "",
                livePeers = emptyList(),
                roomNotice = if (endpoint.endsWith("/host")) "Creating room on server..." else "Verifying room $code with server..."
            )
        }

        Thread {
            val bodyJson = JSONObject().apply {
                put("clientId", cur.clientId.ifBlank { "android_default" })
                put("displayName", cur.callsign.trim().ifBlank { "Player" })
                put("role", cur.role)
                put("client", "android")
                put("muted", cur.muted || cur.deafened)
                put("deafened", cur.deafened)
                put("mode", cur.presetId)
                if (!code.isNullOrBlank()) put("code", code)
            }

            val request = try {
                Request.Builder()
                    .url("$baseHttp$endpoint")
                    .post(bodyJson.toString().toRequestBody(JSON_TYPE))
                    .build()
            } catch (e: Exception) {
                mainHandler.post {
                    if (mySeq != seq.get()) return@post
                    SonicState.update {
                        it.copy(
                            roomConnected = false,
                            voiceConnected = false,
                            roomStatus = "error",
                            roomNotice = "",
                            roomError = "Invalid room server URL: ${e.message ?: "check Settings"}"
                        )
                    }
                }
                return@Thread
            }

            try {
                client.newCall(request).execute().use { resp ->
                    val rawBody = resp.body?.string().orEmpty()
                    val json = runCatching { JSONObject(rawBody) }.getOrNull()
                    if (mySeq != seq.get()) return@use

                    if (!resp.isSuccessful || json == null || !json.optBoolean("ok", false)) {
                        shouldStayConnected = false
                        val errMsg = when {
                            json != null && json.optString("message").isNotBlank() -> json.optString("message")
                            rawBody.trimStart().startsWith("<") -> "Server returned a login/HTML page (HTTP ${resp.code}). Set your public HTTPS backend URL in Device tab."
                            else -> "Server rejected request (HTTP ${resp.code})."
                        }
                        mainHandler.post {
                            SonicState.update {
                                it.copy(
                                    roomConnected = false,
                                    voiceConnected = false,
                                    roomStatus = "error",
                                    roomNotice = "",
                                    roomError = errMsg
                                )
                            }
                        }
                        return@use
                    }

                    val roomCode = json.optString("code", "")
                    val myPeerId = json.optString("selfId", "")
                    val tok = json.optString("roomToken", "")
                    val amHost = json.optBoolean("isHost", false)
                    activeRoomCode = roomCode
                    selfId = myPeerId
                    roomToken = tok

                    // Apply authenticated STUN+TURN servers returned directly by host/join response
                    applyIcePayload(json)

                    val cfgNow = SonicState.current
                    rtcManager?.startSession(
                        myPeerId = myPeerId,
                        aec = cfgNow.aecEnabled,
                        ns = cfgNow.nsEnabled,
                        agc = cfgNow.agcEnabled,
                        route = cfgNow.audioRoute
                    )
                    rtcManager?.setMutedAndDeafened(cfgNow.muted, cfgNow.deafened)

                    mainHandler.post {
                        if (mySeq != seq.get()) return@post
                        SonicState.update { st ->
                            val updatedRecent = (listOf(roomCode) + st.recentCodes.filter { it != roomCode }).take(6)
                            st.copy(
                                teamCode = roomCode,
                                recentCodes = updatedRecent,
                                isHost = amHost,
                                roomError = "",
                                roomStatus = "connecting",
                                roomNotice = "Room $roomCode verified — opening live voice channel..."
                            )
                        }
                        openSignalingSocket(roomCode, myPeerId, tok, mySeq)
                    }
                }
            } catch (e: Exception) {
                if (mySeq != seq.get()) return@Thread
                shouldStayConnected = false
                mainHandler.post {
                    SonicState.update {
                        it.copy(
                            roomConnected = false,
                            voiceConnected = false,
                            roomStatus = "error",
                            roomNotice = "",
                            roomError = "Cannot reach room server (${e.message ?: "offline"}). Check internet or Server URL."
                        )
                    }
                }
            }
        }.start()
    }

    private fun openSignalingSocket(code: String, myPeerId: String, tok: String, mySeq: Int) {
        cancelReconnect()
        closeCurrentSocket()

        val wsUrl = try {
            buildWsUrl(SonicState.current.serverUrl)
        } catch (e: Exception) {
            SonicState.update {
                it.copy(
                    roomConnected = false,
                    roomStatus = "error",
                    roomError = "Invalid WebSocket URL: ${e.message}"
                )
            }
            return
        }

        val request = Request.Builder().url(wsUrl).build()
        val socket = client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(ws: WebSocket, response: Response) {
                if (mySeq != seq.get() || webSocket !== ws) return
                val payload = JSONObject().apply {
                    put("type", "room:attach")
                    put("code", code)
                    put("peerId", myPeerId)
                    put("roomToken", tok)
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
                if (shouldStayConnected && activeRoomCode.length >= 4) {
                    SonicState.update {
                        it.copy(
                            roomConnected = false,
                            voiceConnected = false,
                            roomStatus = "reconnecting",
                            roomError = "Signal dropped (${t.message ?: "network error"})",
                            roomNotice = "Reconnecting to room $activeRoomCode..."
                        )
                    }
                    scheduleReconnect(activeRoomCode, myPeerId, tok, mySeq)
                } else {
                    SonicState.update {
                        it.copy(
                            roomConnected = false,
                            voiceConnected = false,
                            roomStatus = "error",
                            roomError = "WebSocket failed (${t.message ?: "unreachable"})."
                        )
                    }
                }
            }

            override fun onClosed(ws: WebSocket, codeClose: Int, reason: String) {
                if (mySeq != seq.get() || webSocket !== ws) return
                webSocket = null
                if (shouldStayConnected && activeRoomCode.length >= 4) {
                    SonicState.update {
                        it.copy(
                            roomConnected = false,
                            voiceConnected = false,
                            roomStatus = "reconnecting",
                            roomNotice = "Disconnected — reconnecting to $activeRoomCode..."
                        )
                    }
                    scheduleReconnect(activeRoomCode, myPeerId, tok, mySeq)
                } else {
                    SonicState.update {
                        it.copy(
                            roomConnected = false,
                            voiceConnected = false,
                            roomStatus = "offline",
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
                val errCode = msg.optString("code", "")
                val err = msg.optString("message", "Unable to stay in room.")
                if (errCode == "ROOM_NOT_FOUND" || errCode == "ROOM_EXPIRED" || errCode == "INVALID_SESSION") {
                    shouldStayConnected = false
                    rtcManager?.closeAll()
                    activeRoomCode = ""
                    roomToken = ""
                }
                SonicState.update {
                    it.copy(
                        roomConnected = false,
                        voiceConnected = false,
                        teamCode = if (shouldStayConnected) it.teamCode else "",
                        roomStatus = "error",
                        roomNotice = "",
                        roomError = err,
                        livePeers = if (shouldStayConnected) it.livePeers else emptyList()
                    )
                }
            }

            "room:joined" -> {
                val code = msg.optString("code", activeRoomCode)
                selfId = msg.optString("selfId", selfId)
                val amHost = msg.optBoolean("isHost", false)
                val peersJson = msg.optJSONArray("peers")
                val peerList = mutableListOf<LiveSquadPeer>()
                if (peersJson != null) {
                    for (i in 0 until peersJson.length()) {
                        val p = peersJson.optJSONObject(i) ?: continue
                        peerList.add(parsePeer(p))
                    }
                }
                val notice = if (peerList.isEmpty()) {
                    if (amHost) "Hosting room $code — waiting for players to join."
                    else "Joined room $code — waiting for teammates."
                } else {
                    "In room $code with ${peerList.size} player${if (peerList.size == 1) "" else "s"} — connecting voice..."
                }
                SonicState.update { cur ->
                    val updatedRecent = (listOf(code) + cur.recentCodes.filter { it != code }).take(6)
                    cur.copy(
                        teamCode = code,
                        recentCodes = updatedRecent,
                        isHost = amHost,
                        roomConnected = true,
                        voiceConnected = false,
                        roomError = "",
                        roomStatus = if (peerList.isEmpty()) (if (amHost) "hosting" else "joined") else (if (amHost) "hosting" else "joined"),
                        roomNotice = notice,
                        livePeers = peerList
                    )
                }
                // Initiate real WebRTC voice with every teammate in the room
                for (p in peerList) {
                    rtcManager?.connectToPeer(p.id, shouldOffer = true)
                }
            }

            "peer:joined" -> {
                val p = msg.optJSONObject("peer") ?: return
                val peer = parsePeer(p)
                SonicState.update { cur ->
                    if (cur.livePeers.any { it.id == peer.id }) cur
                    else cur.copy(
                        livePeers = cur.livePeers + peer,
                        roomNotice = "${peer.displayName} joined — establishing voice..."
                    )
                }
                rtcManager?.connectToPeer(peer.id, shouldOffer = false)
            }

            "peer:left" -> {
                val pid = msg.optString("peerId", "")
                if (pid.isBlank()) return
                rtcManager?.removePeer(pid)
                SonicState.update { cur ->
                    val remaining = cur.livePeers.filterNot { it.id == pid }
                    val hasVoice = remaining.any { it.rtcState == "connected" }
                    cur.copy(
                        livePeers = remaining,
                        voiceConnected = hasVoice,
                        roomStatus = computeStatus(cur.roomConnected, cur.isHost, remaining, hasVoice, cur.roomStatus)
                    )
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
                            speaking = if (patch.has("speaking")) patch.optBoolean("speaking", p.speaking) else p.speaking,
                            online = if (patch.has("online")) patch.optBoolean("online", p.online) else p.online,
                            rtcState = if (patch.has("rtcState")) patch.optString("rtcState", p.rtcState) else p.rtcState
                        )
                    }
                    val hasVoice = updated.any { it.rtcState == "connected" }
                    cur.copy(
                        isHost = nextHost,
                        livePeers = updated,
                        voiceConnected = hasVoice,
                        roomStatus = computeStatus(cur.roomConnected, nextHost, updated, hasVoice, cur.roomStatus)
                    )
                }
            }

            "rtc:signal" -> {
                val fromId = msg.optString("fromId", "")
                val signal = msg.optJSONObject("signal") ?: return
                rtcManager?.handleSignal(fromId, signal)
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
            speaking = p.optBoolean("speaking", false),
            online = p.optBoolean("online", true),
            rtcState = p.optString("rtcState", "connecting")
        )
    }

    private fun sendWs(json: JSONObject) {
        val ws = webSocket ?: return
        runCatching { ws.send(json.toString()) }
    }

    fun sendUpdate(
        muted: Boolean? = null,
        deafened: Boolean? = null,
        speaking: Boolean? = null,
        role: String? = null,
        displayName: String? = null,
        mode: String? = null,
        rtcState: String? = null
    ) {
        if (muted != null || deafened != null) {
            val cur = SonicState.current
            rtcManager?.setMutedAndDeafened(muted ?: cur.muted, deafened ?: cur.deafened)
        }
        if (!SonicState.current.roomConnected) return
        val json = JSONObject().put("type", "peer:update")
        if (muted != null) json.put("muted", muted)
        if (deafened != null) json.put("deafened", deafened)
        if (speaking != null) json.put("speaking", speaking)
        if (role != null) json.put("role", role)
        if (displayName != null) json.put("displayName", displayName)
        if (mode != null) json.put("mode", mode)
        if (rtcState != null) json.put("rtcState", rtcState)
        sendWs(json)
    }

    fun leaveRoom() {
        val prevCode = activeRoomCode
        val prevPeer = selfId
        val prevTok = roomToken
        val baseHttp = cleanHttpBase(SonicState.current.serverUrl)

        seq.incrementAndGet()
        shouldStayConnected = false
        activeRoomCode = ""
        selfId = ""
        roomToken = ""
        cancelReconnect()
        rtcManager?.closeAll()
        rtcManager?.clearTurnCredentials()
        sendWs(JSONObject().put("type", "room:leave"))
        closeCurrentSocket()

        if (prevCode.length >= 4 && prevPeer.isNotBlank() && prevTok.isNotBlank()) {
            Thread {
                runCatching {
                    val body = JSONObject()
                        .put("code", prevCode)
                        .put("peerId", prevPeer)
                        .put("roomToken", prevTok)
                        .toString()
                        .toRequestBody(JSON_TYPE)
                    val req = Request.Builder().url("$baseHttp/api/rooms/leave").post(body).build()
                    client.newCall(req).execute().close()
                }
            }.start()
        }

        SonicState.update {
            it.copy(
                teamCode = "",
                roomConnected = false,
                voiceConnected = false,
                isHost = false,
                roomStatus = "offline",
                roomError = "",
                roomNotice = "",
                livePeers = emptyList()
            )
        }
    }

    fun testServerHealth(baseUrl: String, onResult: (ok: Boolean, message: String) -> Unit) {
        val httpBase = cleanHttpBase(baseUrl)
        val req = try {
            Request.Builder().url("$httpBase/api/health").build()
        } catch (_: Exception) {
            mainHandler.post { onResult(false, "Invalid server URL") }
            return
        }
        val startMs = System.currentTimeMillis()
        Thread {
            try {
                client.newCall(req).execute().use { resp ->
                    val ms = System.currentTimeMillis() - startMs
                    val body = resp.body?.string().orEmpty()
                    if (!resp.isSuccessful) {
                        mainHandler.post { onResult(false, "HTTP ${resp.code} from server") }
                        return@use
                    }
                    if (body.trimStart().startsWith("<")) {
                        mainHandler.post {
                            onResult(false, "Got HTML/login page — use public backend HTTPS URL")
                        }
                        return@use
                    }
                    val json = runCatching { JSONObject(body) }.getOrNull()
                    val rooms = json?.optInt("activeRooms", 0) ?: 0
                    val players = json?.optInt("totalPlayers", 0) ?: 0
                    val turn = if (json?.optBoolean("turnConfigured", false) == true) "TURN ON" else "STUN only"
                    mainHandler.post {
                        onResult(true, "Online · $ms ms · $rooms rooms ($players players) · $turn")
                    }
                }
            } catch (e: Exception) {
                mainHandler.post {
                    onResult(false, "Unreachable: ${e.message ?: "network error"}")
                }
            }
        }.start()
    }

    private fun scheduleReconnect(code: String, pid: String, tok: String, forSeq: Int) {
        cancelReconnect()
        val r = Runnable {
            if (shouldStayConnected && seq.get() == forSeq && activeRoomCode == code) {
                val baseHttp = cleanHttpBase(SonicState.current.serverUrl)
                Thread {
                    fetchIceServers(baseHttp, code, pid, tok)
                    mainHandler.post {
                        if (shouldStayConnected && seq.get() == forSeq && activeRoomCode == code) {
                            openSignalingSocket(code, pid, tok, forSeq)
                        }
                    }
                }.start()
            }
        }
        reconnectRunnable = r
        mainHandler.postDelayed(r, 2500L)
    }

    private fun cancelReconnect() {
        reconnectRunnable?.let { mainHandler.removeCallbacks(it) }
        reconnectRunnable = null
    }

    private fun closeCurrentSocket() {
        val old = webSocket ?: return
        webSocket = null
        runCatching { old.close(1000, "switch") }
    }
}
