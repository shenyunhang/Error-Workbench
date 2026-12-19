/// <reference types="node" />
jest.mock('react-native-quick-crypto', () => ({
  randomUUIDv7: () => 'test-identifier',
}));
jest.mock('@op-engineering/op-sqlite', () => ({ open: jest.fn() }));
/* 全面优化批次：数据层、渲染、资源释放、容错与可访问性的回归。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  chunkIdentifiers,
  MAXIMUM_SQL_IDENTIFIER_CHUNK_SIZE,
} from '../src/data/database/repository';
import { buildLocalChangeLogStatements } from '../src/data/database/changeLog';
import { computeCaptureElapsedSeconds } from '../src/app/useCaptureElapsedSeconds';
import { shouldReportPercentProgress } from '../src/feature/update/progressThrottle';
import { clampProblemLevel } from '../src/feature/library/numericField';
import {
  describeCancelledCloudRequest,
  describeNetworkFailure,
} from '../src/feature/artificial_intelligence/cloudErrorMessages';
import {
  CONNECTIVITY_FAILURE_LABELS,
  describeConnectivityFailureReason,
} from '../src/feature/artificial_intelligence/connectivityTest';
import {
  CHIP_TOUCH_TARGET_HIT_SLOP,
  COMPACT_BUTTON_TOUCH_TARGET_HIT_SLOP,
} from '../src/app/theme';

function readSource(relativePath: string): string {
  return readFileSync(join(__dirname, '..', relativePath), 'utf8').replace(
    /\r\n/g,
    '\n',
  );
}

describe('数据层：批量、索引与事务日志', () => {
  test('IN 分块不超过 SQLite 绑定变量上限，空输入不产生查询', () => {
    expect(MAXIMUM_SQL_IDENTIFIER_CHUNK_SIZE).toBeLessThan(999);
    expect(chunkIdentifiers([])).toEqual([]);
    expect(chunkIdentifiers(['a', 'b'], 1)).toEqual([['a'], ['b']]);
    const chunks = chunkIdentifiers(
      Array.from({ length: 901 }, (_, index) => `id-${index}`),
    );
    expect(chunks).toHaveLength(3);
    expect(chunks.map(chunk => chunk.length)).toEqual([400, 400, 101]);
    expect(chunks.flat()).toHaveLength(901);
    expect(chunkIdentifiers(['a'], 0)).toEqual([]);
  });

  test('批量详情按每类关联数据合成 IN 查询，不再逐题 getProblemById', () => {
    const repository = readSource('src/data/database/repository.ts');
    const bulk = repository
      .split('export function getProblemDetailsByIdentifiers(')[1]
      .split('export function getProblemsByIdentifiers(')[0];
    expect(bulk).toContain('for (const chunk of chunkIdentifiers(unique))');
    expect(bulk).toContain('WHERE p.deleted_at IS NULL AND p.id IN (${placeholders})');
    expect(bulk).toContain('WHERE problem_id IN (${placeholders}) AND deleted_at IS NULL');
    expect(bulk).toContain('WHERE parent_problem_id IN (${placeholders})');
    expect(bulk).toContain('mapProblemDetail(');
    const composerCall = repository.split('export function getProblemsByIdentifiers(')[1];
    expect(composerCall).toContain('return getProblemDetailsByIdentifiers(identifiers);');
    expect(composerCall).not.toContain('getProblemById(identifier)');
  });

  test('复合 / 部分索引覆盖主导谓词，WAL 与 NORMAL 在打开时设置', () => {
    const schema = readSource('src/data/database/schema.ts');
    const client = readSource('src/data/database/client.ts');
    expect(schema).toContain(
      'ON problem (is_group, updated_at DESC) WHERE deleted_at IS NULL',
    );
    expect(schema).toContain('index_problem_active_dimension');
    expect(schema).toContain('index_review_schedule_active_due');
    expect(schema).toContain('index_review_attempt_active_answered');
    expect(client).toContain('PRAGMA journal_mode = WAL');
    expect(client).toContain('PRAGMA synchronous = NORMAL');
  });

  test('批量同步日志与业务语句同形，可放进同一个事务', () => {
    const statements = buildLocalChangeLogStatements(
      [
        { entityName: 'problem', entityIdentifier: 'p1' },
        {
          entityName: 'review_schedule',
          entityIdentifier: 'p1',
          operation: 'delete' as const,
        },
      ],
      1234,
    );
    expect(statements).toHaveLength(2);
    const first = statements[0];
    const second = statements[1];
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    expect(first?.statement).toContain('sync_operation_log');
    expect(first?.parameters).toEqual([
      'problem',
      'p1',
      'update',
      1234,
    ]);
    expect(second?.parameters?.[2]).toBe('delete');
    const repository = readSource('src/data/database/repository.ts');
    expect(repository).toContain('...buildLocalChangeLogStatements(');
  });

  test('档案页题目数走一次 GROUP BY', () => {
    expect(readSource('src/data/database/repository.ts')).toContain(
      'export function countProblemsByDimension(',
    );
    expect(readSource('src/app/screens/DimensionManagementScreen.tsx')).toContain(
      'countProblemsByDimension(dimensionKind)',
    );
  });
});

describe('渲染与资源释放', () => {
  test('录入计时下移到页面内部，根组件不再每秒 setState', () => {
    const app = readSource('src/app/App.tsx');
    const screen = readSource('src/app/screens/CaptureScreen.tsx');
    expect(app).not.toContain('setCaptureElapsedSeconds');
    expect(app).toContain('captureTimerStartedAt={captureTimerStartedAt}');
    expect(screen).toContain('useCaptureElapsedSeconds(captureTimerStartedAt)');
    expect(computeCaptureElapsedSeconds(1_000, 13_900)).toBe(12);
  });

  test('下载进度相同百分比不上报，起点与 100% 不被节流吞掉', () => {
    expect(shouldReportPercentProgress(20, null, 0, null)).toBe(true);
    expect(shouldReportPercentProgress(20, 20, 100, 0)).toBe(false);
    expect(shouldReportPercentProgress(21, 20, 100, 0)).toBe(false);
    expect(shouldReportPercentProgress(21, 20, 300, 0)).toBe(true);
    expect(shouldReportPercentProgress(100, 99, 10, 0)).toBe(true);
    expect(readSource('src/app/useAutomaticUpdate.ts')).toContain(
      'reportProgressPercent(toProgressPercent(progress))',
    );
  });

  test('两个根 hook 的返回值按字段 memo', () => {
    expect(readSource('src/app/useRealtimeSynchronization.ts')).toContain(
      'return useMemo(',
    );
    expect(readSource('src/app/useAutomaticUpdate.ts')).toContain('return useMemo(');
  });

  test('错题库搜索防抖、错因聚合解耦、列表回调与头部稳定', () => {
    const library = readSource('src/app/screens/LibraryScreen.tsx');
    expect(library).toContain('const [debouncedQuery, setDebouncedQuery]');
    expect(library).toContain('query: debouncedQuery');
    expect(library).toContain('setTimeout(() => setDebouncedQuery(query), 250)');
    expect(library).toContain('const refreshErrorCauseCounts = useCallback(');
    expect(library).toContain('const renderItem = useCallback(');
    expect(library).toContain('const header = useMemo(');
    expect(library).toContain('ListEmptyComponent={emptyState}');
    expect(library).toContain("actionLabel={hasActiveFilters ? '清空筛选' : undefined}");
  });

  test('组卷页清单缓存，卡片拿到稳定的按 id 回调', () => {
    const composer = readSource('src/app/screens/PrintComposerScreen.tsx');
    expect(composer).toContain('const problemRows = useMemo(');
    expect(composer).toContain('onPress={toggleProblemSelection}');
    expect(composer).toContain('onPress={() => onPress(detail.identifier)}');
    expect(composer).not.toContain('toggleProblemSelection(row.problem.detail.identifier)');
  });

  test('纯文本云端动作可取消、带卸载守卫与独立短超时', () => {
    const hook = readSource('src/app/useCancellableCloudRequests.ts');
    const detail = readSource('src/app/screens/ProblemDetailScreen.tsx');
    expect(hook).toContain('TEXT_CLOUD_REQUEST_TIMEOUT_MILLISECONDS = 45_000');
    expect(hook).toContain('controller.abort()');
    expect(hook).toContain('const isMounted = useCallback');
    expect(detail).toContain('runTextCloudRequest');
    expect(detail).toContain('isScreenMounted()');
  });
});

describe('容错与用户可见文案', () => {
  test('只有 fatal 才整屏诊断，启动初始化可重试', () => {
    expect(readSource('src/app/Root.tsx')).toContain(
      'if (fatal !== null && fatal.isFatal)',
    );
    const app = readSource('src/app/App.tsx');
    expect(app).toContain('initializationAttempt');
    expect(app).toContain('label="重试初始化"');
  });

  test('底层网络异常换成可照着做的中文短句', () => {
    expect(describeNetworkFailure(new Error('Network request failed'))).toContain('连不上云端');
    expect(describeNetworkFailure(new Error('AbortError'))).toContain('请求已中断');
    expect(describeNetworkFailure(null)).toContain('请检查网络后重试');
    expect(describeCancelledCloudRequest(false, false)).toBe('已取消，未写入任何题目');
    expect(describeCancelledCloudRequest(true, false)).toContain('照片还没上传完');
    expect(describeCancelledCloudRequest(true, true)).toContain('照片已上传');
  });

  test('连通性失败分类不再把原始枚举显示给用户', () => {
    expect(describeConnectivityFailureReason('unauthorized')).toBe('API Key 无效或已过期');
    expect(describeConnectivityFailureReason(null)).toBe('无');
    expect(CONNECTIVITY_FAILURE_LABELS['network-unavailable']).toContain('检查网络');
    expect(readSource('src/app/screens/settings/AiSettings.tsx')).toContain(
      'describeConnectivityFailureReason(connectivityResult.reason)',
    );
  });

  test('高危操作都有二次确认，AI 对话失败回填输入并守住卸载', () => {
    expect(readSource('src/app/screens/settings/LocalBackupSettings.tsx')).toContain(
      "Alert.alert(\n      '导入这份备份？'",
    );
    expect(readSource('src/app/screens/SynchronizationScreen.tsx')).toContain("'删除这份快照？'");
    const chat = readSource('src/app/screens/AiChatScreen.tsx');
    expect(chat).toContain("'删除这次问答？'");
    expect(chat).toContain('setQuestion(trimmedQuestion)');
    expect(chat).toContain('isMountedRef.current = false');
  });

  test('数值输入夹在 0-5，查看器缺图给出可操作说明', () => {
    expect(clampProblemLevel('999')).toBe(5);
    expect(clampProblemLevel('-3')).toBe(0);
    expect(clampProblemLevel('abc')).toBe(0);
    expect(clampProblemLevel('3.7')).toBe(3);
    expect(readSource('src/app/screens/ImageViewerScreen.tsx')).toContain(
      '原图文件不在本机',
    );
  });
});

describe('热区与无障碍', () => {
  test('chip 与紧凑按钮用 hitSlop 补到 44dp，不越出栅格间隙', () => {
    expect(CHIP_TOUCH_TARGET_HIT_SLOP.top + CHIP_TOUCH_TARGET_HIT_SLOP.bottom).toBeGreaterThanOrEqual(14);
    expect(CHIP_TOUCH_TARGET_HIT_SLOP.left + CHIP_TOUCH_TARGET_HIT_SLOP.right).toBe(8);
    expect(
      COMPACT_BUTTON_TOUCH_TARGET_HIT_SLOP.left +
        COMPACT_BUTTON_TOUCH_TARGET_HIT_SLOP.right,
    ).toBe(6);
    const components = readSource('src/app/components.tsx');
    expect(components).toContain('hitSlop={CHIP_TOUCH_TARGET_HIT_SLOP}');
    expect(components).toContain('hitSlop={COMPACT_BUTTON_TOUCH_TARGET_HIT_SLOP}');
    expect(components).toContain('accessibilityState={{ selected: isSelected }}');
    expect(components).toContain('accessibilityRole="switch"');
    expect(components).toContain('accessibilityState={{ expanded: isExpanded }}');
    expect(components).toContain('actionLabel?: string;');
  });
});
