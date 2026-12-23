package com.sonicedge.voice.audio

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.AutomaticGainControl
import android.media.audiofx.Equalizer
import android.media.audiofx.NoiseSuppressor
import kotlin.concurrent.thread
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.log10
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

data class EffectAvailability(
    val echoCancelerAvailable: Boolean,
    val noiseSuppressorAvailable: Boolean,
    val autoGainControlAvailable: Boolean,
    val equalizerAvailable: Boolean,
    val eqBandCount: Int,
    val eqRangeDb: String
)

class SonicAudioEngine(private val context: Context) {

    private val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private var audioRecord: AudioRecord? = null
    private var monitorTrack: AudioTrack? = null
    private var aec: AcousticEchoCanceler? = null
    private var ns: NoiseSuppressor? = null
    private var agc: AutomaticGainControl? = null
    private var equalizer: Equalizer? = null
    private var captureThread: Thread? = null
    private var focusRequest: AudioFocusRequest? = null

    @Volatile
    private var running = false

    fun checkCapabilities(): EffectAvailability {
        var bandCount = 0
        var rangeText = "Unavailable"
        val eqOk = runCatching {
            val eq = Equalizer(0, 0)
            bandCount = eq.numberOfBands.toInt()
            val minDb = eq.bandLevelRange[0] / 100
            val maxDb = eq.bandLevelRange[1] / 100
            rangeText = "${minDb}..+${maxDb} dB"
            eq.release()
            bandCount > 0
        }.getOrDefault(false)

        return EffectAvailability(
            echoCancelerAvailable = AcousticEchoCanceler.isAvailable(),
            noiseSuppressorAvailable = NoiseSuppressor.isAvailable(),
            autoGainControlAvailable = AutomaticGainControl.isAvailable(),
            equalizerAvailable = eqOk,
            eqBandCount = bandCount,
            eqRangeDb = rangeText
        )
    }

    @SuppressLint("MissingPermission")
    fun startMicMonitor(onError: (String) -> Unit = {}) {
        if (running) {
            applyLiveEffects()
            return
        }

        val sampleRate = 48000
        val channelConfig = AudioFormat.CHANNEL_IN_MONO
        val encoding = AudioFormat.ENCODING_PCM_16BIT
        val minBuf = AudioRecord.getMinBufferSize(sampleRate, channelConfig, encoding)
        if (minBuf <= 0) {
            val msg = "Unsupported AudioRecord config on this device."
            SonicState.update { it.copy(running = false, speaking = false, lastError = msg) }
            onError(msg)
            return
        }

        requestAudioFocus()

        val recorder = try {
            AudioRecord(
                MediaRecorder.AudioSource.VOICE_COMMUNICATION,
                sampleRate,
                channelConfig,
                encoding,
                minBuf * 2
            )
        } catch (t: Throwable) {
            val msg = "Mic failed to start: ${t.message}"
            SonicState.update { it.copy(running = false, speaking = false, lastError = msg) }
            onError(msg)
            return
        }

        if (recorder.state != AudioRecord.STATE_INITIALIZED) {
            recorder.release()
            val msg = "AudioRecord could not initialize."
            SonicState.update { it.copy(running = false, speaking = false, lastError = msg) }
            onError(msg)
            return
        }

        val sessionId = recorder.audioSessionId
        runCatching { if (AcousticEchoCanceler.isAvailable()) aec = AcousticEchoCanceler.create(sessionId) }
        runCatching { if (NoiseSuppressor.isAvailable()) ns = NoiseSuppressor.create(sessionId) }
        runCatching { if (AutomaticGainControl.isAvailable()) agc = AutomaticGainControl.create(sessionId) }
        runCatching { equalizer = Equalizer(0, 0).apply { enabled = true } }

        val outMinBuf = AudioTrack.getMinBufferSize(sampleRate, AudioFormat.CHANNEL_OUT_MONO, encoding)
        monitorTrack = runCatching {
            AudioTrack.Builder()
                .setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build()
                )
                .setAudioFormat(
                    AudioFormat.Builder()
                        .setEncoding(encoding)
                        .setSampleRate(sampleRate)
                        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                        .build()
                )
                .setBufferSizeInBytes((outMinBuf * 2).coerceAtLeast(minBuf))
                .setTransferMode(AudioTrack.MODE_STREAM)
                .build()
                .also { it.play() }
        }.getOrNull()

        audioRecord = recorder
        running = true
        applyLiveEffects()
        applyEqualizer(
            SonicState.current.bassDb,
            SonicState.current.midDb,
            SonicState.current.trebleDb + ((SonicState.current.footstepClarityPct * 4) / 100)
        )

        SonicState.update { it.copy(running = true, lastError = null) }
        recorder.startRecording()

        captureThread = thread(name = "SonicEdge-Capture", priority = Thread.NORM_PRIORITY) {
            val buffer = ShortArray(minBuf)
            val outBuffer = ShortArray(minBuf)
            var lastEmitMs = 0L
            var prevIn = 0.0
            var prevHp = 0.0
            var prevLp = 0.0

            while (running) {
                val read = recorder.read(buffer, 0, buffer.size)
                if (read > 0) {
                    val cfg = SonicState.current
                    val boostGain = 10.0.pow(cfg.micBoostDb.coerceIn(0, 18) / 20.0)
                    val outGain = 10.0.pow(cfg.outputGainDb.coerceIn(-6, 3) / 20.0)
                    val effectiveMuted = cfg.muted || cfg.deafened || (cfg.pttEnabled && !cfg.pttHeld)

                    // First-order RC high-pass filter coefficient for adjustable rumble cut
                    val hpFreq = cfg.highPassHz.coerceIn(40, 250).toDouble()
                    val dt = 1.0 / sampleRate
                    val rc = 1.0 / (2.0 * PI * hpFreq)
                    val hpAlpha = rc / (rc + dt)

                    var sum = 0.0
                    var limitedThisBlock = false

                    for (i in 0 until read) {
                        var x = (buffer[i] / 32768.0) * boostGain
                        // High-pass rumble cut
                        val hp = hpAlpha * (prevHp + x - prevIn)
                        prevIn = x
                        prevHp = hp
                        x = hp

                        // Subtle voice changer coloration
                        when (cfg.voiceChanger) {
                            "deep" -> {
                                prevLp += 0.14 * (x - prevLp)
                                x = prevLp * 1.35
                            }
                            "sharp" -> {
                                prevLp += 0.25 * (x - prevLp)
                                x = (x - prevLp * 0.45) * 1.3
                            }
                            "radio" -> {
                                prevLp += 0.18 * (x - prevLp)
                                x = (prevLp * 1.4).coerceIn(-0.42, 0.42) * 1.25
                            }
                        }

                        // Soft safety peak limiter
                        if (cfg.limiterEnabled && abs(x) > 0.84) {
                            val sign = if (x >= 0.0) 1.0 else -1.0
                            x = sign * (0.84 + (abs(x) - 0.84) * 0.12).coerceAtMost(0.95)
                            limitedThisBlock = true
                        }

                        sum += x * x
                        outBuffer[i] = if (effectiveMuted) 0 else ((x * outGain).coerceIn(-0.98, 0.98) * 32767.0).toInt().toShort()
                    }

                    // Optional headphone sidetone monitor (keep OFF on open speakers!)
                    if (cfg.monitorEnabled && !effectiveMuted && !cfg.deafened) {
                        monitorTrack?.write(outBuffer, 0, read, AudioTrack.WRITE_NON_BLOCKING)
                    }

                    val now = System.currentTimeMillis()
                    if (now - lastEmitMs < 65L) continue
                    lastEmitMs = now

                    if (effectiveMuted) {
                        SonicState.update { it.copy(levelDb = -60.0, speaking = false, limiterActive = false) }
                        continue
                    }

                    val rms = sqrt(sum / read)
                    val db = if (rms > 1e-5) (20.0 * log10(rms)).coerceIn(-60.0, 0.0) else -60.0
                    val isSpeaking = db >= cfg.gateThresholdDb
                    SonicState.update { it.copy(levelDb = db, speaking = isSpeaking, limiterActive = limitedThisBlock) }
                }
            }
        }
    }

    fun applyLiveEffects() {
        val cfg = SonicState.current
        runCatching { aec?.enabled = cfg.aecEnabled }
        runCatching { ns?.enabled = cfg.nsEnabled }
        runCatching { agc?.enabled = cfg.agcEnabled }
    }

    fun applyEqualizer(bassDb: Int, midDb: Int, trebleDb: Int) {
        val eq = equalizer ?: runCatching {
            Equalizer(0, 0).apply { enabled = true }.also { equalizer = it }
        }.getOrNull() ?: return

        runCatching {
            val bands = eq.numberOfBands.toInt()
            if (bands <= 0) return@runCatching
            val minMb = eq.bandLevelRange[0].toInt()
            val maxMb = eq.bandLevelRange[1].toInt()

            for (i in 0 until bands) {
                val ratio = if (bands == 1) 0.5f else i.toFloat() / (bands - 1).toFloat()
                val targetDb = when {
                    ratio < 0.34f -> bassDb
                    ratio < 0.67f -> midDb
                    else -> trebleDb
                }
                val targetMb = (targetDb * 100).coerceIn(minMb, maxMb).toShort()
                eq.setBandLevel(i.toShort(), targetMb)
            }
        }
    }

    fun playTestChime() {
        playDirectionalChime("center")
    }

    /**
     * Synthesizes a stereo directional chime honoring the active Headphone Balance & Stereo Width.
     */
    fun playDirectionalChime(channel: String) {
        thread(name = "SonicEdge-Chime") {
            runCatching {
                val cfg = SonicState.current
                val sr = 44100
                val durationMs = 300
                val frames = (sr * durationMs) / 1000
                val pcm = ShortArray(frames * 2) // Stereo L/R interleaved

                val baseFreq = when (channel) {
                    "left" -> 440.0
                    "right" -> 659.25
                    else -> 523.25
                }
                val width = (cfg.stereoWidthPct.coerceIn(0, 150) / 100.0).coerceAtMost(1.0)
                val bal = cfg.balancePct.coerceIn(-100, 100) / 100.0

                val baseL = when (channel) {
                    "left" -> 1.0
                    "right" -> 1.0 - width
                    else -> 0.85
                }
                val baseR = when (channel) {
                    "right" -> 1.0
                    "left" -> 1.0 - width
                    else -> 0.85
                }
                val leftGain = (baseL * (1.0 - bal.coerceAtLeast(0.0))).coerceIn(0.0, 1.0)
                val rightGain = (baseR * (1.0 + bal.coerceAtMost(0.0))).coerceIn(0.0, 1.0)

                for (i in 0 until frames) {
                    val t = i.toDouble() / sr
                    val freq = if (i < frames / 2) baseFreq else baseFreq * 1.25
                    val env = when {
                        i < 420 -> i / 420.0
                        i > frames - 1400 -> (frames - i) / 1400.0
                        else -> 1.0
                    }.coerceIn(0.0, 1.0)
                    val s = sin(2.0 * PI * freq * t) * 0.30 * env
                    pcm[i * 2] = (s * leftGain * 32767.0).toInt().toShort()
                    pcm[i * 2 + 1] = (s * rightGain * 32767.0).toInt().toShort()
                }

                val track = AudioTrack.Builder()
                    .setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                            .build()
                    )
                    .setAudioFormat(
                        AudioFormat.Builder()
                            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                            .setSampleRate(sr)
                            .setChannelMask(AudioFormat.CHANNEL_OUT_STEREO)
                            .build()
                    )
                    .setBufferSizeInBytes(pcm.size * 2)
                    .setTransferMode(AudioTrack.MODE_STATIC)
                    .build()

                track.write(pcm, 0, pcm.size)
                track.play()
                Thread.sleep(durationMs + 80L)
                track.stop()
                track.release()
            }
        }
    }

    private fun requestAudioFocus() {
        val attrs = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build()
        val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
            .setAudioAttributes(attrs)
            .setOnAudioFocusChangeListener { change ->
                if (change == AudioManager.AUDIOFOCUS_LOSS) stop()
            }
            .build()
        focusRequest = req
        audioManager.requestAudioFocus(req)
    }

    fun stop() {
        running = false
        captureThread?.join(250)
        captureThread = null
        monitorTrack?.runCatching { stop(); release() }; monitorTrack = null
        aec?.runCatching { release() }; aec = null
        ns?.runCatching { release() }; ns = null
        agc?.runCatching { release() }; agc = null
        equalizer?.runCatching { release() }; equalizer = null
        audioRecord?.runCatching {
            if (recordingState == AudioRecord.RECORDSTATE_RECORDING) stop()
            release()
        }
        audioRecord = null
        focusRequest?.let { audioManager.abandonAudioFocusRequest(it) }
        focusRequest = null
        SonicState.update { it.copy(running = false, speaking = false, limiterActive = false, levelDb = -60.0) }
    }
}
