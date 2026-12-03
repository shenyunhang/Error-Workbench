package cn.example.errorworkbench

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.File

class ApkInstallerModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = MODULE_NAME

    @ReactMethod
    fun canInstallUnknownSources(promise: Promise) {
        try {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
                promise.resolve(true)
                return
            }
            promise.resolve(reactContext.packageManager.canRequestPackageInstalls())
        } catch (error: Exception) {
            promise.reject("UNKNOWN_SOURCES_CHECK_FAILED", error.message, error)
        }
    }

    @ReactMethod
    fun openUnknownSourcesSettings() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return
        }
        val intent = Intent(
            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
            Uri.parse("package:${reactContext.packageName}"),
        ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        reactContext.startActivity(intent)
    }

    /** 自更新要用真实 versionCode 与 GitHub Release 的 version.json 比较。 */
    @ReactMethod
    @Suppress("DEPRECATION")
    fun getVersionCode(promise: Promise) {
        try {
            val packageInfo = reactContext.packageManager
                .getPackageInfo(reactContext.packageName, 0)
            promise.resolve(packageInfo.versionCode)
        } catch (error: Exception) {
            promise.reject("VERSION_CODE_LOOKUP_FAILED", error.message, error)
        }
    }

    @ReactMethod
    fun install(apkPath: String, promise: Promise) {
        try {
            val apkFile = File(apkPath)
            if (!apkFile.exists() || !apkFile.name.endsWith(".apk")) {
                promise.reject("APK_NOT_FOUND", "更新包不存在或不是 APK 文件")
                return
            }

            val authority = "${reactContext.packageName}.fileprovider"
            val contentUri = FileProvider.getUriForFile(reactContext, authority, apkFile)
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(contentUri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            reactContext.startActivity(intent)
            promise.resolve(true)
        } catch (error: Exception) {
            promise.reject("APK_INSTALL_FAILED", error.message, error)
        }
    }

    companion object {
        const val MODULE_NAME: String = "ApkInstaller"
    }
}
