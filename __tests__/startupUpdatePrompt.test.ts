/// <reference types="node" />
/* 冷启动已有更新包时的弹窗：文案、触发条件与三个动作的接线。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describePendingUpdatePrompt } from '../src/feature/update/pendingUpdatePrompt';

const REPOSITORY_ROOT = join(__dirname, '..');
function readSource(relativePath: string): string {
  return readFileSync(join(REPOSITORY_ROOT, relativePath), 'utf8');
}

describe('冷启动询问窗文案', () => {
  test('写明版本名、versionCode 与校验结果，并明确问是否安装', () => {
    const prompt = describePendingUpdatePrompt({
      versionName: '0.8.15',
      versionCode: 78,
    });
    expect(prompt.title).toBe('更新包已就绪');
    expect(prompt.message).toContain('0.8.15');
    expect(prompt.message).toContain('versionCode 78');
    expect(prompt.message).toContain('SHA-256');
    expect(prompt.message).toContain('是否现在安装');
  });

  test('不同版本不会串用文案', () => {
    expect(
      describePendingUpdatePrompt({ versionName: '0.9.0', versionCode: 90 })
        .message,
    ).not.toContain('0.8.15');
  });
});

describe('已校验的更新包落地就弹窗', () => {
  const hookSource = readSource('src/app/useAutomaticUpdate.ts');
  const restoreBody = hookSource.split(
    'const restorePendingConfirmation = useCallback',
  )[1].split('useEffect(() => {\n    if (!enabled)')[0];
  const applyBody = hookSource.split(
    'const applyDownloadResult = useCallback',
  )[1].split('const run = useCallback')[0];
  const promptEffect = hookSource.split(
    '/**\n   * 已校验的更新包落地就弹一次窗',
  )[1] ?? '';

  test('恢复流程先重新校验 SHA-256、再设弹窗标记', () => {
    expect(restoreBody.indexOf('hasVerifiedApk')).toBeLessThan(
      restoreBody.indexOf('setConfirmationPrompt(stored)'),
    );
    expect(restoreBody).toContain('isStoredUpdateObsoleteNow');
    expect(restoreBody).toContain('hasRestoredConfirmationRef');
  });

  test('下载完成同样设弹窗标记，不必等下一次冷启动', () => {
    expect(applyBody).toContain("result.status === 'ready-to-install'");
    expect(
      applyBody.indexOf('setConfirmationPrompt(result.downloadedUpdate)'),
    ).toBeGreaterThan(applyBody.indexOf('setCurrentConfirmation('));
    expect(hookSource.match(/setConfirmationPrompt\(/g)).toHaveLength(3);
    expect(hookSource).toContain('setConfirmationPrompt(null)');
  });

  test('同一个版本在一次会话里只问一次', () => {
    expect(promptEffect).toContain(
      'promptedVersionRef.current === target.release.versionCode',
    );
    expect(promptEffect).toContain(
      'promptedVersionRef.current = target.release.versionCode',
    );
    expect(hookSource).toContain(
      'const promptedVersionRef = useRef<number | null>(null)',
    );
  });

  test('三个按钮分别接稍后再说、跳过此版本与立即安装', () => {
    expect(promptEffect).toContain('Alert.alert(prompt.title, prompt.message');
    expect(promptEffect).toContain(
      "{ text: '稍后再说', style: 'cancel', onPress: dismissConfirmation }",
    );
    expect(promptEffect).toContain(
      "{ text: '跳过此版本', onPress: skipRelease }",
    );
    expect(promptEffect).toContain(
      "{ text: '立即安装', onPress: confirmInstall }",
    );
  });

  test('弹窗不绕过安装链路，hook 里没有直接调安装', () => {
    expect(hookSource).not.toContain('installApk(');
    expect(hookSource).toContain('installDownloadedApplicationUpdate');
  });
});
