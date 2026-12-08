/// <reference types="node" />
/* 自更新覆盖安装完成后自动重启的静态接线与文案回归。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describeAutomaticUpdatePhase } from '../src/app/updateStatus';
import type { AutomaticUpdateViewState } from '../src/app/useAutomaticUpdate';

function readSource(relativePath: string): string {
  return readFileSync(join(__dirname, '..', relativePath), 'utf8').replace(
    /\r\n/g,
    '\n',
  );
}

const manifest = readSource('android/app/src/main/AndroidManifest.xml');
const controller = readSource(
  'android/app/src/main/java/cn/example/errorworkbench/UpdateRestartController.kt',
);
const installer = readSource(
  'android/app/src/main/java/cn/example/errorworkbench/ApkInstallerModule.kt',
);
const application = readSource(
  'android/app/src/main/java/cn/example/errorworkbench/MainApplication.kt',
);

describe('覆盖安装广播与本机标记', () => {
  test('静态接收者只监听 MY_PACKAGE_REPLACED，不对外部应用开放', () => {
    expect(manifest).toContain('android:name=".UpdateRestartReceiver"');
    expect(manifest).toContain(
      '<action android:name="android.intent.action.MY_PACKAGE_REPLACED" />',
    );
    const block = manifest.split('android:name=".UpdateRestartReceiver"')[1].split('</receiver>')[0];
    expect(block).toContain('android:exported="false"');
    expect(block).not.toContain('BOOT_COMPLETED');
    expect(controller).toContain('class UpdateRestartReceiver : BroadcastReceiver()');
    expect(controller).toContain('intent.action == Intent.ACTION_MY_PACKAGE_REPLACED');
    expect(controller).toContain('UpdateRestartController.onPackageReplaced(context)');
  });

  test('只有 App 自己唤起安装器才写标记，广播一律先消费掉', () => {
    expect(installer).toContain('UpdateRestartController.prepare(reactContext, apkPath)');
    expect(installer.indexOf('reactContext.startActivity(intent)')).toBeLessThan(
      installer.indexOf('UpdateRestartController.prepare('),
    );
    expect(controller).toContain('private const val PREFERENCES = "update_restart"');
    expect(controller).toContain('KEY_TARGET_VERSION_CODE');
    expect(controller).toContain('KEY_REQUESTED_AT');
    expect(controller).toContain('getPackageArchiveInfo(');
    expect(controller).toContain('stored.edit().clear().apply()');
    expect(controller).toContain('RESTART_WINDOW_MILLISECONDS');
    expect(controller).toContain('readInstalledVersionCode(context) < targetVersionCode');
    expect(readSource('src/app/useAutomaticUpdate.ts')).not.toContain('installApk(');
  });
});

describe('后台启动与通知兜底', () => {
  test('API 34 起创建方与发送方都 opt-in，低版本直接 startActivity', () => {
    expect(controller).toContain('Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE');
    expect(controller).toContain('context.startActivity(intent)');
    expect(controller).toContain(
      'pendingIntentCreatorBackgroundActivityStartMode',
    );
    expect(controller).toContain('pendingIntentBackgroundActivityStartMode');
    expect(controller).toContain('ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED');
    expect(controller).toContain('context.startIntentSender(');
  });

  test('启动被拦时留兜底通知，App 起来后取消', () => {
    expect(controller).toContain('showFallbackNotification(context)');
    expect(controller).toContain('areNotificationsEnabled()');
    expect(controller).toContain('setContentTitle("更新完成")');
    expect(controller).toContain('setAutoCancel(true)');
    expect(controller).toContain('fun cancelFallbackNotification(context: Context)');
    expect(application).toContain(
      'UpdateRestartController.cancelFallbackNotification(this)',
    );
    expect(application.indexOf('cancelFallbackNotification')).toBeLessThan(
      application.indexOf('loadReactNative(this)'),
    );
  });
});

describe('界面与文档口径', () => {
  test('状态文案写明升级完成后自动重启', () => {
    const state = {
      phase: 'installed',
      message: null,
      release: null,
      progressPercent: null,
      isBusy: false,
      pendingConfirmation: null,
    } as unknown as AutomaticUpdateViewState;
    expect(describeAutomaticUpdatePhase(state)).toBe(
      '已唤起系统安装器，升级完成后自动重启',
    );
    expect(readSource('src/feature/update/automaticUpdate.ts')).toContain(
      '升级完成后会自动重启',
    );
    expect(
      readSource('src/app/screens/settings/GitHubUpdatesSettings.tsx'),
    ).toContain('升级完成后 App 会自动重启');
  });

  test('README、架构文档与静态预览同步新口径', () => {
    const readme = readSource('README.md');
    expect(readme).toContain('UpdateRestartController.prepare()');
    expect(readme).toContain('UpdateRestartReceiver');
    expect(readme).toContain('MODE_BACKGROUND_ACTIVITY_START_ALLOWED');
    expect(readme).toContain('升级完成后自动重启');
    expect(readme).toContain('Android 不允许静默安装');
    const architecture = readSource('docs/architecture-design.md');
    expect(architecture).toContain('**升级完成后自动重启**');
    expect(architecture).toContain('__tests__/updateRestart.test.ts');
    expect(readSource('docs/ui-preview.html')).toContain('升级完成后自动重启');
  });
});
