/// <reference types="node" />
/* 「稍后再说」保留的安装包与会话内跳过版本，不该被后续流程悄悄作废。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const REPOSITORY_ROOT = join(__dirname, '..');
function readSource(relativePath: string): string {
  return readFileSync(join(REPOSITORY_ROOT, relativePath), 'utf8');
}

const hookSource = readSource('src/app/useAutomaticUpdate.ts');
const flowSource = readSource('src/feature/update/updateFlow.ts');

function sliceBetween(source: string, start: string, end: string): string {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from);
  expect(from).toBeGreaterThanOrEqual(0);
  expect(to).toBeGreaterThan(from);
  return source.slice(from, to);
}

describe('待确认记录不会被别的流程抹掉', () => {
  test('只有本次会话真的有确认卡时才连落盘记录一起清', () => {
    const apply = sliceBetween(
      hookSource,
      'const applyDownloadResult = useCallback(',
      'const run = useCallback(',
    );
    expect(apply).toContain(
      'setCurrentConfirmation(null, confirmationRef.current !== null)',
    );
    expect(apply).toContain("result.status === 'ready-to-install'");
    expect(apply).toContain('permission-required');
  });

  test('「稍后再说」仍然只关本次会话的卡片', () => {
    const dismiss = sliceBetween(
      hookSource,
      'const dismissConfirmation = useCallback(',
      'const skipRelease = useCallback(',
    );
    expect(dismiss).toContain('setCurrentConfirmation(null, false)');
    expect(dismiss).toContain('下次打开 App 会再次提醒');
  });

  test('作废判据同时服务挂起下载与待确认包', () => {
    expect(flowSource).toContain('isStoredUpdateObsoleteNow');
    expect(flowSource).toContain('export async function discardObsoletePendingDownload');
    expect(hookSource).toContain('isStoredUpdateObsoleteNow(stored.release.versionCode)');
  });
});

describe('会话内跳过版本也会终止在途下载', () => {
  test('跳过版本后立刻用同一判据作废挂起下载', () => {
    const skip = sliceBetween(
      hookSource,
      'const skipRelease = useCallback(',
      '/**\n   * 已校验的更新包落地就弹一次窗',
    );
    expect(skip).toContain('skipAutomaticReleaseVersion(target.versionCode)');
    expect(skip).toContain('discardObsoletePendingDownload()');
    expect(skip.indexOf('skipAutomaticReleaseVersion')).toBeLessThan(
      skip.indexOf('discardObsoletePendingDownload'),
    );
  });

  test('恢复挂起下载前先判作废，命中则丢弃任务再走检查', () => {
    const resume = sliceBetween(
      hookSource,
      'const resume = useCallback(',
      '/**\n   * 冷启动时把上次',
    );
    expect(resume).toContain('readPendingBackgroundDownload()');
    expect(resume).toContain(
      'isStoredUpdateObsoleteNow(pending.release.versionCode)',
    );
    expect(resume).toContain('discardPendingBackgroundDownload(pending)');
    expect(resume).toContain('await run(forced, startup)');
    expect(resume.indexOf('isStoredUpdateObsoleteNow')).toBeLessThan(
      resume.indexOf('busyRef.current = true'),
    );
  });
});
