package cn.example.errorworkbench

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray

/** JS 侧的复习提醒入口：配置、到期快照、通知开关查询与点击通知后的跳转目标。 */
class ReviewReminderModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = MODULE_NAME

    @ReactMethod
    fun configure(enabled: Boolean, hour: Int, minute: Int, promise: Promise) {
        try {
            ReviewReminderScheduler.writeConfiguration(
                reactContext,
                ReviewReminderScheduler.Configuration(enabled, hour, minute),
            )
            if (enabled) {
                ReviewReminderScheduler.ensureChannel(reactContext)
            }
            promise.resolve(ReviewReminderScheduler.reschedule(reactContext).toDouble())
        } catch (error: Exception) {
            promise.reject("REMINDER_CONFIGURE_FAILED", error.message, error)
        }
    }

    @ReactMethod
    fun getConfiguration(promise: Promise) {
        try {
            val configuration = ReviewReminderScheduler.readConfiguration(reactContext)
            val result = Arguments.createMap().apply {
                putBoolean("enabled", configuration.enabled)
                putInt("hour", configuration.hour)
                putInt("minute", configuration.minute)
            }
            promise.resolve(result)
        } catch (error: Exception) {
            promise.reject("REMINDER_READ_FAILED", error.message, error)
        }
    }

    @ReactMethod
    fun updateDueSnapshot(timestamps: ReadableArray, scopeLabel: String, promise: Promise) {
        try {
            val values = ArrayList<Long>(timestamps.size())
            for (index in 0 until timestamps.size()) {
                values.add(timestamps.getDouble(index).toLong())
            }
            ReviewReminderScheduler.writeDueSnapshot(reactContext, values, scopeLabel)
            promise.resolve(values.size)
        } catch (error: Exception) {
            promise.reject("REMINDER_SNAPSHOT_FAILED", error.message, error)
        }
    }

    @ReactMethod
    fun areNotificationsEnabled(promise: Promise) {
        try {
            promise.resolve(NotificationManagerCompat.from(reactContext).areNotificationsEnabled())
        } catch (error: Exception) {
            promise.reject("NOTIFICATION_STATE_FAILED", error.message, error)
        }
    }

    @ReactMethod
    fun openNotificationSettings() {
        val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, reactContext.packageName)
        } else {
            Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:${reactContext.packageName}"),
            )
        }
        reactContext.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    /** 立即发一条测试通知，便于用户确认系统没有拦截。 */
    @ReactMethod
    fun sendTestNotification(dueCount: Int, promise: Promise) {
        try {
            ReviewReminderScheduler.postNotification(reactContext, dueCount.coerceAtLeast(1))
            promise.resolve(true)
        } catch (error: Exception) {
            promise.reject("NOTIFICATION_POST_FAILED", error.message, error)
        }
    }

    /** 读取并清除「点通知打开 App」带来的目标页；没有时返回 null。 */
    @ReactMethod
    fun consumeLaunchTarget(promise: Promise) {
        val intent = reactContext.currentActivity?.intent
        val target = intent?.getStringExtra(ReviewReminderScheduler.EXTRA_OPEN_TAB)
        intent?.removeExtra(ReviewReminderScheduler.EXTRA_OPEN_TAB)
        promise.resolve(target)
    }

    companion object {
        const val MODULE_NAME: String = "ReviewReminder"
    }
}
