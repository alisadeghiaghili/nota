package com.nota.android.audio

import android.content.Intent
import android.os.Build
import android.util.Base64
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.nio.ByteBuffer
import java.nio.ByteOrder

@CapacitorPlugin(name = "MeetingAudio")
class MeetingAudioPlugin : Plugin() {

    @PluginMethod
    fun startCapture(call: PluginCall) {
        MeetingAudioService.onPcmChunk = { channel, floats ->
            val buf = ByteBuffer.allocate(floats.size * 4).order(ByteOrder.LITTLE_ENDIAN)
            for (f in floats) buf.putFloat(f)
            val payload = JSObject().apply {
                put("channel", channel)
                put("pcmBase64", Base64.encodeToString(buf.array(), Base64.NO_WRAP))
            }
            notifyListeners("pcmChunk", payload)
        }

        val intent = Intent(context, MeetingAudioService::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.startForegroundService(intent)
        } else {
            context.startService(intent)
        }
        call.resolve(JSObject().put("started", true))
    }

    @PluginMethod
    fun stopCapture(call: PluginCall) {
        MeetingAudioService.onPcmChunk = null
        context.stopService(Intent(context, MeetingAudioService::class.java))
        call.resolve(JSObject().put("stopped", true))
    }
}
