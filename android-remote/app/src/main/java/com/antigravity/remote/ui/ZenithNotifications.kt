package com.antigravity.remote.ui

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

class ZenithNotifications(context: Context) {

    private val appContext = context.applicationContext

    init {
        ensureChannels()
    }

    private fun ensureChannels() {
        val manager = appContext.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            ?: return
        val channels = listOf(
            NotificationChannel(
                CHANNEL_APPROVALS,
                "Onay Bekleyen İşlemler",
                NotificationManager.IMPORTANCE_HIGH,
            ).apply {
                description = "Antigravity onay veya komut çalıştırma istekleri"
            },
            NotificationChannel(
                CHANNEL_TASKS,
                "Görev Durumu",
                NotificationManager.IMPORTANCE_DEFAULT,
            ).apply {
                description = "Gönderilen görevlerin tamamlanma bildirimleri"
            },
            NotificationChannel(
                CHANNEL_CONNECTION,
                "Bağlantı ve Hatalar",
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = "Bağlantı kopması, oturum süresi dolumu ve hata uyarıları"
            },
        )
        channels.forEach { manager.createNotificationChannel(it) }
    }

    fun notifyPendingApproval(title: String, preview: String?) {
        post(
            id = 2001,
            channel = CHANNEL_APPROVALS,
            title = title.ifBlank { "Onay Bekleniyor" },
            body = preview?.take(140) ?: "Antigravity işlem için onay bekliyor.",
            priority = NotificationCompat.PRIORITY_HIGH,
        )
    }

    fun notifyTaskCompleted(taskTitle: String) {
        post(
            id = 2002,
            channel = CHANNEL_TASKS,
            title = "Yanıt Alındı",
            body = taskTitle.take(120),
            priority = NotificationCompat.PRIORITY_DEFAULT,
        )
    }

    fun notifyConnectionError(title: String, detail: String) {
        post(
            id = 2003,
            channel = CHANNEL_CONNECTION,
            title = title,
            body = detail.take(140),
            priority = NotificationCompat.PRIORITY_LOW,
        )
    }

    private fun post(id: Int, channel: String, title: String, body: String, priority: Int) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                appContext,
                Manifest.permission.POST_NOTIFICATIONS,
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) return
        }

        val notification = NotificationCompat.Builder(appContext, channel)
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(priority)
            .setAutoCancel(true)
            .build()

        try {
            NotificationManagerCompat.from(appContext).notify(id, notification)
        } catch (_: SecurityException) {
            // Ignore when notification permission is disabled by user
        }
    }

    companion object {
        private const val CHANNEL_APPROVALS = "zenith_approvals"
        private const val CHANNEL_TASKS = "zenith_tasks"
        private const val CHANNEL_CONNECTION = "zenith_connection"
    }
}
