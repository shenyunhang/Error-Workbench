package cn.example.errorworkbench

import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          add(ApkInstallerPackage())
          add(UpdateDownloadManagerPackage())
          add(WorkbenchPlatformPackage())
        },
    )
  }

  override fun onCreate() {
    super.onCreate()
    // 自动重启已经成功，收掉广播里留的兜底通知。
    UpdateRestartController.cancelFallbackNotification(this)
    loadReactNative(this)
  }
}
