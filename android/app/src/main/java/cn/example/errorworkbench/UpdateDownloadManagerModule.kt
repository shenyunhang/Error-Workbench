package cn.example.errorworkbench

import android.app.DownloadManager
import android.content.Context
import android.net.Uri
import android.os.Build
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableMap
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream

/**
 * 用系统 DownloadManager 下载更新包。下载由系统进程承担，App 退到后台、
 * 锁屏或进程被回收都会继续；App 回来后 JS 侧 query 结果并校验 SHA-256。
 *
 * 目标文件落在 getExternalFilesDir(null)/update/ 下，与 RNFS 的
 * ExternalDirectoryPath/update 以及 FileProvider 的 external-files-path 一致，
 * 不需要任何运行时存储权限，也不需要前台服务。
 */
@Suppress("DEPRECATION")
class UpdateDownloadManagerModule(
    private val reactContext: ReactApplicationContext,
) : ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = MODULE_NAME

    private fun systemDownloadManager(): DownloadManager =
        reactContext.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager

    /**
     * 把 "update/xxx.apk" 这样的相对路径解析成外部专属目录下的真实文件。
     * 只接受「一层子目录 + 以 .apk 结尾的文件名」，拒绝任何路径穿越。
     * 返回 null 表示路径不合法，调用方负责 reject。
     */
    private fun resolveExternalFile(subPath: String): File? {
        val separatorIndex = subPath.indexOf('/')
        if (separatorIndex <= 0 || separatorIndex != subPath.lastIndexOf('/')) {
            return null
        }
        val subdirectory = subPath.substring(0, separatorIndex)
        val fileName = subPath.substring(separatorIndex + 1)
        if (
            subdirectory.contains("..") ||
            fileName.contains("..") ||
            !fileName.endsWith(".apk")
        ) {
            return null
        }
        val directory = reactContext.getExternalFilesDir(subdirectory) ?: return null
        return File(directory, fileName)
    }

    /**
     * 本机支持的 ABI，按系统给出的优先级排列。
     * JS 侧据此在同一版本的多个架构安装包里挑出能装的那个。
     */
    @ReactMethod
    fun supportedAbis(promise: Promise) {
        try {
            val abis = Arguments.createArray()
            for (abi in Build.SUPPORTED_ABIS) {
                abis.pushString(abi)
            }
            promise.resolve(abis)
        } catch (error: Exception) {
            promise.reject("SUPPORTED_ABIS_FAILED", error.message, error)
        }
    }

    /**
     * rangeStart 大于 0 时附带 Range 请求头，从断点继续下载。
     * GitHub 的下载直链是带签名的临时地址，断线重来必须换一条新直链，
     * 所以续传不能靠 DownloadManager 自己的重试，只能由 JS 侧重新入队。
     */
    @ReactMethod
    @Suppress("DEPRECATION")
    fun enqueue(
        url: String,
        destinationSubPath: String,
        wifiOnly: Boolean,
        title: String,
        description: String,
        rangeStart: Double,
        promise: Promise,
    ) {
        try {
            // setDestinationInExternalFilesDir 会把 subPath 整体当作一个 path segment
            // 交给 Uri.withAppendedPath，里面的 '/' 会被编码成 %2F。因此把目录交给
            // dirType，subPath 只放文件名：<external files>/update/<apk> 正好等于
            // RNFS.ExternalDirectoryPath/update/<apk>。
            val destination = resolveExternalFile(destinationSubPath)
            if (destination == null) {
                promise.reject("DOWNLOAD_ENQUEUE_FAILED", "下载目标路径不合法")
                return
            }
            val separatorIndex = destinationSubPath.indexOf('/')
            val subdirectory = destinationSubPath.substring(0, separatorIndex)
            val fileName = destinationSubPath.substring(separatorIndex + 1)
            destination.parentFile?.mkdirs()
            if (destination.exists() && !destination.delete()) {
                promise.reject("DOWNLOAD_ENQUEUE_FAILED", "无法替换旧更新包")
                return
            }

            val request = DownloadManager.Request(Uri.parse(url)).apply {
                setTitle(title)
                setDescription(description)
                setMimeType(APK_MIME_TYPE)
                setNotificationVisibility(
                    DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED,
                )
                setAllowedOverRoaming(false)
                if (wifiOnly) {
                    // 仅 WiFi：系统会在切到蜂窝网络时自动暂停，无需 App 在场。
                    setAllowedNetworkTypes(DownloadManager.Request.NETWORK_WIFI)
                } else {
                    setAllowedNetworkTypes(
                        DownloadManager.Request.NETWORK_WIFI or
                            DownloadManager.Request.NETWORK_MOBILE,
                    )
                }
                if (rangeStart >= 1.0) {
                    addRequestHeader("Range", "bytes=${rangeStart.toLong()}-")
                }
                setDestinationInExternalFilesDir(reactContext, subdirectory, fileName)
            }
            promise.resolve(systemDownloadManager().enqueue(request).toDouble())
        } catch (error: Exception) {
            promise.reject("DOWNLOAD_ENQUEUE_FAILED", error.message, error)
        }
    }

    /**
     * 把本次分片追加到累积文件末尾，返回累积文件的新长度（字节）。
     * 追加成功后删除分片，让下一次续传可以从一个干净的目标文件开始。
     *
     * DownloadManager 只能写自己的目标文件、无法追加，所以「已下载的部分」
     * 必须由我们自己攒在 .part.apk 里；分片文件即便只下了一半也是合法的
     * 字节前缀，照样并进来，弱网下的每一点进度都不浪费。
     */
    @ReactMethod
    fun appendFile(sourceSubPath: String, targetSubPath: String, promise: Promise) {
        try {
            val source = resolveExternalFile(sourceSubPath)
            val target = resolveExternalFile(targetSubPath)
            if (source == null || target == null) {
                promise.reject("DOWNLOAD_APPEND_FAILED", "分片合并路径不合法")
                return
            }
            if (!source.exists() || source.length() == 0L) {
                source.delete()
                promise.resolve(if (target.exists()) target.length().toDouble() else 0.0)
                return
            }
            target.parentFile?.mkdirs()
            FileOutputStream(target, true).use { output ->
                FileInputStream(source).use { input ->
                    input.copyTo(output, COPY_BUFFER_BYTES)
                }
                output.fd.sync()
            }
            source.delete()
            promise.resolve(target.length().toDouble())
        } catch (error: Exception) {
            promise.reject("DOWNLOAD_APPEND_FAILED", error.message, error)
        }
    }

    /** App 在前台时轮询；查询不到记录返回 unknown，由 JS 侧清理挂起状态。 */
    @ReactMethod
    fun query(downloadId: Double, promise: Promise) {
        try {
            val cursor = systemDownloadManager()
                .query(DownloadManager.Query().setFilterById(downloadId.toLong()))
            if (cursor == null || !cursor.moveToFirst()) {
                cursor?.close()
                promise.resolve(buildStatus("unknown", 0.0, 0.0, "下载记录不存在"))
                return
            }
            cursor.use {
                val status = readInt(it, DownloadManager.COLUMN_STATUS)
                val reason = readInt(it, DownloadManager.COLUMN_REASON)
                val written = readLong(it, DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR)
                val total = readLong(it, DownloadManager.COLUMN_TOTAL_SIZE_BYTES)
                promise.resolve(
                    buildStatus(
                        mapStatus(status),
                        written.toDouble(),
                        total.toDouble(),
                        describeReason(reason),
                    ),
                )
            }
        } catch (error: Exception) {
            promise.reject("DOWNLOAD_QUERY_FAILED", error.message, error)
        }
    }

    /** 成功后移除系统下载记录；运行中调用等价于取消下载。 */
    @ReactMethod
    fun remove(downloadId: Double, promise: Promise) {
        try {
            promise.resolve(systemDownloadManager().remove(downloadId.toLong()) > 0)
        } catch (error: Exception) {
            promise.reject("DOWNLOAD_REMOVE_FAILED", error.message, error)
        }
    }

    private fun readInt(cursor: android.database.Cursor, column: String): Int {
        val index = cursor.getColumnIndex(column)
        return if (index >= 0) cursor.getInt(index) else -1
    }

    private fun readLong(cursor: android.database.Cursor, column: String): Long {
        val index = cursor.getColumnIndex(column)
        return if (index >= 0) cursor.getLong(index) else 0L
    }

    private fun buildStatus(
        state: String,
        bytesWritten: Double,
        totalBytes: Double,
        reason: String,
    ): WritableMap = Arguments.createMap().apply {
        putString("state", state)
        putDouble("bytesWritten", bytesWritten)
        putDouble("totalBytes", totalBytes)
        putString("reason", reason)
    }

    private fun mapStatus(status: Int): String = when (status) {
        DownloadManager.STATUS_PENDING -> "pending"
        DownloadManager.STATUS_RUNNING -> "running"
        DownloadManager.STATUS_PAUSED -> "paused"
        DownloadManager.STATUS_SUCCESSFUL -> "successful"
        DownloadManager.STATUS_FAILED -> "failed"
        else -> "unknown"
    }

    private fun describeReason(reason: Int): String = when (reason) {
        DownloadManager.PAUSED_WAITING_TO_RETRY -> "等待重试"
        DownloadManager.PAUSED_WAITING_FOR_NETWORK -> "等待 WiFi"
        DownloadManager.PAUSED_QUEUED_FOR_WIFI -> "排队等待 WiFi"
        DownloadManager.ERROR_CANNOT_RESUME -> "无法续传"
        DownloadManager.ERROR_DEVICE_NOT_FOUND -> "存储空间不可用"
        DownloadManager.ERROR_FILE_ALREADY_EXISTS -> "目标文件已存在"
        DownloadManager.ERROR_FILE_ERROR -> "文件写入失败"
        DownloadManager.ERROR_HTTP_DATA_ERROR -> "HTTP 数据错误"
        DownloadManager.ERROR_INSUFFICIENT_SPACE -> "存储空间不足"
        DownloadManager.ERROR_TOO_MANY_REDIRECTS -> "重定向次数过多"
        DownloadManager.ERROR_UNHANDLED_HTTP_CODE -> "HTTP 状态码异常"
        else -> ""
    }

    companion object {
        const val MODULE_NAME: String = "UpdateDownloadManager"
        const val APK_MIME_TYPE: String = "application/vnd.android.package-archive"
        const val COPY_BUFFER_BYTES: Int = 64 * 1024
    }
}
