package cn.example.errorworkbench

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

/** 组卷打印与触觉反馈、每日复习提醒、本机 IP 查询、去手写前的题图裁剪。 */
class WorkbenchPlatformPackage : ReactPackage {

    override fun createNativeModules(
        reactContext: ReactApplicationContext,
    ): List<NativeModule> = listOf(
        DocumentPrinterModule(reactContext),
        ReviewReminderModule(reactContext),
        NetworkAddressModule(reactContext),
        ImageCropModule(reactContext),
    )

    override fun createViewManagers(
        reactContext: ReactApplicationContext,
    ): List<ViewManager<in Nothing, in Nothing>> = emptyList()
}
