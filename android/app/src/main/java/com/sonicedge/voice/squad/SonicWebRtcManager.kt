package com.sonicedge.voice.squad

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import org.json.JSONArray
import org.json.JSONObject
import org.webrtc.AudioSource
import org.webrtc.AudioTrack
import org.webrtc.DataChannel
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpReceiver
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.audio.JavaAudioDeviceModule
import java.util.concurrent.ConcurrentHashMap

/**
 * Real two-way native WebRTC audio manager for Android (interoperates with both
 * other Android APKs and Web/PWA browsers in the same SONIC EDGE room).
 */
class SonicWebRtcManager(
    context: Context,
    private val sendSignal: (targetId: String, signal: JSONObject) -> Unit,
    private val onPeerState: (peerId: String, state: String) -> Unit
) {
    private val appContext = context.applicationContext
    private val audioManager = appContext.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private val mainHandler = Handler(Looper.getMainLooper())

    private var factory: PeerConnectionFactory? = null
    private var audioSource: AudioSource? = null
    private var localTrack: AudioTrack? = null
    private var selfId: String = ""
    private var muted = false
    private var deafened = false
    private var currentRoute = "speaker"
    private var iceServers: List<PeerConnection.IceServer> = defaultIceServers()

    private val peerConnections = ConcurrentHashMap<String, PeerConnection>()
    private val pendingIce = ConcurrentHashMap<String, MutableList<IceCandidate>>()
    private val remoteTracks = ConcurrentHashMap<String, AudioTrack>()
    private val peerVolumes = ConcurrentHashMap<String, Double>()
    private val makingOffer = ConcurrentHashMap<String, Boolean>()

    companion object {
        @Volatile
        private var factoryInitialized = false

        private fun defaultIceServers(): List<PeerConnection.IceServer> {
            return listOf(
                PeerConnection.IceServer.builder("stun:stun.l.google.com:19302").createIceServer(),
                PeerConnection.IceServer.builder("stun:stun1.l.google.com:19302").createIceServer()
            )
        }
    }

    private fun isPlaceholder(value: String): Boolean {
        val lower = value.lowercase()
        return lower.contains("example.com") ||
            lower.contains("example.org") ||
            lower.contains("example.net") ||
            lower.contains("my_turn_") ||
            lower.contains("your_turn_") ||
            lower.contains("turn.placeholder") ||
            lower == "changeme" ||
            lower == "placeholder"
    }

    fun clearTurnCredentials() {
        iceServers = defaultIceServers()
    }

    fun setIceServersFromJson(arr: JSONArray?) {
        if (arr == null || arr.length() == 0) {
            iceServers = defaultIceServers()
            return
        }
        val list = mutableListOf<PeerConnection.IceServer>()
        val seen = mutableSetOf<String>()

        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            val stunUrls = mutableListOf<String>()
            val turnUrls = mutableListOf<String>()

            val rawList = mutableListOf<String>()
            val urlsArr = obj.optJSONArray("urls")
            if (urlsArr != null) {
                for (j in 0 until urlsArr.length()) {
                    val u = urlsArr.optString(j, "").trim()
                    if (u.isNotBlank()) rawList.add(u)
                }
            } else {
                val single = obj.optString("urls", "").trim()
                if (single.isNotBlank()) rawList.add(single)
            }

            for (u in rawList) {
                val lower = u.lowercase()
                if (isPlaceholder(u) || seen.contains(lower)) continue
                when {
                    lower.startsWith("stun:") || lower.startsWith("stuns:") -> {
                        seen.add(lower)
                        stunUrls.add(u)
                    }
                    lower.startsWith("turn:") || lower.startsWith("turns:") -> {
                        seen.add(lower)
                        turnUrls.add(u)
                    }
                }
            }

            // Never attach username/credential to STUN entries
            if (stunUrls.isNotEmpty()) {
                list.add(PeerConnection.IceServer.builder(stunUrls).createIceServer())
            }

            // Only add TURN/TURNS entries when both username and credential are present and real
            if (turnUrls.isNotEmpty()) {
                val user = obj.optString("username", "").trim()
                val cred = obj.optString("credential", "").trim()
                if (user.isNotBlank() && cred.isNotBlank() && !isPlaceholder(user) && !isPlaceholder(cred)) {
                    val builder = PeerConnection.IceServer.builder(turnUrls)
                        .setUsername(user)
                        .setPassword(cred)
                    list.add(builder.createIceServer())
                }
            }
        }
        iceServers = if (list.isNotEmpty()) list else defaultIceServers()
    }

    fun startSession(myPeerId: String, aec: Boolean, ns: Boolean, agc: Boolean, route: String) {
        selfId = myPeerId
        currentRoute = route
        ensureFactory(aec, ns)
        ensureLocalAudio(aec, ns, agc)
        applyAudioRoute(route)
    }

    private fun ensureFactory(aec: Boolean, ns: Boolean) {
        if (factory != null) return
        if (!factoryInitialized) {
            val opts = PeerConnectionFactory.InitializationOptions.builder(appContext)
                .setEnableInternalTracer(false)
                .createInitializationOptions()
            PeerConnectionFactory.initialize(opts)
            factoryInitialized = true
        }
        val adm = JavaAudioDeviceModule.builder(appContext)
            .setUseHardwareAcousticEchoCanceler(
                aec && JavaAudioDeviceModule.isBuiltInAcousticEchoCancelerSupported()
            )
            .setUseHardwareNoiseSuppressor(
                ns && JavaAudioDeviceModule.isBuiltInNoiseSuppressorSupported()
            )
            .createAudioDeviceModule()
        factory = PeerConnectionFactory.builder()
            .setAudioDeviceModule(adm)
            .createPeerConnectionFactory()
        adm.release()
    }

    private fun ensureLocalAudio(aec: Boolean, ns: Boolean, agc: Boolean) {
        val f = factory ?: return
        if (localTrack != null) return
        val constraints = MediaConstraints().apply {
            mandatory.add(MediaConstraints.KeyValuePair("googEchoCancellation", aec.toString()))
            mandatory.add(MediaConstraints.KeyValuePair("googAutoGainControl", agc.toString()))
            mandatory.add(MediaConstraints.KeyValuePair("googNoiseSuppression", ns.toString()))
            mandatory.add(MediaConstraints.KeyValuePair("googHighpassFilter", "true"))
        }
        val src = f.createAudioSource(constraints)
        val track = f.createAudioTrack("sonic_mic_${selfId.take(8)}", src)
        track.setEnabled(!muted && !deafened)
        audioSource = src
        localTrack = track
    }

    fun setMutedAndDeafened(isMuted: Boolean, isDeafened: Boolean) {
        muted = isMuted
        deafened = isDeafened
        runCatching { localTrack?.setEnabled(!muted && !deafened) }
        for ((peerId, track) in remoteTracks.entries) {
            val vol = if (deafened) 0.0 else (peerVolumes[peerId] ?: 1.0)
            runCatching { track.setVolume(vol) }
        }
    }

    fun setPeerVolume(peerId: String, volume: Double) {
        val clamped = volume.coerceIn(0.0, 1.5)
        peerVolumes[peerId] = clamped
        remoteTracks[peerId]?.let { t ->
            runCatching { t.setVolume(if (deafened) 0.0 else clamped) }
        }
    }

    @Suppress("DEPRECATION")
    @SuppressLint("MissingPermission")
    fun applyAudioRoute(route: String) {
        currentRoute = route
        runCatching {
            audioManager.mode = AudioManager.MODE_IN_COMMUNICATION
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val devs = audioManager.availableCommunicationDevices
                val target = when (route) {
                    "bluetooth" -> devs.firstOrNull {
                        it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO ||
                            it.type == AudioDeviceInfo.TYPE_BLE_HEADSET
                    } ?: devs.firstOrNull { it.type == AudioDeviceInfo.TYPE_WIRED_HEADSET }
                    "earpiece" -> devs.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE }
                    else -> devs.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
                }
                if (target != null) {
                    audioManager.setCommunicationDevice(target)
                } else {
                    audioManager.clearCommunicationDevice()
                }
            } else {
                when (route) {
                    "bluetooth" -> {
                        audioManager.isSpeakerphoneOn = false
                        audioManager.startBluetoothSco()
                        audioManager.isBluetoothScoOn = true
                    }
                    "earpiece" -> {
                        audioManager.isBluetoothScoOn = false
                        audioManager.stopBluetoothSco()
                        audioManager.isSpeakerphoneOn = false
                    }
                    else -> {
                        audioManager.isBluetoothScoOn = false
                        audioManager.stopBluetoothSco()
                        audioManager.isSpeakerphoneOn = true
                    }
                }
            }
        }
    }

    fun connectToPeer(peerId: String, shouldOffer: Boolean) {
        if (peerId.isBlank() || peerId == selfId) return
        val existing = peerConnections[peerId]
        if (existing != null) {
            if (shouldOffer) createAndSendOffer(peerId, existing, iceRestart = false)
            return
        }
        val f = factory ?: return
        val rtcConfig = PeerConnection.RTCConfiguration(iceServers).apply {
            sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
            iceTransportsType = PeerConnection.IceTransportsType.ALL
            tcpCandidatePolicy = PeerConnection.TcpCandidatePolicy.ENABLED
            keyType = PeerConnection.KeyType.ECDSA
            continualGatheringPolicy = PeerConnection.ContinualGatheringPolicy.GATHER_CONTINUALLY
            iceCandidatePoolSize = 4
        }

        val pc = f.createPeerConnection(rtcConfig, object : PeerConnection.Observer {
            override fun onSignalingChange(newState: PeerConnection.SignalingState?) {}

            override fun onIceConnectionChange(newState: PeerConnection.IceConnectionState?) {
                val mapped = when (newState) {
                    PeerConnection.IceConnectionState.CONNECTED,
                    PeerConnection.IceConnectionState.COMPLETED -> "connected"
                    PeerConnection.IceConnectionState.FAILED,
                    PeerConnection.IceConnectionState.DISCONNECTED,
                    PeerConnection.IceConnectionState.CLOSED -> "failed"
                    else -> "connecting"
                }
                onPeerState(peerId, mapped)

                if (newState == PeerConnection.IceConnectionState.FAILED) {
                    val polite = selfId < peerId
                    if (!polite) {
                        mainHandler.postDelayed({
                            val active = peerConnections[peerId] ?: return@postDelayed
                            createAndSendOffer(peerId, active, iceRestart = true)
                        }, 1800L)
                    }
                }
            }

            override fun onIceConnectionReceivingChange(receiving: Boolean) {}
            override fun onIceGatheringChange(newState: PeerConnection.IceGatheringState?) {}

            override fun onIceCandidate(candidate: IceCandidate?) {
                if (candidate == null) return
                val candJson = JSONObject().apply {
                    put("candidate", candidate.sdp)
                    put("sdpMid", candidate.sdpMid)
                    put("sdpMLineIndex", candidate.sdpMLineIndex)
                }
                sendSignal(peerId, JSONObject().put("candidate", candJson))
            }

            override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>?) {}
            override fun onAddStream(stream: MediaStream?) {}
            override fun onRemoveStream(stream: MediaStream?) {}
            override fun onDataChannel(dataChannel: DataChannel?) {}
            override fun onRenegotiationNeeded() {}

            override fun onAddTrack(receiver: RtpReceiver?, mediaStreams: Array<out MediaStream>?) {
                val track = receiver?.track()
                if (track is AudioTrack) {
                    track.setEnabled(true)
                    val vol = if (deafened) 0.0 else (peerVolumes[peerId] ?: 1.0)
                    track.setVolume(vol)
                    remoteTracks[peerId] = track
                }
            }
        }) ?: return

        localTrack?.let { track ->
            runCatching { pc.addTrack(track, listOf("sonic-edge-audio")) }
        }
        peerConnections[peerId] = pc
        onPeerState(peerId, "connecting")
        if (shouldOffer) {
            createAndSendOffer(peerId, pc, iceRestart = false)
        }
    }

    private fun createAndSendOffer(peerId: String, pc: PeerConnection, iceRestart: Boolean) {
        if (makingOffer[peerId] == true) return
        makingOffer[peerId] = true
        val constraints = MediaConstraints().apply {
            mandatory.add(MediaConstraints.KeyValuePair("OfferToReceiveAudio", "true"))
            if (iceRestart) {
                mandatory.add(MediaConstraints.KeyValuePair("IceRestart", "true"))
            }
        }
        pc.createOffer(object : SdpObserver {
            override fun onCreateSuccess(desc: SessionDescription?) {
                if (desc == null) {
                    makingOffer[peerId] = false
                    return
                }
                pc.setLocalDescription(object : SdpObserver {
                    override fun onCreateSuccess(p0: SessionDescription?) {}
                    override fun onSetSuccess() {
                        makingOffer[peerId] = false
                        val sdpJson = JSONObject().apply {
                            put("type", desc.type.canonicalForm())
                            put("sdp", desc.description)
                        }
                        sendSignal(peerId, JSONObject().put("sdp", sdpJson))
                    }
                    override fun onCreateFailure(error: String?) { makingOffer[peerId] = false }
                    override fun onSetFailure(error: String?) { makingOffer[peerId] = false }
                }, desc)
            }
            override fun onSetSuccess() {}
            override fun onCreateFailure(error: String?) { makingOffer[peerId] = false }
            override fun onSetFailure(error: String?) { makingOffer[peerId] = false }
        }, constraints)
    }

    fun handleSignal(fromId: String, signal: JSONObject) {
        if (fromId.isBlank() || fromId == selfId) return
        if (!peerConnections.containsKey(fromId)) {
            connectToPeer(fromId, shouldOffer = false)
        }
        val pc = peerConnections[fromId] ?: return

        val sdpObj = signal.optJSONObject("sdp")
        if (sdpObj != null) {
            val typeStr = sdpObj.optString("type", "").lowercase()
            val sdpStr = sdpObj.optString("sdp", "")
            if (sdpStr.isBlank()) return
            val sdpType = when (typeStr) {
                "offer" -> SessionDescription.Type.OFFER
                "answer" -> SessionDescription.Type.ANSWER
                "pranswer" -> SessionDescription.Type.PRANSWER
                else -> return
            }
            val desc = SessionDescription(sdpType, sdpStr)
            val isOffer = sdpType == SessionDescription.Type.OFFER
            val polite = selfId < fromId
            val collision = isOffer && (makingOffer[fromId] == true || pc.signalingState() != PeerConnection.SignalingState.STABLE)
            if (collision && !polite) return

            pc.setRemoteDescription(object : SdpObserver {
                override fun onCreateSuccess(p0: SessionDescription?) {}
                override fun onSetSuccess() {
                    flushPendingIce(fromId, pc)
                    if (isOffer) {
                        val ansConstraints = MediaConstraints().apply {
                            mandatory.add(MediaConstraints.KeyValuePair("OfferToReceiveAudio", "true"))
                        }
                        pc.createAnswer(object : SdpObserver {
                            override fun onCreateSuccess(answer: SessionDescription?) {
                                if (answer == null) return
                                pc.setLocalDescription(object : SdpObserver {
                                    override fun onCreateSuccess(p0: SessionDescription?) {}
                                    override fun onSetSuccess() {
                                        val json = JSONObject().apply {
                                            put("type", answer.type.canonicalForm())
                                            put("sdp", answer.description)
                                        }
                                        sendSignal(fromId, JSONObject().put("sdp", json))
                                    }
                                    override fun onCreateFailure(error: String?) {}
                                    override fun onSetFailure(error: String?) {}
                                }, answer)
                            }
                            override fun onSetSuccess() {}
                            override fun onCreateFailure(error: String?) {}
                            override fun onSetFailure(error: String?) {}
                        }, ansConstraints)
                    }
                }
                override fun onCreateFailure(error: String?) {}
                override fun onSetFailure(error: String?) {}
            }, desc)
            return
        }

        val candObj = signal.optJSONObject("candidate")
        if (candObj != null) {
            val sdpMid = candObj.optString("sdpMid", "audio")
            val mLine = candObj.optInt("sdpMLineIndex", 0)
            val candSdp = candObj.optString("candidate", "")
            if (candSdp.isBlank()) return
            val candidate = IceCandidate(sdpMid, mLine, candSdp)
            if (pc.remoteDescription != null) {
                runCatching { pc.addIceCandidate(candidate) }
            } else {
                val list = pendingIce.getOrPut(fromId) { mutableListOf() }
                if (list.size < 40) list.add(candidate)
            }
        }
    }

    private fun flushPendingIce(peerId: String, pc: PeerConnection) {
        val list = pendingIce.remove(peerId) ?: return
        for (c in list) {
            runCatching { pc.addIceCandidate(c) }
        }
    }

    fun removePeer(peerId: String) {
        pendingIce.remove(peerId)
        makingOffer.remove(peerId)
        remoteTracks.remove(peerId)
        peerConnections.remove(peerId)?.let { pc ->
            runCatching { pc.close() }
        }
    }

    @Suppress("DEPRECATION")
    fun closeAll() {
        for (pid in peerConnections.keys.toList()) {
            removePeer(pid)
        }
        runCatching { localTrack?.dispose() }
        localTrack = null
        runCatching { audioSource?.dispose() }
        audioSource = null
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                audioManager.clearCommunicationDevice()
            } else {
                audioManager.isBluetoothScoOn = false
                audioManager.stopBluetoothSco()
                audioManager.isSpeakerphoneOn = false
            }
            audioManager.mode = AudioManager.MODE_NORMAL
        }
    }
}
