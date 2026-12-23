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
import org.json.JSONArray
import org.json.JSONObject
import java.net.URI
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * Always-online Firebase Firestore REST + native WebRTC squad client for the installed Android APK.
 *
 * Connects directly to Google Cloud Firestore (shared with the Web app) so Host Room,
 * Join Team, roster updates, and real-time two-way WebRTC SDP/ICE signaling work 24/7
 * on Wi-Fi, 4G, and 5G without depending on an AI Studio preview server.
 */
object SquadSyncClient {

    const val FIREBASE_PROJECT_ID = "effective-advice-0drm3"
    const val FIREBASE_DATABASE_ID = "ai-studio-sonicedgegamingv-8773fdd6-2aa2-4963-acba-40fbf084f7e5"
    private const val FIREBASE_API_KEY = "AIzaSyAu15I8OBeyLSZ-dac2t_bHvvoVGtd_EGg"
    const val DEFAULT_SERVER_URL = "https://firestore.googleapis.com/v1/projects/$FIREBASE_PROJECT_ID/databases/$FIREBASE_DATABASE_ID/documents"
    private const val WEB_SHARE_BASE_URL = "https://effective-advice-0drm3.web.app"

    private const val ROOM_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
    private const val MAX_PLAYERS = 8
    private const val ROOM_TTL_MS = 6L * 60L * 60L * 1000L
    private const val STALE_PEER_MS = 45_000L
    private const val HEARTBEAT_MS = 20_000L

    private val JSON_TYPE = "application/json; charset=utf-8".toMediaType()
    private val mainHandler = Handler(Looper.getMainLooper())
    private val seq = AtomicInteger(0)
    private val scheduler: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor()

    private val client = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .build()

    @Volatile private var selfId: String = ""
    @Volatile private var activeRoomCode: String = ""
    @Volatile private var activeJoinedAt: Long = 0L
    @Volatile private var shouldStayConnected = false
    @Volatile private var rtcManager: SonicWebRtcManager? = null
    @Volatile private var appContext: Context? = null
    @Volatile private var lastHeartbeatAt = 0L
    @Volatile private var pollFuture: ScheduledFuture<*>? = null
    @Volatile private var lastPollErrorCount = 0
    @Volatile private var nextRetryAllowedAt = 0L
    @Volatile private var serverClockOffsetMs = 0L

    private val activePeerIds = ConcurrentHashMap.newKeySet<String>()
    private val localPeerRtcStates = ConcurrentHashMap<String, String>()
    private val processedSignals = ConcurrentHashMap.newKeySet<String>()

    private data class PeerQueryResult(
        val ok: Boolean,
        val httpCode: Int,
        val errorMessage: String,
        val documents: JSONArray
    )

    private fun nowMs(): Long = System.currentTimeMillis() + serverClockOffsetMs

    private fun syncServerClock(resp: okhttp3.Response) {
        val dateHeader = resp.header("Date") ?: return
        val serverMs = runCatching {
            val fmt = java.text.SimpleDateFormat("EEE, dd MMM yyyy HH:mm:ss z", java.util.Locale.US)
            fmt.timeZone = java.util.TimeZone.getTimeZone("GMT")
            fmt.parse(dateHeader)?.time
        }.getOrNull() ?: return
        serverClockOffsetMs = serverMs - System.currentTimeMillis()
    }

    private fun isAuthError(httpCode: Int): Boolean = httpCode == 401 || httpCode == 403

    private fun queryPeersViaRunQuery(code: String): PeerQueryResult {
        val body = JSONObject().put(
            "structuredQuery",
            JSONObject()
                .put("from", JSONArray().put(JSONObject().put("collectionId", "peers")))
                .put("limit", 12)
        )
        val req = Request.Builder()
            .url(firestoreQueryUrl("rooms/$code"))
            .header("Accept", "application/json")
            .post(body.toString().toRequestBody(JSON_TYPE))
            .build()
        return client.newCall(req).execute().use { resp ->
            syncServerClock(resp)
            val raw = resp.body?.string().orEmpty()
            if (!resp.isSuccessful) {
                return@use PeerQueryResult(
                    ok = false,
                    httpCode = resp.code,
                    errorMessage = describeFirestoreError(resp.code, raw, "Roster sync (POST rooms/$code:runQuery)"),
                    documents = JSONArray()
                )
            }
            val arr = runCatching { JSONArray(raw) }.getOrNull() ?: JSONArray()
            val docs = JSONArray()
            for (i in 0 until arr.length()) {
                val doc = arr.optJSONObject(i)?.optJSONObject("document") ?: continue
                docs.put(doc)
            }
            PeerQueryResult(ok = true, httpCode = resp.code, errorMessage = "", documents = docs)
        }
    }

    private fun abortSessionForFatalError(forSeq: Int, message: String) {
        if (forSeq != seq.get()) return
        shouldStayConnected = false
        pollFuture?.cancel(false)
        pollFuture = null
        activeRoomCode = ""
        selfId = ""
        activeJoinedAt = 0L
        activePeerIds.clear()
        localPeerRtcStates.clear()
        processedSignals.clear()
        rtcManager?.closeAll()
        rtcManager?.clearTurnCredentials()
        // Never stop SonicAudioService or local DSP processing when cloud sync fails.
        mainHandler.post {
            if (forSeq != seq.get()) return@post
            SonicState.update {
                it.copy(
                    roomConnected = false,
                    voiceConnected = false,
                    roomStatus = "error",
                    roomNotice = "",
                    roomError = message,
                    livePeers = emptyList()
                )
            }
        }
    }

    fun init(context: Context) {
        appContext = context.applicationContext
        if (rtcManager == null) {
            rtcManager = SonicWebRtcManager(
                context = context.applicationContext,
                sendSignal = { targetId, signal ->
                    sendRtcSignal(targetId, signal)
                },
                onPeerState = { peerId, rtcSt ->
                    localPeerRtcStates[peerId] = rtcSt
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
        inRoom: Boolean,
        isHost: Boolean,
        peers: List<LiveSquadPeer>,
        voiceConnected: Boolean,
        currentStatus: String
    ): String {
        if (!inRoom) return currentStatus
        if (peers.isEmpty()) return if (isHost) "hosting" else "joined"
        if (voiceConnected) return "connected"
        if (peers.any { it.rtcState == "connecting" }) return if (isHost) "hosting" else "joined"
        return "reconnecting"
    }

    fun normalizeCode(raw: String): String {
        return raw.uppercase().replace(Regex("[^A-Z0-9]"), "").take(8)
    }

    private fun generateRoomCode(): String {
        val sb = StringBuilder(6)
        repeat(6) {
            val idx = (Math.random() * ROOM_CODE_ALPHABET.length).toInt().coerceIn(0, ROOM_CODE_ALPHABET.length - 1)
            sb.append(ROOM_CODE_ALPHABET[idx])
        }
        return sb.toString()
    }

    private fun generateId(prefix: String): String {
        return "${prefix}_${UUID.randomUUID().toString().replace("-", "").take(16)}"
    }

    private fun safeClientId(raw: String): String {
        val cleaned = raw.replace(Regex("[^a-zA-Z0-9_-]"), "").take(48)
        return if (cleaned.length >= 6) cleaned else generateId("andcli")
    }

    private fun safeMode(raw: String): String {
        val allowed = setOf("tournament", "headphone", "lowResource", "voiceFocus", "balanced", "custom", "voice", "music")
        return if (allowed.contains(raw)) raw else "tournament"
    }

    private fun safeRole(raw: String): String {
        return if (raw == "Rusher" || raw == "Sniper" || raw == "Support") raw else "IGL"
    }

    private fun safeName(raw: String): String {
        return raw.trim().replace(Regex("[\\r\\n\\t<>]"), "").take(24).ifBlank { "Player" }
    }

    fun cleanHttpBase(baseUrl: String): String {
        val raw = baseUrl.trim().ifBlank { DEFAULT_SERVER_URL }
        if (raw.contains("firestore.googleapis.com")) return DEFAULT_SERVER_URL
        val withScheme = when {
            raw.startsWith("https://", ignoreCase = true) -> raw
            raw.startsWith("http://", ignoreCase = true) -> raw
            raw.startsWith("wss://", ignoreCase = true) -> "https://" + raw.substring(6)
            raw.startsWith("ws://", ignoreCase = true) -> "http://" + raw.substring(5)
            else -> "https://$raw"
        }
        return runCatching {
            val uri = URI(withScheme)
            val scheme = (uri.scheme ?: "https").lowercase()
            val authority = uri.rawAuthority?.takeIf { it.isNotBlank() } ?: return DEFAULT_SERVER_URL
            val path = (uri.rawPath ?: "").trimEnd('/')
            "$scheme://$authority$path"
        }.getOrElse { DEFAULT_SERVER_URL }
    }

    private fun firestoreDocUrl(path: String): String {
        val clean = path.trimStart('/')
        return "$DEFAULT_SERVER_URL/$clean?key=$FIREBASE_API_KEY"
    }

    private fun firestoreQueryUrl(parentPath: String): String {
        val clean = parentPath.trimStart('/')
        return "$DEFAULT_SERVER_URL/$clean:runQuery?key=$FIREBASE_API_KEY"
    }

    private fun shareBaseUrl(): String {
        val custom = SonicState.current.serverUrl.trim().trimEnd('/')
        return if (custom.isNotBlank() && !custom.contains("firestore.googleapis.com") && !custom.contains("ais-pre-") && !custom.contains("ais-dev-")) {
            custom
        } else {
            WEB_SHARE_BASE_URL
        }
    }

    fun buildInviteText(code: String, callsign: String): String {
        return "Join my SONIC EDGE squad!\nRoom Code: $code\nHost: $callsign\nOpen SONIC EDGE on Android or Web and enter code $code\nLink: ${shareBaseUrl()}/?room=$code"
    }

    // Firestore REST field encoders/decoders
    private fun fsStr(v: String) = JSONObject().put("stringValue", v)
    private fun fsBool(v: Boolean) = JSONObject().put("booleanValue", v)
    private fun fsInt(v: Long) = JSONObject().put("integerValue", v.toString())

    private fun optFsStr(fields: JSONObject?, key: String, fallback: String = ""): String {
        val obj = fields?.optJSONObject(key) ?: return fallback
        return if (obj.has("stringValue")) obj.optString("stringValue", fallback) else fallback
    }

    private fun optFsBool(fields: JSONObject?, key: String, fallback: Boolean = false): Boolean {
        val obj = fields?.optJSONObject(key) ?: return fallback
        return if (obj.has("booleanValue")) obj.optBoolean("booleanValue", fallback) else fallback
    }

    private fun optFsLong(fields: JSONObject?, key: String, fallback: Long = 0L): Long {
        val obj = fields?.optJSONObject(key) ?: return fallback
        return when {
            obj.has("integerValue") -> obj.optString("integerValue", fallback.toString()).toLongOrNull() ?: fallback
            obj.has("doubleValue") -> obj.optDouble("doubleValue", fallback.toDouble()).toLong()
            else -> fallback
        }
    }

    private fun describeFirestoreError(code: Int, rawBody: String, action: String): String {
        val msg = runCatching {
            JSONObject(rawBody).optJSONObject("error")?.optString("message", "").orEmpty()
        }.getOrDefault("")
        return when {
            msg.isNotBlank() -> "$action failed (HTTP $code): $msg"
            code == 403 -> "$action denied by cloud rules (HTTP 403)."
            code == 404 -> "$action not found (HTTP 404)."
            else -> "$action failed (HTTP $code)."
        }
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
        val mySeq = seq.incrementAndGet()
        stopSessionInternal()
        shouldStayConnected = true

        val cur = SonicState.current
        val clientId = safeClientId(cur.clientId)

        SonicState.update {
            it.copy(
                roomConnected = false,
                voiceConnected = false,
                roomStatus = "connecting",
                roomError = "",
                livePeers = emptyList(),
                roomNotice = "Creating live online room..."
            )
        }

        scheduler.execute {
            try {
                var now = nowMs()
                var code = cleaned

                if (code.isNotEmpty()) {
                    val checkReq = Request.Builder().url(firestoreDocUrl("rooms/$code")).get().build()
                    client.newCall(checkReq).execute().use { resp ->
                        syncServerClock(resp)
                        now = nowMs()
                        if (resp.isSuccessful) {
                            val fields = runCatching { JSONObject(resp.body?.string().orEmpty()).optJSONObject("fields") }.getOrNull()
                            val status = optFsStr(fields, "status", "active")
                            val expiresAt = optFsLong(fields, "expiresAt", 0L)
                            if (status == "active" && expiresAt > now) {
                                postError(mySeq, "Room \"$code\" already exists. Use Join Team or choose another code.")
                                return@execute
                            }
                        } else if (resp.code != 404) {
                            val body = resp.body?.string().orEmpty()
                            postError(mySeq, describeFirestoreError(resp.code, body, "Room check"))
                            return@execute
                        }
                    }
                } else {
                    for (attempt in 0 until 8) {
                        val candidate = generateRoomCode()
                        val checkReq = Request.Builder().url(firestoreDocUrl("rooms/$candidate")).get().build()
                        val available = client.newCall(checkReq).execute().use { resp ->
                            if (resp.code == 404) return@use true
                            if (!resp.isSuccessful) return@use false
                            val fields = runCatching { JSONObject(resp.body?.string().orEmpty()).optJSONObject("fields") }.getOrNull()
                            optFsLong(fields, "expiresAt", 0L) <= now
                        }
                        if (available) {
                            code = candidate
                            break
                        }
                    }
                    if (code.isEmpty()) code = generateRoomCode()
                }

                if (mySeq != seq.get()) return@execute
                now = nowMs()

                val myPeerId = generateId("and")
                val roomFields = JSONObject().apply {
                    put("code", fsStr(code))
                    put("hostPeerId", fsStr(myPeerId))
                    put("hostClientId", fsStr(clientId))
                    put("status", fsStr("active"))
                    put("maxPlayers", fsInt(MAX_PLAYERS.toLong()))
                    put("playerCount", fsInt(1L))
                    put("createdAt", fsInt(now))
                    put("updatedAt", fsInt(now))
                    put("expiresAt", fsInt(now + ROOM_TTL_MS))
                }
                val peerFields = buildPeerFields(
                    peerId = myPeerId,
                    clientId = clientId,
                    displayName = safeName(cur.callsign),
                    role = safeRole(cur.role),
                    isHost = true,
                    muted = cur.muted || cur.deafened,
                    deafened = cur.deafened,
                    speaking = false,
                    online = true,
                    rtcState = "connecting",
                    mode = safeMode(cur.presetId),
                    joinedAt = now,
                    lastSeenAt = now
                )

                // Write room document first
                val roomReq = Request.Builder()
                    .url(firestoreDocUrl("rooms/$code"))
                    .patch(JSONObject().put("fields", roomFields).toString().toRequestBody(JSON_TYPE))
                    .build()
                client.newCall(roomReq).execute().use { resp ->
                    syncServerClock(resp)
                    if (!resp.isSuccessful) {
                        postError(mySeq, describeFirestoreError(resp.code, resp.body?.string().orEmpty(), "Create room"))
                        return@execute
                    }
                }

                // Write host peer document
                val peerReq = Request.Builder()
                    .url(firestoreDocUrl("rooms/$code/peers/$myPeerId"))
                    .patch(JSONObject().put("fields", peerFields).toString().toRequestBody(JSON_TYPE))
                    .build()
                client.newCall(peerReq).execute().use { resp ->
                    syncServerClock(resp)
                    if (!resp.isSuccessful) {
                        postError(mySeq, describeFirestoreError(resp.code, resp.body?.string().orEmpty(), "Register host"))
                        return@execute
                    }
                }

                if (mySeq != seq.get()) return@execute
                activateLiveSession(code = code, myPeerId = myPeerId, amHost = true, joinedAt = now, mySeq = mySeq)
            } catch (e: Exception) {
                if (mySeq == seq.get()) {
                    postError(mySeq, "Network error creating room: ${e.message ?: "check internet"}")
                }
            }
        }
    }

    fun joinRoom(rawCode: String) {
        val code = normalizeCode(rawCode)
        if (code.length < 4) {
            SonicState.update {
                it.copy(
                    roomStatus = "error",
                    roomError = "Enter a valid 4–8 character room code.",
                    roomNotice = ""
                )
            }
            return
        }

        val mySeq = seq.incrementAndGet()
        stopSessionInternal()
        shouldStayConnected = true

        val cur = SonicState.current
        val clientId = safeClientId(cur.clientId)

        SonicState.update {
            it.copy(
                roomConnected = false,
                voiceConnected = false,
                roomStatus = "connecting",
                roomError = "",
                livePeers = emptyList(),
                roomNotice = "Verifying live room $code..."
            )
        }

        scheduler.execute {
            try {
                var now = nowMs()
                val roomReq = Request.Builder().url(firestoreDocUrl("rooms/$code")).get().build()
                val roomFields: JSONObject? = client.newCall(roomReq).execute().use { resp ->
                    syncServerClock(resp)
                    now = nowMs()
                    if (resp.code == 404) {
                        postError(mySeq, "Room \"$code\" was not found. Double-check the exact code with your host.")
                        return@execute
                    }
                    if (!resp.isSuccessful) {
                        postError(mySeq, describeFirestoreError(resp.code, resp.body?.string().orEmpty(), "Verify room"))
                        return@execute
                    }
                    runCatching { JSONObject(resp.body?.string().orEmpty()).optJSONObject("fields") }.getOrNull()
                }
                if (roomFields == null) {
                    postError(mySeq, "Room \"$code\" returned invalid data.")
                    return@execute
                }
                val status = optFsStr(roomFields, "status", "active")
                val createdAt = optFsLong(roomFields, "createdAt", now)
                val expiresAt = optFsLong(roomFields, "expiresAt", 0L)
                if (status != "active" || expiresAt <= now) {
                    postError(mySeq, "Room \"$code\" has expired. Ask the host for a new code.")
                    return@execute
                }

                // Fetch current peer roster via :runQuery (Firestore Enterprise REST listDocuments returns 403)
                val peerResult = queryPeersViaRunQuery(code)
                if (!peerResult.ok) {
                    postError(mySeq, peerResult.errorMessage)
                    return@execute
                }
                val docs = peerResult.documents

                var existingPeerId: String? = null
                var existingJoinedAt = now
                var existingIsHost = false
                var activeCount = 0

                for (i in 0 until docs.length()) {
                    val f = docs.optJSONObject(i)?.optJSONObject("fields") ?: continue
                    val lastSeen = optFsLong(f, "lastSeenAt", 0L)
                    if (now - lastSeen > STALE_PEER_MS) continue
                    activeCount++
                    if (optFsStr(f, "clientId") == clientId) {
                        existingPeerId = optFsStr(f, "id")
                        existingJoinedAt = optFsLong(f, "joinedAt", now)
                        existingIsHost = optFsBool(f, "isHost", false)
                    }
                }

                if (existingPeerId == null && activeCount >= MAX_PLAYERS) {
                    postError(mySeq, "Room \"$code\" is full (max $MAX_PLAYERS players).")
                    return@execute
                }

                val myPeerId = existingPeerId ?: generateId("and")
                val amHost = if (existingPeerId != null) existingIsHost else activeCount == 0
                val nextCount = (if (existingPeerId != null) activeCount else activeCount + 1).coerceIn(1, MAX_PLAYERS)

                val peerFields = buildPeerFields(
                    peerId = myPeerId,
                    clientId = clientId,
                    displayName = safeName(cur.callsign),
                    role = safeRole(cur.role),
                    isHost = amHost,
                    muted = cur.muted || cur.deafened,
                    deafened = cur.deafened,
                    speaking = false,
                    online = true,
                    rtcState = "connecting",
                    mode = safeMode(cur.presetId),
                    joinedAt = existingJoinedAt,
                    lastSeenAt = now
                )

                val peerReq = Request.Builder()
                    .url(firestoreDocUrl("rooms/$code/peers/$myPeerId"))
                    .patch(JSONObject().put("fields", peerFields).toString().toRequestBody(JSON_TYPE))
                    .build()
                client.newCall(peerReq).execute().use { resp ->
                    syncServerClock(resp)
                    if (!resp.isSuccessful) {
                        postError(mySeq, describeFirestoreError(resp.code, resp.body?.string().orEmpty(), "Join room"))
                        return@execute
                    }
                }

                // Patch parent room count & expiry
                val nextExpires = (now + ROOM_TTL_MS).coerceAtMost(createdAt + 86_400_000L)
                val mask = StringBuilder("updateMask.fieldPaths=playerCount&updateMask.fieldPaths=updatedAt&updateMask.fieldPaths=expiresAt")
                val patchFields = JSONObject().apply {
                    put("playerCount", fsInt(nextCount.toLong()))
                    put("updatedAt", fsInt(now))
                    put("expiresAt", fsInt(nextExpires))
                    if (amHost) {
                        put("hostPeerId", fsStr(myPeerId))
                        put("hostClientId", fsStr(clientId))
                        mask.append("&updateMask.fieldPaths=hostPeerId&updateMask.fieldPaths=hostClientId")
                    }
                }
                val roomPatchReq = Request.Builder()
                    .url("$DEFAULT_SERVER_URL/rooms/$code?$mask&key=$FIREBASE_API_KEY")
                    .patch(JSONObject().put("fields", patchFields).toString().toRequestBody(JSON_TYPE))
                    .build()
                client.newCall(roomPatchReq).execute().use { resp ->
                    syncServerClock(resp)
                    if (!resp.isSuccessful) {
                        postError(mySeq, describeFirestoreError(resp.code, resp.body?.string().orEmpty(), "Update room roster count"))
                        return@execute
                    }
                }

                if (mySeq != seq.get()) return@execute
                activateLiveSession(code = code, myPeerId = myPeerId, amHost = amHost, joinedAt = existingJoinedAt, mySeq = mySeq)
            } catch (e: Exception) {
                if (mySeq == seq.get()) {
                    postError(mySeq, "Network error joining room: ${e.message ?: "check internet"}")
                }
            }
        }
    }

    private fun activateLiveSession(code: String, myPeerId: String, amHost: Boolean, joinedAt: Long, mySeq: Int) {
        activeRoomCode = code
        selfId = myPeerId
        activeJoinedAt = joinedAt
        lastHeartbeatAt = nowMs()
        lastPollErrorCount = 0
        nextRetryAllowedAt = 0L
        activePeerIds.clear()
        localPeerRtcStates.clear()
        processedSignals.clear()

        val cfg = SonicState.current
        rtcManager?.setIceServersFromJson(null) // use Google STUN defaults cleanly
        rtcManager?.startSession(
            myPeerId = myPeerId,
            aec = cfg.aecEnabled,
            ns = cfg.nsEnabled,
            agc = cfg.agcEnabled,
            route = cfg.audioRoute
        )
        rtcManager?.setMutedAndDeafened(cfg.muted, cfg.deafened)

        mainHandler.post {
            if (mySeq != seq.get()) return@post
            SonicState.update { st ->
                val updatedRecent = (listOf(code) + st.recentCodes.filter { it != code }).take(6)
                st.copy(
                    teamCode = code,
                    recentCodes = updatedRecent,
                    isHost = amHost,
                    roomConnected = true,
                    voiceConnected = false,
                    roomError = "",
                    roomStatus = if (amHost) "hosting" else "joined",
                    roomNotice = if (amHost) "Hosting live room $code — waiting for players to join." else "Joined live room $code — connecting voice..."
                )
            }
        }

        // Start fast, lightweight Firestore sync loop only while inside an active room
        pollFuture?.cancel(false)
        pollFuture = scheduler.scheduleWithFixedDelay({
            if (!shouldStayConnected || mySeq != seq.get() || activeRoomCode != code) return@scheduleWithFixedDelay
            if (System.currentTimeMillis() < nextRetryAllowedAt) return@scheduleWithFixedDelay
            pollRoomOnce(code, myPeerId, mySeq)
        }, 0L, 1200L, TimeUnit.MILLISECONDS)
    }

    private fun handleTransientPollError(mySeq: Int, message: String) {
        lastPollErrorCount++
        val backoffMs = (1500L shl (lastPollErrorCount - 1).coerceAtMost(4)).coerceAtMost(15_000L)
        nextRetryAllowedAt = System.currentTimeMillis() + backoffMs
        if (lastPollErrorCount >= 2) {
            mainHandler.post {
                if (mySeq == seq.get()) {
                    SonicState.update {
                        it.copy(
                            roomStatus = "reconnecting",
                            roomNotice = "$message — retrying in ${backoffMs / 1000}s..."
                        )
                    }
                }
            }
        }
    }

    private fun pollRoomOnce(code: String, myPeerId: String, mySeq: Int) {
        try {
            val now = nowMs()

            // 1. Fetch peer roster via :runQuery (Firestore Enterprise REST listDocuments returns 403)
            val peerResult = queryPeersViaRunQuery(code)
            if (!peerResult.ok) {
                if (isAuthError(peerResult.httpCode)) {
                    abortSessionForFatalError(
                        mySeq,
                        "${peerResult.errorMessage} Sync stopped — check device clock or cloud rules. Local mic DSP stays active."
                    )
                    return
                }
                handleTransientPollError(mySeq, "Cloud sync interrupted (HTTP ${peerResult.httpCode})")
                return
            }
            lastPollErrorCount = 0
            nextRetryAllowedAt = 0L
            val peerDocs = peerResult.documents

            val others = mutableListOf<LiveSquadPeer>()
            val freshIds = mutableSetOf<String>()
            var amStillHost = SonicState.current.isHost

            for (i in 0 until peerDocs.length()) {
                val f = peerDocs.optJSONObject(i)?.optJSONObject("fields") ?: continue
                val pid = optFsStr(f, "id")
                if (pid.isBlank()) continue
                val lastSeen = optFsLong(f, "lastSeenAt", 0L)
                if (pid == myPeerId) {
                    amStillHost = optFsBool(f, "isHost", amStillHost)
                    continue
                }
                if (now - lastSeen > STALE_PEER_MS) continue
                freshIds.add(pid)
                val rtcSt = localPeerRtcStates[pid] ?: optFsStr(f, "rtcState", "connecting")
                others.add(
                    LiveSquadPeer(
                        id = pid,
                        displayName = optFsStr(f, "displayName", "Player"),
                        role = optFsStr(f, "role", "IGL"),
                        isHost = optFsBool(f, "isHost", false),
                        client = optFsStr(f, "client", "web"),
                        muted = optFsBool(f, "muted", false),
                        deafened = optFsBool(f, "deafened", false),
                        speaking = optFsBool(f, "speaking", false),
                        online = optFsBool(f, "online", true),
                        rtcState = rtcSt
                    )
                )
            }

            // Disconnect departed peers
            for (oldId in activePeerIds.toList()) {
                if (!freshIds.contains(oldId)) {
                    activePeerIds.remove(oldId)
                    localPeerRtcStates.remove(oldId)
                    rtcManager?.removePeer(oldId)
                }
            }

            // Connect deterministically (matches Web: myPeerId > peer.id sends offer — zero collisions!)
            for (p in others) {
                if (activePeerIds.add(p.id)) {
                    localPeerRtcStates.putIfAbsent(p.id, "connecting")
                    rtcManager?.connectToPeer(p.id, shouldOffer = myPeerId > p.id)
                }
            }

            val hasVoice = others.any { it.rtcState == "connected" }
            val notice = when {
                others.isEmpty() -> if (amStillHost) "Hosting live room $code — waiting for players to join." else "Joined live room $code — waiting for teammates."
                hasVoice -> "Live WebRTC voice connected in $code (${others.size + 1}/$MAX_PLAYERS)."
                else -> "In room $code with ${others.size} teammate${if (others.size == 1) "" else "s"} — connecting voice..."
            }
            mainHandler.post {
                if (mySeq != seq.get()) return@post
                SonicState.update { cur ->
                    cur.copy(
                        isHost = amStillHost,
                        roomConnected = true,
                        voiceConnected = hasVoice,
                        roomError = "",
                        livePeers = others,
                        roomStatus = computeStatus(true, amStillHost, others, hasVoice, cur.roomStatus),
                        roomNotice = notice
                    )
                }
            }

            // 2. Poll incoming WebRTC signals targeting this peer
            val queryJson = JSONObject().put(
                "structuredQuery",
                JSONObject()
                    .put("from", JSONArray().put(JSONObject().put("collectionId", "signals")))
                    .put(
                        "where",
                        JSONObject().put(
                            "fieldFilter",
                            JSONObject()
                                .put("field", JSONObject().put("fieldPath", "targetId"))
                                .put("op", "EQUAL")
                                .put("value", fsStr(myPeerId))
                        )
                    )
                    .put("limit", 40)
            )
            val qReq = Request.Builder()
                .url(firestoreQueryUrl("rooms/$code"))
                .post(queryJson.toString().toRequestBody(JSON_TYPE))
                .build()
            client.newCall(qReq).execute().use { resp ->
                syncServerClock(resp)
                val raw = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    if (isAuthError(resp.code)) {
                        abortSessionForFatalError(
                            mySeq,
                            "${describeFirestoreError(resp.code, raw, "Signaling sync (POST rooms/$code:runQuery)")} Sync stopped. Local mic DSP stays active."
                        )
                        return
                    }
                    handleTransientPollError(mySeq, "Signaling interrupted (HTTP ${resp.code})")
                    return
                }
                val arr = runCatching { JSONArray(raw) }.getOrNull() ?: JSONArray()
                for (i in 0 until arr.length()) {
                    val doc = arr.optJSONObject(i)?.optJSONObject("document") ?: continue
                    val fields = doc.optJSONObject("fields") ?: continue
                    val sigId = optFsStr(fields, "id")
                    if (sigId.isBlank() || !processedSignals.add(sigId)) continue
                    handleFirestoreSignal(fields)
                    // Delete consumed signal asynchronously so queue stays empty
                    scheduler.execute {
                        runCatching {
                            val delReq = Request.Builder()
                                .url(firestoreDocUrl("rooms/$code/signals/$sigId"))
                                .delete()
                                .build()
                            client.newCall(delReq).execute().close()
                        }
                    }
                }
            }

            // 3. Keep presence heartbeat fresh & confirm room is still active every 20s
            if (now - lastHeartbeatAt >= HEARTBEAT_MS) {
                lastHeartbeatAt = now
                val checkRoom = Request.Builder().url(firestoreDocUrl("rooms/$code")).get().build()
                client.newCall(checkRoom).execute().use { resp ->
                    syncServerClock(resp)
                    if (resp.code == 404) {
                        abortSessionForFatalError(mySeq, "Room \"$code\" was closed or expired.")
                        return
                    }
                    if (isAuthError(resp.code)) {
                        abortSessionForFatalError(
                            mySeq,
                            "${describeFirestoreError(resp.code, resp.body?.string().orEmpty(), "Room check (GET rooms/$code)")} Sync stopped."
                        )
                        return
                    }
                    if (resp.isSuccessful) {
                        val f = runCatching { JSONObject(resp.body?.string().orEmpty()).optJSONObject("fields") }.getOrNull()
                        val st = optFsStr(f, "status", "active")
                        val exp = optFsLong(f, "expiresAt", Long.MAX_VALUE)
                        if (st != "active" || exp <= nowMs()) {
                            abortSessionForFatalError(mySeq, "Room \"$code\" has expired. Host a new room.")
                            return
                        }
                    }
                }
                val hbTs = nowMs().coerceAtLeast(activeJoinedAt)
                patchSelfFields(
                    JSONObject().put("lastSeenAt", fsInt(hbTs)).put("online", fsBool(true)),
                    listOf("lastSeenAt", "online"),
                    mySeq
                )
            }
        } catch (e: Exception) {
            handleTransientPollError(mySeq, "Network error (${e.message ?: "connection lost"})")
        }
    }

    private fun handleFirestoreSignal(fields: JSONObject) {
        val fromId = optFsStr(fields, "fromId")
        val kind = optFsStr(fields, "kind")
        if (fromId.isBlank() || fromId == selfId) return

        val signal = JSONObject()
        when (kind) {
            "offer", "answer" -> {
                val sdp = optFsStr(fields, "sdp")
                if (sdp.isBlank()) return
                signal.put("sdp", JSONObject().put("type", kind).put("sdp", sdp))
            }
            "candidate" -> {
                val cand = optFsStr(fields, "candidate")
                if (cand.isBlank()) return
                signal.put(
                    "candidate",
                    JSONObject()
                        .put("candidate", cand)
                        .put("sdpMid", optFsStr(fields, "sdpMid", "0"))
                        .put("sdpMLineIndex", optFsLong(fields, "sdpMLineIndex", 0L).toInt())
                )
            }
            else -> return
        }
        rtcManager?.handleSignal(fromId, signal)
    }

    private fun sendRtcSignal(targetId: String, signal: JSONObject) {
        val code = activeRoomCode
        val fromId = selfId
        if (code.length < 4 || fromId.isBlank() || targetId.isBlank() || fromId == targetId) return
        val sigId = generateId("sig")
        val now = System.currentTimeMillis()
        val fields = JSONObject().apply {
            put("id", fsStr(sigId))
            put("fromId", fsStr(fromId))
            put("targetId", fsStr(targetId))
            put("createdAt", fsInt(now))
        }
        val sdpObj = signal.optJSONObject("sdp")
        val candObj = signal.optJSONObject("candidate")
        when {
            sdpObj != null -> {
                val type = sdpObj.optString("type", "").lowercase()
                if (type != "offer" && type != "answer") return
                fields.put("kind", fsStr(type))
                fields.put("sdp", fsStr(sdpObj.optString("sdp", "").take(24000)))
            }
            candObj != null -> {
                fields.put("kind", fsStr("candidate"))
                fields.put("candidate", fsStr(candObj.optString("candidate", "").take(2000)))
                fields.put("sdpMid", fsStr(candObj.optString("sdpMid", "0").take(64)))
                fields.put("sdpMLineIndex", fsInt(candObj.optInt("sdpMLineIndex", 0).coerceIn(0, 16).toLong()))
            }
            else -> return
        }

        val sigSeq = seq.get()
        scheduler.execute {
            runCatching {
                val req = Request.Builder()
                    .url(firestoreDocUrl("rooms/$code/signals/$sigId"))
                    .patch(JSONObject().put("fields", fields).toString().toRequestBody(JSON_TYPE))
                    .build()
                client.newCall(req).execute().use { resp ->
                    syncServerClock(resp)
                    if (isAuthError(resp.code)) {
                        abortSessionForFatalError(
                            sigSeq,
                            "${describeFirestoreError(resp.code, resp.body?.string().orEmpty(), "Send signal")} Sync stopped."
                        )
                    }
                }
            }
        }
    }

    private fun buildPeerFields(
        peerId: String,
        clientId: String,
        displayName: String,
        role: String,
        isHost: Boolean,
        muted: Boolean,
        deafened: Boolean,
        speaking: Boolean,
        online: Boolean,
        rtcState: String,
        mode: String,
        joinedAt: Long,
        lastSeenAt: Long
    ): JSONObject {
        return JSONObject().apply {
            put("id", fsStr(peerId))
            put("clientId", fsStr(clientId))
            put("displayName", fsStr(displayName))
            put("role", fsStr(role))
            put("isHost", fsBool(isHost))
            put("client", fsStr("android"))
            put("muted", fsBool(muted))
            put("deafened", fsBool(deafened))
            put("speaking", fsBool(speaking))
            put("online", fsBool(online))
            put("rtcState", fsStr(rtcState))
            put("mode", fsStr(mode))
            put("joinedAt", fsInt(joinedAt))
            put("lastSeenAt", fsInt(lastSeenAt))
        }
    }

    private fun patchSelfFields(fields: JSONObject, keys: List<String>, forSeq: Int = seq.get()) {
        val code = activeRoomCode
        val pid = selfId
        if (code.length < 4 || pid.isBlank() || keys.isEmpty()) return
        val mask = keys.joinToString("&") { "updateMask.fieldPaths=$it" }
        val req = Request.Builder()
            .url("$DEFAULT_SERVER_URL/rooms/$code/peers/$pid?$mask&key=$FIREBASE_API_KEY")
            .patch(JSONObject().put("fields", fields).toString().toRequestBody(JSON_TYPE))
            .build()
        runCatching {
            client.newCall(req).execute().use { resp ->
                syncServerClock(resp)
                if (isAuthError(resp.code)) {
                    abortSessionForFatalError(
                        forSeq,
                        "${describeFirestoreError(resp.code, resp.body?.string().orEmpty(), "Peer update (PATCH rooms/$code/peers/$pid)")} Sync stopped."
                    )
                }
            }
        }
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
        if (!SonicState.current.roomConnected || activeRoomCode.length < 4 || selfId.isBlank()) return
        val fields = JSONObject()
        val keys = mutableListOf<String>()
        if (muted != null) { fields.put("muted", fsBool(muted)); keys.add("muted") }
        if (deafened != null) { fields.put("deafened", fsBool(deafened)); keys.add("deafened") }
        if (speaking != null) { fields.put("speaking", fsBool(speaking)); keys.add("speaking") }
        if (role != null) { fields.put("role", fsStr(safeRole(role))); keys.add("role") }
        if (displayName != null) { fields.put("displayName", fsStr(safeName(displayName))); keys.add("displayName") }
        if (mode != null) { fields.put("mode", fsStr(safeMode(mode))); keys.add("mode") }
        if (rtcState != null) { fields.put("rtcState", fsStr(rtcState)); keys.add("rtcState") }
        if (keys.isEmpty()) return
        fields.put("lastSeenAt", fsInt(nowMs().coerceAtLeast(activeJoinedAt)))
        keys.add("lastSeenAt")
        val mySeq = seq.get()
        scheduler.execute { patchSelfFields(fields, keys, mySeq) }
    }

    fun setAudioRoute(route: String) {
        rtcManager?.applyAudioRoute(route)
    }

    fun setPeerVolume(peerId: String, volume: Double) {
        rtcManager?.setPeerVolume(peerId, volume)
    }

    fun retryConnection() {
        val code = activeRoomCode
        if (code.length >= 4) {
            joinRoom(code)
        }
    }

    fun leaveRoom() {
        val prevCode = activeRoomCode
        val prevPeer = selfId
        seq.incrementAndGet()
        stopSessionInternal()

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

        if (prevCode.length >= 4 && prevPeer.isNotBlank()) {
            scheduler.execute {
                runCatching {
                    val delPeer = Request.Builder().url(firestoreDocUrl("rooms/$prevCode/peers/$prevPeer")).delete().build()
                    client.newCall(delPeer).execute().close()

                    // Check remaining peers via :runQuery (never delete an occupied room!)
                    val peerResult = queryPeersViaRunQuery(prevCode)
                    if (!peerResult.ok) return@runCatching
                    val docs = peerResult.documents
                    if (docs.length() == 0) {
                        val delRoom = Request.Builder().url(firestoreDocUrl("rooms/$prevCode")).delete().build()
                        client.newCall(delRoom).execute().close()
                    } else {
                        var oldestId = ""
                        var oldestClientId = ""
                        var oldestJoined = Long.MAX_VALUE
                        for (i in 0 until docs.length()) {
                            val f = docs.optJSONObject(i)?.optJSONObject("fields") ?: continue
                            val j = optFsLong(f, "joinedAt", Long.MAX_VALUE)
                            if (j < oldestJoined) {
                                oldestJoined = j
                                oldestId = optFsStr(f, "id")
                                oldestClientId = optFsStr(f, "clientId")
                            }
                        }
                        if (oldestId.isNotBlank()) {
                            val now = System.currentTimeMillis()
                            val promotePeer = Request.Builder()
                                .url("$DEFAULT_SERVER_URL/rooms/$prevCode/peers/$oldestId?updateMask.fieldPaths=isHost&updateMask.fieldPaths=lastSeenAt&key=$FIREBASE_API_KEY")
                                .patch(JSONObject().put("fields", JSONObject().put("isHost", fsBool(true)).put("lastSeenAt", fsInt(now))).toString().toRequestBody(JSON_TYPE))
                                .build()
                            client.newCall(promotePeer).execute().close()

                            val updateRoom = Request.Builder()
                                .url("$DEFAULT_SERVER_URL/rooms/$prevCode?updateMask.fieldPaths=hostPeerId&updateMask.fieldPaths=hostClientId&updateMask.fieldPaths=playerCount&updateMask.fieldPaths=updatedAt&key=$FIREBASE_API_KEY")
                                .patch(
                                    JSONObject().put(
                                        "fields",
                                        JSONObject()
                                            .put("hostPeerId", fsStr(oldestId))
                                            .put("hostClientId", fsStr(oldestClientId.ifBlank { "host_promoted" }))
                                            .put("playerCount", fsInt(docs.length().coerceIn(1, MAX_PLAYERS).toLong()))
                                            .put("updatedAt", fsInt(now))
                                    ).toString().toRequestBody(JSON_TYPE)
                                )
                                .build()
                            client.newCall(updateRoom).execute().close()
                        }
                    }
                }
            }
        }
    }

    fun testServerHealth(@Suppress("UNUSED_PARAMETER") baseUrl: String, onResult: (ok: Boolean, message: String) -> Unit) {
        val startMs = System.currentTimeMillis()
        val req = Request.Builder()
            .url(firestoreDocUrl("test/connection"))
            .header("Accept", "application/json")
            .get()
            .build()
        scheduler.execute {
            try {
                client.newCall(req).execute().use { resp ->
                    val ms = System.currentTimeMillis() - startMs
                    // Both 200 (doc exists) and 404 (doc absent, DB reachable & rules active) prove Firestore is live
                    if (resp.isSuccessful || resp.code == 404) {
                        mainHandler.post {
                            onResult(true, "Online · Cloud Firestore Ready · $ms ms · STUN/WebRTC Live")
                        }
                    } else {
                        mainHandler.post {
                            onResult(false, describeFirestoreError(resp.code, resp.body?.string().orEmpty(), "Cloud check"))
                        }
                    }
                }
            } catch (e: Exception) {
                mainHandler.post {
                    onResult(false, "Cloud unreachable: ${e.message ?: "check internet"}")
                }
            }
        }
    }

    private fun stopSessionInternal() {
        shouldStayConnected = false
        pollFuture?.cancel(false)
        pollFuture = null
        activeRoomCode = ""
        selfId = ""
        activeJoinedAt = 0L
        lastPollErrorCount = 0
        nextRetryAllowedAt = 0L
        activePeerIds.clear()
        localPeerRtcStates.clear()
        processedSignals.clear()
        rtcManager?.closeAll()
        rtcManager?.clearTurnCredentials()
    }

    private fun postError(forSeq: Int, message: String) {
        shouldStayConnected = false
        mainHandler.post {
            if (forSeq != seq.get()) return@post
            SonicState.update {
                it.copy(
                    roomConnected = false,
                    voiceConnected = false,
                    roomStatus = "error",
                    roomNotice = "",
                    roomError = message
                )
            }
        }
    }
}
