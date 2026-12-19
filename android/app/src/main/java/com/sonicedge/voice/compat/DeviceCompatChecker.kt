package com.sonicedge.voice.compat

import android.app.ActivityManager
import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import android.view.WindowManager

data class DeviceCompatReport(
    val manufacturer: String,
    val brand: String,
    val model: String,
    val device: String,
    val board: String,
    val hardware: String,
    val socModel: String,
    val abis: String,
    val totalRamMb: Long,
    val availRamMb: Long,
    val androidVersion: String,
    val sdkInt: Int,
    val buildId: String,
    val securityPatch: String,
    val displayResolution: String,
    val displayDpi: Int,
    val refreshRateHz: Int,
    val sampleRateHz: Int,
    val framesPerBuffer: Int,
    val estBufferLatencyMs: Double,
    val connectedOutputs: List<String>,
    val oemGuidance: String,
    val allVariantTips: List<Pair<String, String>>
)

object DeviceCompatChecker {
    fun inspect(context: Context): DeviceCompatReport {
        val am = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val outputs = am.getDevices(AudioManager.GET_DEVICES_OUTPUTS).map { dev ->
            when (dev.type) {
                AudioDeviceInfo.TYPE_WIRED_HEADSET,
                AudioDeviceInfo.TYPE_WIRED_HEADPHONES -> "Wired 3.5mm Headset"
                AudioDeviceInfo.TYPE_USB_HEADSET,
                AudioDeviceInfo.TYPE_USB_DEVICE -> "USB-C Audio / DAC"
                AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
                AudioDeviceInfo.TYPE_BLUETOOTH_SCO -> "Bluetooth Audio (${dev.productName})"
                AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "Built-in Speaker"
                else -> dev.productName?.toString().orEmpty().ifBlank { "Output (${dev.type})" }
            }
        }.distinct()

        val actMgr = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val memInfo = ActivityManager.MemoryInfo()
        actMgr.getMemoryInfo(memInfo)
        val totalMb = memInfo.totalMem / (1024L * 1024L)
        val availMb = memInfo.availMem / (1024L * 1024L)

        val dm = context.resources.displayMetrics
        val wm = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
        @Suppress("DEPRECATION")
        val hz = runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                context.display?.refreshRate?.toInt() ?: wm.defaultDisplay.refreshRate.toInt()
            } else {
                wm.defaultDisplay.refreshRate.toInt()
            }
        }.getOrDefault(60)

        val sampleRate = am.getProperty(AudioManager.PROPERTY_OUTPUT_SAMPLE_RATE)?.toIntOrNull() ?: 48000
        val framesPerBuf = am.getProperty(AudioManager.PROPERTY_OUTPUT_FRAMES_PER_BUFFER)?.toIntOrNull() ?: 256
        val bufMs = (framesPerBuf.toDouble() / sampleRate.toDouble()) * 1000.0

        val soc = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            Build.SOC_MODEL.ifBlank { Build.HARDWARE }
        } else {
            Build.HARDWARE
        }

        val brandKey = Build.MANUFACTURER.lowercase()
        val guidance = when {
            brandKey.contains("infinix") -> "Infinix XOS: Allow Display Over Other Apps, enable Autostart, and exclude SONIC EDGE from Game Mode auto-clean."
            brandKey.contains("xiaomi") || brandKey.contains("poco") || brandKey.contains("redmi") -> "Xiaomi/HyperOS: Also enable 'Display pop-up windows while running in background' + No Restrictions battery."
            brandKey.contains("samsung") -> "Samsung One UI: Exclude from Sleeping Apps and keep Game Booster from pausing the foreground mic service."
            brandKey.contains("realme") || brandKey.contains("oppo") -> "Realme UI/ColorOS: Keep software noise gate active if hardware NS is missing; allow background activity."
            brandKey.contains("vivo") || brandKey.contains("iqoo") -> "Vivo/iQOO: Allow High Background Power Usage & Floating Window so Ultra Game Mode keeps the bubble."
            brandKey.contains("oneplus") -> "OnePlus OxygenOS: Set Battery Optimization to Don't Optimize and disable Dolby conflicts."
            brandKey.contains("google") -> "Google Pixel: Cleanest VOICE_COMMUNICATION routing; keep App Battery Usage Unrestricted."
            brandKey.contains("motorola") -> "Motorola: Allow Unrestricted background battery and silence-block exemptions in Moto Gametime."
            else -> "Verify AEC, NS, and Equalizer support live on this device and allow unrestricted background running."
        }

        val variantTips = listOf(
            "Infinix (XOS)" to "Display Over Apps + exclude from XOS Game Mode auto-clean.",
            "Xiaomi / POCO (HyperOS)" to "Enable 'Pop-up windows in background' + No Restrictions.",
            "Samsung (One UI)" to "Exclude from Sleeping Apps; disable Game Booster power pause.",
            "Realme / OPPO (ColorOS)" to "Allow background activity; use software gate if NS unavailable.",
            "Vivo / iQOO (Funtouch)" to "Enable High Background Power & Floating Window permission.",
            "OnePlus (OxygenOS)" to "Don't Optimize battery; disable Dolby Atmos during EQ tuning.",
            "Google Pixel" to "Unrestricted battery; clean hardware AEC/NS descriptors.",
            "Motorola (MyUX)" to "Unrestricted battery & Moto Gametime notification allow."
        )

        return DeviceCompatReport(
            manufacturer = Build.MANUFACTURER,
            brand = Build.BRAND,
            model = Build.MODEL,
            device = Build.DEVICE,
            board = Build.BOARD,
            hardware = Build.HARDWARE,
            socModel = soc,
            abis = Build.SUPPORTED_ABIS.joinToString(", "),
            totalRamMb = totalMb,
            availRamMb = availMb,
            androidVersion = Build.VERSION.RELEASE ?: "?",
            sdkInt = Build.VERSION.SDK_INT,
            buildId = Build.DISPLAY ?: Build.ID ?: "?",
            securityPatch = Build.VERSION.SECURITY_PATCH ?: "?",
            displayResolution = "${dm.widthPixels} × ${dm.heightPixels} px",
            displayDpi = dm.densityDpi,
            refreshRateHz = hz,
            sampleRateHz = sampleRate,
            framesPerBuffer = framesPerBuf,
            estBufferLatencyMs = bufMs,
            connectedOutputs = outputs,
            oemGuidance = guidance,
            allVariantTips = variantTips
        )
    }
}
