package com.sonicedge.voice.compat

import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build

data class DeviceCompatReport(
    val manufacturer: String,
    val model: String,
    val androidVersion: String,
    val sdkInt: Int,
    val connectedOutputs: List<String>,
    val oemGuidance: String
)

object DeviceCompatChecker {
    fun inspect(context: Context): DeviceCompatReport {
        val am = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val outputs = am.getDevices(AudioManager.GET_DEVICES_OUTPUTS).map { dev ->
            when (dev.type) {
                AudioDeviceInfo.TYPE_WIRED_HEADSET,
                AudioDeviceInfo.TYPE_WIRED_HEADPHONES -> "Wired 3.5mm Headset"
                AudioDeviceInfo.TYPE_USB_HEADSET,
                AudioDeviceInfo.TYPE_USB_DEVICE -> "USB-C Audio"
                AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
                AudioDeviceInfo.TYPE_BLUETOOTH_SCO -> "Bluetooth Audio (${dev.productName})"
                AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "Built-in Speaker"
                else -> dev.productName?.toString().orEmpty().ifBlank { "Output (${dev.type})" }
            }
        }.distinct()

        val brand = Build.MANUFACTURER.lowercase()
        val guidance = when {
            brand.contains("infinix") -> "Infinix XOS: Allow Display Over Other Apps and exclude SONIC EDGE from Game Mode auto-clean."
            brand.contains("xiaomi") || brand.contains("poco") || brand.contains("redmi") -> "Xiaomi/HyperOS: Also enable 'Display pop-up windows while running in background'."
            brand.contains("samsung") -> "Samsung One UI: Keep Game Booster power saving from stopping the overlay service."
            else -> "Verify AEC, NS, and Equalizer support live on this device."
        }

        return DeviceCompatReport(Build.MANUFACTURER, Build.MODEL, Build.VERSION.RELEASE ?: "?", Build.VERSION.SDK_INT, outputs, guidance)
    }
}
