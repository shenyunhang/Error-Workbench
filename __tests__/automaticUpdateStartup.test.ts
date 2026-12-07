/// <reference types="node" />
/* 冷启动必查与每日一次检查在 hook 里的接线。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const REPOSITORY_ROOT = join(__dirname, '..');
const hookSource = readFileSync(
  join(REPOSITORY_ROOT, 'src/app/useAutomaticUpdate.ts'),
  'utf8',
);
const orchestratorSource = readFileSync(
  join(REPOSITORY_ROOT, 'src/feature/update/automaticUpdate.ts'),
  'utf8',
);

describe('冷启动必查的接线', () => {
  test('编排器把 startup 传给节流判断', () => {
    expect(orchestratorSource).toContain('dependencies.startup ?? false');
    expect(hookSource).toContain('buildDependencies(forced, startup)');
    expect(hookSource).toContain('startup,');
  });

  test('只有冷启动带 startup 标记', () => {
    expect(hookSource).toContain('await resume(false, true)');
    expect(hookSource).toContain('resume(false, false).catch(() => undefined)');
    expect(hookSource).toContain('resume(true, false).catch');
    expect(hookSource.match(/resume\(false, true\)/g)).toHaveLength(1);
  });

  test('前台轮询仍用策略层的唤醒间隔', () => {
    expect(hookSource).toContain('FOREGROUND_POLL_INTERVAL_MILLISECONDS');
    expect(hookSource).toContain('setInterval(() => {');
  });
});
