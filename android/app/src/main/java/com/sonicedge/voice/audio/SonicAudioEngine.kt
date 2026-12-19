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
import kotlin.math.log10
import kotlin.math.sin
import kotlin.math.sqrt

data class EffectAvailability(
    val echoCancelerAvailable: Boolean,
    val noiseSuppressorAvailable: Boolean,
    val autoGainControlAvailable: Boolean,
    val equalizerAvailable: Boolean
)

class SonicAudioEngine(private val context: Context) {

    private val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private var audioRecord: AudioRecord? = null
    private var aec: AcousticEchoCanceler? = null
    private var ns: NoiseSuppressor? = null
    private var agc: AutomaticGainControl? = null
    private var equalizer: Equalizer? = null
    private var captureThread: Thread? = null
    private var focusRequest: AudioFocusRequest? = null

    @Volatile
    private var running = false

    fun checkCapabilities(): EffectAvailability {
        return EffectAvailability(
            echoCancelerAvailable = AcousticEchoCanceler.isAvailable(),
            noiseSuppressorAvailable = NoiseSuppressor.isAvailable(),
            autoGainControlAvailable = AutomaticGainControl.isAvailable(),
            equalizerAvailable = runCatching {
                val eq = Equalizer(0, 0)
                val ok = eq.numberOfBands > 0
                eq.release()
                ok
            }.getOrDefault(false)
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
        runCatching {
            if (AcousticEchoCanceler.isAvailable()) {
                aec = AcousticEchoCanceler.create(sessionId)
            }
        }
        runCatching {
            if (NoiseSuppressor.isAvailable()) {
                ns = NoiseSuppressor.create(sessionId)
            }
        }
        runCatching {
            if (AutomaticGainControl.isAvailable()) {
                agc = AutomaticGainControl.create(sessionId)
            }
        }
        runCatching {
            equalizer = Equalizer(0, 0).apply { enabled = true }
        }

        audioRecord = recorder
        running = true
        applyLiveEffects()
        applyEqualizer(
            SonicState.current.bassDb,
            SonicState.current.midDb,
            SonicState.current.trebleDb
        )

        SonicState.update { it.copy(running = true, lastError = null) }
        recorder.startRecording()

        captureThread = thread(name = "SonicEdge-Capture", priority = Thread.NORM_PRIORITY) {
            val buffer = ShortArray(minBuf)
            var lastEmitMs = 0L
            while (running) {
                val read = recorder.read(buffer, 0, buffer.size)
                if (read > 0) {
                    val cfg = SonicState.current
                    val now = System.currentTimeMillis()
                    if (now - lastEmitMs < 65L) continue
                    lastEmitMs = now

                    if (cfg.muted || (cfg.pttEnabled && !cfg.pttHeld)) {
                        SonicState.update { it.copy(levelDb = -60.0, speaking = false) }
                        continue
                    }

                    var sum = 0.0
                    for (i in 0 until read) {
                        val norm = buffer[i] / 32768.0
                        sum += norm * norm
                    }
                    val rms = sqrt(sum / read)
                    val db = if (rms > 1e-5) (20.0 * log10(rms)).coerceIn(-60.0, 0.0) else -60.0
                    val isSpeaking = db >= cfg.gateThresholdDb
                    SonicState.update { it.copy(levelDb = db, speaking = isSpeaking) }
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
        thread(name = "SonicEdge-Chime") {
            runCatching {
                val sr = 44100
                val durationMs = 260
                val totalSamples = (sr * durationMs) / 1000
                val pcm = ShortArray(totalSamples)
                for (i in 0 until totalSamples) {
                    val t = i.toDouble() / sr
                    val freq = if (i < totalSamples / 2) 523.25 else 783.99
                    val env = when {
                        i < 400 -> i / 400.0
                        i > totalSamples - 1200 -> (totalSamples - i) / 1200.0
                        else -> 1.0
                    }.coerceIn(0.0, 1.0)
                    pcm[i] = (sin(2.0 * PI * freq * t) * 0.28 * env * 32767.0).toInt().toShort()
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
                            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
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
        SonicState.update { it.copy(running = false, speaking = false, levelDb = -60.0) }
    }
}
