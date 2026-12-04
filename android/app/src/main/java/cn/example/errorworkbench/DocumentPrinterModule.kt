package cn.example.errorworkbench

import android.annotation.SuppressLint
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.print.PrintAttributes
import android.print.PrintManager
import android.view.HapticFeedbackConstants
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.File

/**
 * 组卷打印：把 JS 生成的 HTML 装进一个离屏 WebView，加载完成后交给系统打印框架。
 * 系统打印对话框里可以选实体打印机，也可以选「另存为 PDF」，因此不需要任何
 * 存储权限，也不需要额外的 PDF 依赖。
 *
 * 同一模块顺带提供轻触觉反馈：View.performHapticFeedback 不需要 VIBRATE 权限。
 */
class DocumentPrinterModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    private val mainHandler = Handler(Looper.getMainLooper())

    /** 打印框架在对话框关闭前会持续回调 WebView 的打印适配器，必须持有引用。 */
    private var activeWebView: WebView? = null

    override fun getName(): String = MODULE_NAME

    @SuppressLint("SetJavaScriptEnabled")
    @ReactMethod
    fun printHtml(html: String, jobName: String, baseDirectory: String, promise: Promise) {
        val activity = reactContext.currentActivity
        if (activity == null) {
            promise.reject("PRINT_NO_ACTIVITY", "当前没有前台页面，无法打开打印对话框")
            return
        }
        mainHandler.post {
            try {
                activeWebView?.destroy()
                val webView = WebView(activity)
                webView.settings.javaScriptEnabled = false
                // 题目原图在 App 私有目录，靠 file:// 基址加载；只放开文件访问，不放开网络。
                webView.settings.allowFileAccess = true
                webView.settings.blockNetworkLoads = true
                var settled = false
                webView.webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(
                        view: WebView,
                        request: WebResourceRequest,
                    ): Boolean = true

                    override fun onPageFinished(view: WebView, url: String?) {
                        if (settled) {
                            return
                        }
                        settled = true
                        try {
                            val printManager =
                                activity.getSystemService(Context.PRINT_SERVICE) as PrintManager
                            val attributes = PrintAttributes.Builder()
                                .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
                                .setColorMode(PrintAttributes.COLOR_MODE_COLOR)
                                .build()
                            printManager.print(
                                jobName,
                                view.createPrintDocumentAdapter(jobName),
                                attributes,
                            )
                            promise.resolve(true)
                        } catch (error: Exception) {
                            promise.reject("PRINT_FAILED", error.message, error)
                        }
                    }
                }
                activeWebView = webView
                val baseUrl = "file://" + File(baseDirectory).absolutePath.trimEnd('/') + "/"
                webView.loadDataWithBaseURL(baseUrl, html, "text/html", "utf-8", null)
            } catch (error: Exception) {
                promise.reject("PRINT_FAILED", error.message, error)
            }
        }
    }

    @ReactMethod
    fun performHapticFeedback(kind: String) {
        val activity = reactContext.currentActivity ?: return
        mainHandler.post {
            // CONFIRM / REJECT 从 API 30 起才有；低版本统一回退到普通轻触。
            val supportsSemanticFeedback = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
            val constant = when {
                kind == "success" && supportsSemanticFeedback -> HapticFeedbackConstants.CONFIRM
                kind == "warning" && supportsSemanticFeedback -> HapticFeedbackConstants.REJECT
                kind == "selection" -> HapticFeedbackConstants.CLOCK_TICK
                else -> HapticFeedbackConstants.KEYBOARD_TAP
            }
            try {
                activity.window?.decorView?.performHapticFeedback(constant)
            } catch (_: Exception) {
                // 触觉反馈只是锦上添花，任何异常都不能影响主流程。
            }
        }
    }

    override fun invalidate() {
        mainHandler.post {
            activeWebView?.destroy()
            activeWebView = null
        }
        super.invalidate()
    }

    companion object {
        const val MODULE_NAME: String = "DocumentPrinter"
    }
}
