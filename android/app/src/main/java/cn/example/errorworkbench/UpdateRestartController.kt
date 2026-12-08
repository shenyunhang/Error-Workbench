package cn.example.errorworkbench

import android.app.ActivityOptions
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

/**
 * 自更新覆盖安装完成后的自动重启。
 *
 * - 只有 App 自己点「立即安装」唤起系统安装器时，install() 才会写本机标记；
 *   adb 覆盖安装、应用商店更新都不会写，收到广播也不会把 App 弹起来。
 * - 标记带目标 versionCode 与发起时间：超过 30 分钟或当前版本还没到目标版本，
 *   认为是陈旧标记或没装成功，清掉即可。
 * - 覆盖安装会杀掉原来的进程，系统安装器完成页不会自动拉起 App，因此靠
 *   ACTION_MY_PACKAGE_REPLACED 广播重新启动 MainActivity。
 * - Android 10+ 限制后台启动 Activity，14 (API 34) 起还要求 PendingIntent 的
 *   创建方与发送方显式 opt-in；被系统拦住时不会抛异常，只会在 logcat 里留记录，
 *   所以同时发一条「更新完成，点击打开」通知兜底，App 一启动就把它取消。
 */
object UpdateRestartController {
    private const val PREFERENCES = "update_restart"
    private const val KEY_TARGET_VERSION_CODE = "target_version_code"
    private const val KEY_REQUESTED_AT = "requested_at"
    private const val RESTART_WINDOW_MILLISECONDS = 30 * 60 * 1000L
    private const val CHANNEL_ID = "update_restart"
    private const val NOTIFICATION_ID = 4121
    private const val REQUEST_CODE_RESTART = 4122
    private const val REQUEST_CODE_NOTIFICATION = 4123

    private fun preferences(context: Context) =
        context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)

    /** 只有用户点过「立即安装」才调用；从 APK 读目标版本，避免改 JS 与原生接口签名。 */
    fun prepare(context: Context, apkPath: String) {
        val targetVersionCode = readArchiveVersionCode(context, apkPath)
        preferences(context).edit()
            .putLong(KEY_TARGET_VERSION_CODE, targetVersionCode)
            .putLong(KEY_REQUESTED_AT, System.currentTimeMillis())
            .apply()
    }

    @Suppress("DEPRECATION")
    private fun readArchiveVersionCode(context: Context, apkPath: String): Long =
        try {
            context.packageManager.getPackageArchiveInfo(apkPath, 0)?.versionCode?.toLong()
                ?: -1L
        } catch (_: Exception) {
            -1L
        }

    @Suppress("DEPRECATION")
    private fun readInstalledVersionCode(context: Context): Long =
        context.packageManager.getPackageInfo(context.packageName, 0).versionCode.toLong()

    /** 无论是否生效都把标记消费掉，避免下一次覆盖安装把它当成本次自更新。 */
    private fun consumePendingRestart(context: Context): Boolean {
        val stored = preferences(context)
        val requestedAt = stored.getLong(KEY_REQUESTED_AT, 0L)
        val targetVersionCode = stored.getLong(KEY_TARGET_VERSION_CODE, -1L)
        stored.edit().clear().apply()
        val now = System.currentTimeMillis()
        if (
            requestedAt <= 0L ||
            now < requestedAt ||
            now - requestedAt > RESTART_WINDOW_MILLISECONDS
        ) {
            return false
        }
        if (targetVersionCode >= 0L) {
            try {
                if (readInstalledVersionCode(context) < targetVersionCode) {
                    return false
                }
            } catch (_: Exception) {
                return false
            }
        }
        return true
    }

    fun onPackageReplaced(context: Context) {
        if (!consumePendingRestart(context)) {
            return
        }
        try {
            startMainActivity(context)
        } catch (_: Exception) {
            // 后台启动被系统拒绝时由下面的通知兜底。
        }
        showFallbackNotification(context)
    }

    private fun launchIntent(context: Context): Intent {
        val intent = context.packageManager.getLaunchIntentForPackage(context.packageName)
            ?: Intent(context, MainActivity::class.java)
        return intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }

    private fun startMainActivity(context: Context) {
        val intent = launchIntent(context)
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            context.startActivity(intent)
            return
        }
        // API 34 起：创建方与发送方都要授予后台启动 Activity 的权限。
        val creatorOptions = ActivityOptions.makeBasic().apply {
            pendingIntentCreatorBackgroundActivityStartMode =
                ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED
        }
        val sender = PendingIntent.getActivity(
            context,
            REQUEST_CODE_RESTART,
            intent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            creatorOptions.toBundle(),
        ).intentSender
        val sendOptions = ActivityOptions.makeBasic().apply {
            pendingIntentBackgroundActivityStartMode =
                ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED
        }
        context.startIntentSender(sender, null, 0, 0, 0, sendOptions.toBundle())
    }

    private fun ensureChannel(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return
        }
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (manager.getNotificationChannel(CHANNEL_ID) != null) {
            return
        }
        val channel = NotificationChannel(
            CHANNEL_ID,
            "更新完成",
            NotificationManager.IMPORTANCE_DEFAULT,
        ).apply {
            description = "自更新完成后，系统不允许自动重启时提示点一下打开"
        }
        manager.createNotificationChannel(channel)
    }

    private fun showFallbackNotification(context: Context) {
        val notificationManager = NotificationManagerCompat.from(context)
        if (!notificationManager.areNotificationsEnabled()) {
            return
        }
        ensureChannel(context)
        val contentIntent = PendingIntent.getActivity(
            context,
            REQUEST_CODE_NOTIFICATION,
            launchIntent(context),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notification = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification_review)
            .setContentTitle("更新完成")
            .setContentText("点这里打开错题工作台")
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setContentIntent(contentIntent)
            .setAutoCancel(true)
            .build()
        try {
            notificationManager.notify(NOTIFICATION_ID, notification)
        } catch (_: SecurityException) {
            // Android 13+ 未授予 POST_NOTIFICATIONS 时静默跳过。
        }
    }

    /** MainActivity 一起来就把兜底通知收掉，自动重启成功时用户不会看到多余通知。 */
    fun cancelFallbackNotification(context: Context) {
        try {
            NotificationManagerCompat.from(context).cancel(NOTIFICATION_ID)
        } catch (_: SecurityException) {
            // 通知权限被收回时忽略。
        }
    }
}

/** 静态注册在 AndroidManifest.xml，系统广播不受 exported=false 限制。 */
class UpdateRestartReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            UpdateRestartController.onPackageReplaced(context)
        }
    }
}
