package com.nota.android.audio

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioPlaybackCaptureConfiguration
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.projection.MediaProjection
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Android Foreground Service for uninterrupted 16 kHz mono dual-channel meeting capture:
 *  - Channel 0: Local Microphone (AudioRecord)
 *  - Channel 1: Internal App Audio (Android 10+ AudioPlaybackCaptureConfiguration via MediaProjection)
 */
class MeetingAudioService : Service() {

    private val running = AtomicBoolean(false)
    private var micRecord: AudioRecord? = null
    private var playbackRecord: AudioRecord? = null
    private var micThread: Thread? = null
    private var playbackThread: Thread? = null

    companion object {
        const val CHANNEL_ID = "meeting_ast_capture"
        const val NOTIFICATION_ID = 1042
        const val SAMPLE_RATE = 16000
        var onPcmChunk: ((channel: String, pcmFloat: FloatArray) -> Unit)? = null
        var activeProjection: MediaProjection? = null
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        createNotificationChannel()
        startForeground(NOTIFICATION_ID, buildNotification())
        if (running.compareAndSet(false, true)) {
            startMicCapture()
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && activeProjection != null) {
                startPlaybackCapture(activeProjection!!)
            }
        }
        return START_STICKY
    }

    private fun startMicCapture() {
        val minBuf = AudioRecord.getMinBufferSize(
            SAMPLE_RATE,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT
        )
        val record = AudioRecord(
            MediaRecorder.AudioSource.VOICE_COMMUNICATION,
            SAMPLE_RATE,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
            maxOf(minBuf, 6400)
        )
        micRecord = record
        record.startRecording()

        micThread = Thread {
            val shortBuf = ShortArray(1600) // 100ms at 16 kHz
            while (running.get()) {
                val read = record.read(shortBuf, 0, shortBuf.size)
                if (read > 0) {
                    val floats = FloatArray(read) { i -> shortBuf[i] / 32768.0f }
                    onPcmChunk?.invoke("mic", floats)
                }
            }
        }.apply { start() }
    }

    private fun startPlaybackCapture(projection: MediaProjection) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
        val config = AudioPlaybackCaptureConfiguration.Builder(projection)
            .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
            .addMatchingUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
            .build()
        val format = AudioFormat.Builder()
            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
            .setSampleRate(SAMPLE_RATE)
            .setChannelMask(AudioFormat.CHANNEL_IN_MONO)
            .build()

        val record = AudioRecord.Builder()
            .setAudioFormat(format)
            .setBufferSizeInBytes(6400)
            .setAudioPlaybackCaptureConfig(config)
            .build()
        playbackRecord = record
        record.startRecording()

        playbackThread = Thread {
            val shortBuf = ShortArray(1600)
            while (running.get()) {
                val read = record.read(shortBuf, 0, shortBuf.size)
                if (read > 0) {
                    val floats = FloatArray(read) { i -> shortBuf[i] / 32768.0f }
                    onPcmChunk?.invoke("system", floats)
                }
            }
        }.apply { start() }
    }

    override fun onDestroy() {
        running.set(false)
        micRecord?.stop()
        micRecord?.release()
        playbackRecord?.stop()
        playbackRecord?.release()
        activeProjection?.stop()
        activeProjection = null
        super.onDestroy()
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val mgr = getSystemService(NotificationManager::class.java)
            mgr.createNotificationChannel(
                NotificationChannel(CHANNEL_ID, "ضبط جلسه Nota", NotificationManager.IMPORTANCE_LOW)
            )
        }
    }

    private fun buildNotification(): Notification {
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("نُتا (Nota) فعال است")
            .setContentText("در حال ضبط و رونویسی آفلاین جلسه...")
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setOngoing(true)
            .build()
    }
}
