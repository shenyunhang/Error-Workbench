package cn.example.errorworkbench

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import java.util.Calendar

/**
 * 每日复习提醒。
 *
 * - 定时：AlarmManager 非精确闹钟（setAndAllowWhileIdle），不需要 SCHEDULE_EXACT_ALARM；
 *   系统可能把触发时间推迟几分钟，对「每天提醒一次」足够。
 * - 题数：原生侧不读 SQLite。JS 每次数据变化时把未来到期时间戳快照写进
 *   SharedPreferences，触发时按快照数出「今天结束前到期」的题数；没有待复习题就不打扰。
 * - 重启 / 覆盖安装 / 改系统时间后重新排下一次。
 */
object ReviewReminderScheduler {
    const val ACTION_FIRE = "cn.example.errorworkbench.REVIEW_REMINDER_FIRE"
    const val CHANNEL_ID = "review_reminder"
    const val EXTRA_OPEN_TAB = "open_tab"
    private const val PREFERENCES = "review_reminder"
    private const val KEY_ENABLED = "enabled"
    private const val KEY_HOUR = "hour"
    private const val KEY_MINUTE = "minute"
    private const val KEY_DUE_TIMESTAMPS = "due_timestamps"
    private const val KEY_SCOPE_LABEL = "scope_label"
    private const val REQUEST_CODE_FIRE = 4107
    private const val REQUEST_CODE_OPEN = 4108
    private const val NOTIFICATION_ID = 4109

    data class Configuration(val enabled: Boolean, val hour: Int, val minute: Int)

    private fun preferences(context: Context) =
        context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)

    fun readConfiguration(context: Context): Configuration {
        val stored = preferences(context)
        return Configuration(
            enabled = stored.getBoolean(KEY_ENABLED, false),
            hour = stored.getInt(KEY_HOUR, 19),
            minute = stored.getInt(KEY_MINUTE, 30),
        )
    }

    fun writeConfiguration(context: Context, configuration: Configuration) {
        preferences(context).edit()
            .putBoolean(KEY_ENABLED, configuration.enabled)
            .putInt(KEY_HOUR, configuration.hour.coerceIn(0, 23))
            .putInt(KEY_MINUTE, configuration.minute.coerceIn(0, 59))
            .apply()
    }

    fun writeDueSnapshot(context: Context, timestamps: List<Long>, scopeLabel: String) {
        preferences(context).edit()
            .putString(KEY_DUE_TIMESTAMPS, timestamps.joinToString(","))
            .putString(KEY_SCOPE_LABEL, scopeLabel)
            .apply()
    }

    fun countDueBefore(context: Context, deadline: Long): Int {
        val raw = preferences(context).getString(KEY_DUE_TIMESTAMPS, "") ?: ""
        if (raw.isEmpty()) {
            return 0
        }
        return raw.split(",").count { value -> (value.toLongOrNull() ?: Long.MAX_VALUE) <= deadline }
    }

    private fun firePendingIntent(context: Context): PendingIntent {
        val intent = Intent(context, ReviewReminderReceiver::class.java).setAction(ACTION_FIRE)
        return PendingIntent.getBroadcast(
            context,
            REQUEST_CODE_FIRE,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    fun nextTriggerAt(now: Long, hour: Int, minute: Int): Long {
        val calendar = Calendar.getInstance().apply {
            timeInMillis = now
            set(Calendar.HOUR_OF_DAY, hour)
            set(Calendar.MINUTE, minute)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }
        if (calendar.timeInMillis <= now) {
            calendar.add(Calendar.DAY_OF_YEAR, 1)
        }
        return calendar.timeInMillis
    }

    /** 按当前配置重排：关闭时取消，开启时排下一次触发。返回下一次触发时间，关闭时为 0。 */
    fun reschedule(context: Context): Long {
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pendingIntent = firePendingIntent(context)
        alarmManager.cancel(pendingIntent)
        val configuration = readConfiguration(context)
        if (!configuration.enabled) {
            return 0
        }
        val triggerAt = nextTriggerAt(
            System.currentTimeMillis(),
            configuration.hour,
            configuration.minute,
        )
        alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pendingIntent)
        return triggerAt
    }

    fun ensureChannel(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return
        }
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (manager.getNotificationChannel(CHANNEL_ID) != null) {
            return
        }
        val channel = NotificationChannel(
            CHANNEL_ID,
            "每日复习提醒",
            NotificationManager.IMPORTANCE_DEFAULT,
        ).apply {
            description = "每天在设定时间提醒今天待复习的错题数量"
        }
        manager.createNotificationChannel(channel)
    }

    private fun endOfToday(now: Long): Long {
        val calendar = Calendar.getInstance().apply {
            timeInMillis = now
            set(Calendar.HOUR_OF_DAY, 23)
            set(Calendar.MINUTE, 59)
            set(Calendar.SECOND, 59)
            set(Calendar.MILLISECOND, 999)
        }
        return calendar.timeInMillis
    }

    /** 闹钟触发：有待复习题才发通知；无论是否发出都排下一天。 */
    fun handleFire(context: Context) {
        try {
            val dueCount = countDueBefore(context, endOfToday(System.currentTimeMillis()))
            if (dueCount > 0) {
                postNotification(context, dueCount)
            }
        } finally {
            reschedule(context)
        }
    }

    fun postNotification(context: Context, dueCount: Int) {
        val notificationManager = NotificationManagerCompat.from(context)
        if (!notificationManager.areNotificationsEnabled()) {
            return
        }
        ensureChannel(context)
        val scopeLabel = preferences(context).getString(KEY_SCOPE_LABEL, "") ?: ""
        val openIntent = Intent(context, MainActivity::class.java).apply {
            putExtra(EXTRA_OPEN_TAB, "review")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        }
        val contentIntent = PendingIntent.getActivity(
            context,
            REQUEST_CODE_OPEN,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val title = if (scopeLabel.isEmpty()) "今天有 $dueCount 道错题待复习" else "$scopeLabel · 今天有 $dueCount 道错题待复习"
        val notification = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification_review)
            .setContentTitle(title)
            .setContentText("趁记忆还新鲜，花几分钟重做一遍吧")
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setContentIntent(contentIntent)
            .setAutoCancel(true)
            .build()
        try {
            notificationManager.notify(NOTIFICATION_ID, notification)
        } catch (_: SecurityException) {
            // Android 13+ 未授予 POST_NOTIFICATIONS 时静默跳过，设置页会显示需要开启。
        }
    }
}

class ReviewReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            ReviewReminderScheduler.ACTION_FIRE -> ReviewReminderScheduler.handleFire(context)
            Intent.ACTION_BOOT_COMPLETED,
            Intent.ACTION_MY_PACKAGE_REPLACED,
            Intent.ACTION_TIME_CHANGED,
            Intent.ACTION_TIMEZONE_CHANGED,
            -> ReviewReminderScheduler.reschedule(context)
        }
    }
}
