package com.sonicedge.voice.audio

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.AutomaticGainControl
import android.media.audiofx.Equalizer
import android.media.audiofx.NoiseSuppressor
import kotlin.concurrent.thread
import kotlin.math.log10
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
    fun startMicMonitor(
        enableAec: Boolean,
        enableNs: Boolean,
        enableAgc: Boolean,
        onLevelDb: (Double) -> Unit,
        onError: (String) -> Unit
    ) {
        if (running) return

        val sampleRate = 48000
        val channelConfig = AudioFormat.CHANNEL_IN_MONO
        val encoding = AudioFormat.ENCODING_PCM_16BIT
        val minBuf = AudioRecord.getMinBufferSize(sampleRate, channelConfig, encoding)
        if (minBuf <= 0) {
            onError("Unsupported AudioRecord configuration on this device.")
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
            onError("Failed to initialize AudioRecord: ${t.message}")
            return
        }

        if (recorder.state != AudioRecord.STATE_INITIALIZED) {
            recorder.release()
            onError("AudioRecord could not initialize.")
            return
        }

        val sessionId = recorder.audioSessionId
        if (enableAec && AcousticEchoCanceler.isAvailable()) {
            aec = AcousticEchoCanceler.create(sessionId)?.apply { enabled = true }
        }
        if (enableNs && NoiseSuppressor.isAvailable()) {
            ns = NoiseSuppressor.create(sessionId)?.apply { enabled = true }
        }
        if (enableAgc && AutomaticGainControl.isAvailable()) {
            agc = AutomaticGainControl.create(sessionId)?.apply { enabled = true }
        }

        audioRecord = recorder
        running = true
        recorder.startRecording()

        captureThread = thread(name = "SonicEdge-Capture", priority = Thread.NORM_PRIORITY) {
            val buffer = ShortArray(minBuf)
            while (running) {
                val read = recorder.read(buffer, 0, buffer.size)
                if (read > 0) {
                    var sum = 0.0
                    for (i in 0 until read) {
                        val norm = buffer[i] / 32768.0
                        sum += norm * norm
                    }
                    val rms = sqrt(sum / read)
                    val db = if (rms > 1e-5) (20.0 * log10(rms)).coerceIn(-60.0, 0.0) else -60.0
                    onLevelDb(db)
                }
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
    }
}
