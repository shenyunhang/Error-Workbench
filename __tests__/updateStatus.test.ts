import {
  describeAutomaticUpdateBadge,
  describeAutomaticUpdatePhase,
  isAutomaticUpdateAvailable,
} from '../src/app/updateStatus';
import type { AutomaticUpdateViewState } from '../src/app/useAutomaticUpdate';

function makeState(
  overrides: Partial<AutomaticUpdateViewState> = {},
): AutomaticUpdateViewState {
  return {
    phase: 'idle',
    message: null,
    release: null,
    progressPercent: null,
    isBusy: false,
    pendingConfirmation: null,
    checkNow: () => undefined,
    downloadNow: () => undefined,
    confirmInstall: () => undefined,
    dismissConfirmation: () => undefined,
    skipRelease: () => undefined,
    ...overrides,
  };
}

const release = {
  versionName: '0.6.0',
  tagName: 'v0.6.0',
} as never;

const pendingConfirmation = {
  apkPath: '/external/files/update/error-workbench-install.apk',
  release: {
    versionName: '0.6.0',
    tagName: 'v0.6.0',
    versionCode: 30,
  },
} as never;

describe('设置页自动更新状态文案', () => {
  test('默认状态显示已开启，忙碌时显示处理中', () => {
    expect(describeAutomaticUpdatePhase(makeState())).toContain('已开启');
    expect(describeAutomaticUpdateBadge(makeState())).toEqual({
      label: '已开启',
      tone: 'neutral',
    });
    expect(
      describeAutomaticUpdateBadge(makeState({ isBusy: true, phase: 'checking' })),
    ).toEqual({ label: '处理中', tone: 'warning' });
  });

  test('检查失败时不再误显示为已开启', () => {
    const failed = makeState({ phase: 'failed', message: '检查失败' });
    expect(describeAutomaticUpdatePhase(failed)).toContain('失败');
    expect(describeAutomaticUpdateBadge(failed)).toEqual({
      label: '检查失败',
      tone: 'danger',
    });
    expect(isAutomaticUpdateAvailable(failed)).toBe(false);
  });

  test('发现新版时徽标与可用性判定一致', () => {
    const available = makeState({ release });
    expect(isAutomaticUpdateAvailable(available)).toBe(true);
    expect(describeAutomaticUpdateBadge(available)).toEqual({
      label: '有新版',
      tone: 'success',
    });
    expect(describeAutomaticUpdatePhase(available)).toContain('0.6.0');
  });

  test('下载中显示进度百分比', () => {
    expect(
      describeAutomaticUpdatePhase(
        makeState({ phase: 'downloading', progressPercent: 42 }),
      ),
    ).toContain('42%');
    expect(
      describeAutomaticUpdatePhase(
        makeState({ phase: 'downloading', progressPercent: null }),
      ),
    ).not.toContain('%');
    expect(
      describeAutomaticUpdatePhase(
        makeState({ phase: 'downloading', progressPercent: 42 }),
      ),
    ).toContain('后台下载');
  });

  test('下载完成待确认时隐藏下载按钮，徽标改为待确认安装', () => {
    const awaiting = makeState({
      phase: 'awaiting-confirmation',
      release,
      pendingConfirmation,
    });
    expect(describeAutomaticUpdatePhase(awaiting)).toContain('等待你确认安装');
    expect(describeAutomaticUpdatePhase(awaiting)).toContain('0.6.0');
    expect(describeAutomaticUpdateBadge(awaiting)).toEqual({
      label: '待确认安装',
      tone: 'warning',
    });
    expect(isAutomaticUpdateAvailable(awaiting)).toBe(false);
  });

  test('待确认但没有内存状态时仍不显示下载按钮', () => {
    const awaiting = makeState({ phase: 'awaiting-confirmation' });
    expect(describeAutomaticUpdatePhase(awaiting)).toContain('等待你确认安装');
    expect(describeAutomaticUpdateBadge(awaiting)).toEqual({
      label: '待确认安装',
      tone: 'warning',
    });
    expect(isAutomaticUpdateAvailable(awaiting)).toBe(false);
  });

  test('确认安装后显示正在唤起系统安装器', () => {
    expect(
      describeAutomaticUpdatePhase(makeState({ phase: 'installing' })),
    ).toContain('唤起系统安装器');
  });
});
