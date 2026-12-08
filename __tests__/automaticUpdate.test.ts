import {
  DEFAULT_AUTOMATIC_UPDATE_PREFERENCES,
  type AutomaticUpdatePreferences,
} from '../src/feature/update/autoUpdatePolicy';
import {
  describeInstallationResult,
  runAutomaticUpdate,
  type AutomaticUpdateDependencies,
} from '../src/feature/update/automaticUpdate';
import type { ReleaseCheckResult, ReleaseInformation } from '../src/feature/update/releaseClient';
import type { UpdateInstallationResult } from '../src/feature/update/androidUpdater';

const NOW = 1_800_000_000_000;

const RELEASE: ReleaseInformation = {
  tagName: 'v0.1.1',
  versionCode: 9,
  versionName: '0.1.1',
  abi: 'arm64-v8a',
  apkDownloadUrl:
    'https://github.com/shenyunhang/error-workbench/releases/download/v0.1.1/error-workbench-0.1.1.apk',
  apkSizeBytes: 37_000_000,
  sha256: 'a'.repeat(64),
  releaseNotes: '',
  publishedAt: '2026-12-03T00:00:00Z',
};

const AVAILABLE: ReleaseCheckResult = {
  status: 'update-available',
  release: RELEASE,
  etag: 'etag-new',
};

/** 自动下载的终点：包已校验但不安装，等用户在设置页确认。 */
const READY_RESULT = {
  status: 'ready-to-install' as const,
  downloadedUpdate: {
    apkPath: '/external/files/update/error-workbench-install.apk',
    release: RELEASE,
  },
};

function createDependencies(
  overrides: Partial<AutomaticUpdateDependencies> = {},
): AutomaticUpdateDependencies & {
  written: AutomaticUpdatePreferences[];
  downloaded: ReleaseInformation[];
} {
  const written: AutomaticUpdatePreferences[] = [];
  const downloaded: ReleaseInformation[] = [];
  const dependencies: AutomaticUpdateDependencies = {
    now: () => NOW,
    readPreferences: () => ({ ...DEFAULT_AUTOMATIC_UPDATE_PREFERENCES }),
    writePreferences: value => {
      written.push(value);
    },
    checkLatest: async () => AVAILABLE,
    readNetworkType: async () => 'wifi',
    download: async release => {
      downloaded.push(release);
      return READY_RESULT;
    },
    ...overrides,
  };
  return { ...dependencies, written, downloaded };
}

describe('自动更新编排器', () => {
  it('WiFi 下自动完成检查与下载后停在待确认，并记录成功检查时间', async () => {
    const deps = createDependencies();
    const outcome = await runAutomaticUpdate(deps);
    expect(outcome).toEqual({
      status: 'download-result',
      release: RELEASE,
      downloadResult: READY_RESULT,
    });
    expect(deps.downloaded).toEqual([RELEASE]);
    expect(deps.written).toHaveLength(1);
    expect(deps.written[0].lastCheckedAt).toBe(NOW);
    expect(deps.written[0].lastCheckFailed).toBe(false);
  });

  it('蜂窝网络且仅 WiFi 时不下载，把 Release 留给界面', async () => {
    const deps = createDependencies({ readNetworkType: async () => 'cellular' });
    const outcome = await runAutomaticUpdate(deps);
    expect(outcome).toEqual({
      status: 'awaiting-user-action',
      release: RELEASE,
      reason: 'waiting-for-wifi',
    });
    expect(deps.downloaded).toHaveLength(0);
    // 没启动下载要按短间隔重试，否则每日节流会吞掉「联网后自动继续」。
    expect(deps.written).toHaveLength(2);
    expect(deps.written[1].lastCheckedAt).toBe(NOW);
    expect(deps.written[1].lastCheckFailed).toBe(true);
  });

  it('关闭自动下载时只提示，不发起下载', async () => {
    const deps = createDependencies({
      readPreferences: () => ({
        ...DEFAULT_AUTOMATIC_UPDATE_PREFERENCES,
        automaticDownloadEnabled: false,
      }),
    });
    const outcome = await runAutomaticUpdate(deps);
    expect(outcome).toEqual({
      status: 'awaiting-user-action',
      release: RELEASE,
      reason: 'manual',
    });
    expect(deps.downloaded).toHaveLength(0);
  });

  it('用户跳过的版本不再自动下载', async () => {
    const deps = createDependencies({
      readPreferences: () => ({
        ...DEFAULT_AUTOMATIC_UPDATE_PREFERENCES,
        skippedVersionCode: RELEASE.versionCode,
      }),
    });
    const outcome = await runAutomaticUpdate(deps);
    expect(outcome).toEqual({ status: 'skipped', release: RELEASE });
    expect(deps.downloaded).toHaveLength(0);
  });

  it('已是最新版时记录检查时间但不下载', async () => {
    const deps = createDependencies({
      checkLatest: async () => ({ status: 'up-to-date', etag: 'etag-same' }),
    });
    expect(await runAutomaticUpdate(deps)).toEqual({ status: 'up-to-date' });
    expect(deps.written[0].lastCheckFailed).toBe(false);
    expect(deps.downloaded).toHaveLength(0);
  });

  it('检查失败时标记失败，以便 1 小时后重试', async () => {
    const deps = createDependencies({
      checkLatest: async () => ({
        status: 'check-failed',
        reason: 'rate-limited',
        message: 'GitHub API 返回 HTTP 403，检查更新失败',
      }),
    });
    const outcome = await runAutomaticUpdate(deps);
    expect(outcome).toEqual({
      status: 'check-failed',
      message: 'GitHub API 返回 HTTP 403，检查更新失败',
    });
    expect(deps.written[0].lastCheckedAt).toBe(NOW);
    expect(deps.written[0].lastCheckFailed).toBe(true);
  });

  it('检查函数抛异常时转换为失败结果而不是让自动流程崩溃', async () => {
    const deps = createDependencies({
      checkLatest: async () => {
        throw new Error('网络不可用');
      },
    });
    expect(await runAutomaticUpdate(deps)).toEqual({
      status: 'check-failed',
      message: '网络不可用',
    });
    expect(deps.written[0].lastCheckFailed).toBe(true);
  });

  it('下载函数抛异常时返回 download-failed 结果', async () => {
    const deps = createDependencies({
      download: async () => {
        throw new Error('磁盘写入失败');
      },
    });
    expect(await runAutomaticUpdate(deps)).toEqual({
      status: 'download-result',
      release: RELEASE,
      downloadResult: { status: 'download-failed', message: '磁盘写入失败' },
    });
  });

  it('自动检查关闭时不发请求，手动强制检查仍执行', async () => {
    const disabled = createDependencies({
      readPreferences: () => ({
        ...DEFAULT_AUTOMATIC_UPDATE_PREFERENCES,
        automaticCheckEnabled: false,
      }),
    });
    expect(await runAutomaticUpdate(disabled)).toEqual({
      status: 'not-checked',
      reason: 'disabled',
    });
    expect(disabled.written).toHaveLength(0);
    expect(
      await runAutomaticUpdate({ ...disabled, forced: true }),
    ).toMatchObject({ status: 'download-result' });
  });

  it('间隔未到时不发请求', async () => {
    const deps = createDependencies({
      readPreferences: () => ({
        ...DEFAULT_AUTOMATIC_UPDATE_PREFERENCES,
        lastCheckedAt: NOW - 1_000,
      }),
    });
    expect(await runAutomaticUpdate(deps)).toEqual({
      status: 'not-checked',
      reason: 'throttled',
    });
    expect(deps.written).toHaveLength(0);
  });

  it('冷启动透传 startup 后间隔未到也检查，仍写回时间戳', async () => {
    const deps = createDependencies({
      readPreferences: () => ({
        ...DEFAULT_AUTOMATIC_UPDATE_PREFERENCES,
        lastCheckedAt: NOW - 1_000,
      }),
    });
    expect(await runAutomaticUpdate({ ...deps, startup: true })).toMatchObject({
      status: 'download-result',
    });
    expect(deps.written[0].lastCheckedAt).toBe(NOW);
    expect(deps.downloaded).toEqual([RELEASE]);
  });

  it('原生网络模块报错时按 unknown 放行下载', async () => {
    const deps = createDependencies({
      readNetworkType: async () => {
        throw new Error('模块未注册');
      },
    });
    expect(await runAutomaticUpdate(deps)).toEqual({
      status: 'download-result',
      release: RELEASE,
      downloadResult: READY_RESULT,
    });
  });
});

describe('安装结果到界面状态', () => {
  it('成功唤起安装器后不再展示更新按钮', () => {
    const result: UpdateInstallationResult = { status: 'installed' };
    expect(describeInstallationResult(result)).toEqual({
      phase: 'installed',
      message:
        '更新包 SHA-256 校验通过，已唤起系统安装器，请在弹窗中确认安装；升级完成后会自动重启',
      keepRelease: false,
    });
  });

  it('下载完成只进入待确认，不会被翻译成已安装', () => {
    const summary = describeInstallationResult(READY_RESULT);
    expect(summary.phase).toBe('awaiting-confirmation');
    expect(summary.keepRelease).toBe(true);
    expect(summary.message).toContain('0.1.1');
    expect(summary.message).toContain('立即安装');
    expect(summary.message).not.toContain('已唤起');
  });

  it('缺少安装未知应用权限时保留确认卡供重试', () => {
    const summary = describeInstallationResult({
      status: 'permission-required',
    });
    expect(summary).toMatchObject({
      phase: 'awaiting-confirmation',
      keepRelease: true,
    });
    expect(summary.message).toContain('立即安装');
  });

  it('校验和不一致时提示并保留 Release', () => {
    const summary = describeInstallationResult({
      status: 'checksum-mismatch',
      expected: 'b'.repeat(64),
      actual: 'c'.repeat(64),
    });
    expect(summary.phase).toBe('failed');
    expect(summary.keepRelease).toBe(true);
    expect(summary.message).toContain('SHA-256 不匹配');
  });

  it('后台下载仍在继续时提示可退出 App，并保留 Release 供恢复', () => {
    const summary = describeInstallationResult({
      status: 'background-pending',
    });
    expect(summary.phase).toBe('waiting');
    expect(summary.keepRelease).toBe(true);
    expect(summary.message).toContain('后台下载');
    expect(summary.message).toContain('回到前台');
  });
});
