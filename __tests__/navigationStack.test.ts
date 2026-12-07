/// <reference types="node" />
/* 导航栈的纯逻辑回归 + 静态接线：返回键必须逐层回到真实来处，且只有一个订阅者。 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  EXIT_CONFIRMATION_MESSAGE,
  EXIT_CONFIRMATION_WINDOW_MS,
  INITIAL_NAVIGATION_STATE,
  describeBackTargetLabel,
  hasVisibleOverlay,
  isAtRoot,
  isDimensionDrawerOpen,
  openRoute,
  replaceTopRoute,
  resolveBackAction,
  resolveHighlightedTab,
  shouldShowDimensionSummary,
  shouldShowGlobalMessage,
  switchToTab,
  topRoute,
  type NavigationState,
  type NavigationRoute,
} from '../src/app/navigationStack';
import type { TabKey } from '../src/app/navigationStructure';
import type { CaptureCandidateBatch } from '../src/feature/capture/capturePipeline';

const REPOSITORY_ROOT = join(__dirname, '..');
function readSource(relativePath: string): string {
  return readFileSync(join(REPOSITORY_ROOT, relativePath), 'utf8');
}

function atTab(tab: TabKey): NavigationState {
  return { tab, stack: [] };
}

function pressBack(state: NavigationState): NavigationState {
  const action = resolveBackAction(state);
  return action.kind === 'exit-prompt' ? state : action.next;
}

const detailRoute: NavigationRoute = {
  kind: 'problem-detail',
  problemIdentifier: 'problem-1',
};
const chatRoute: NavigationRoute = {
  kind: 'ai-chat',
  problemIdentifier: 'problem-1',
  conversationIdentifier: null,
};
/** 校对页的图片数据不参与返回裁决，这里只放一个占位对象。 */
const captureReviewRoute: NavigationRoute = {
  kind: 'capture-review',
  batch: {
    candidates: [],
    groupTitle: null,
    notice: null,
    subjectId: null,
    studentId: null,
  } as unknown as CaptureCandidateBatch,
};
const captureRoute: NavigationRoute = { kind: 'capture' };

const imageViewerRoute: NavigationRoute = {
  kind: 'image-viewer',
  target: {
    relativePath: 'attachments/a.jpg',
    boundingBox: null,
    title: '题目原图',
  },
};
const printComposerRoute: NavigationRoute = {
  kind: 'print-composer',
  problemIdentifiers: ['problem-1', 'problem-2'],
};
const profileEditorRoute: NavigationRoute = {
  kind: 'dimension-profile-editor',
  dimensionKind: 'student',
  profileIdentifier: 'student-1',
};

describe('导航栈的初始与根页状态', () => {
  test('首页空栈就是根页，没有覆盖层也没有抽屉', () => {
    expect(isAtRoot(INITIAL_NAVIGATION_STATE)).toBe(true);
    expect(topRoute(INITIAL_NAVIGATION_STATE)).toBeNull();
    expect(hasVisibleOverlay(INITIAL_NAVIGATION_STATE)).toBe(false);
    expect(isDimensionDrawerOpen(INITIAL_NAVIGATION_STATE)).toBe(false);
  });

  test('栈空且不在首页时先回首页，已在首页才要求二次确认', () => {
    const libraryAction = resolveBackAction(atTab('library'));
    expect(libraryAction.kind).toBe('go-home');
    if (libraryAction.kind === 'go-home') {
      expect(libraryAction.next.tab).toBe('home');
    }
    expect(resolveBackAction(atTab('home')).kind).toBe('exit-prompt');
  });

  test('二次确认窗口是两秒，提示文案固定', () => {
    expect(EXIT_CONFIRMATION_WINDOW_MS).toBe(2000);
    expect(EXIT_CONFIRMATION_MESSAGE).toBe('再按一次返回键退出');
  });
});

describe('逐层回退到真实来处', () => {
  test('错题库 → 题目详情 → AI 对话，两次返回依次回详情、回错题库', () => {
    let state = openRoute(atTab('library'), detailRoute);
    state = openRoute(state, chatRoute);
    expect(describeBackTargetLabel(state)).toBe('返回题目详情');

    state = pressBack(state);
    expect(topRoute(state)?.kind).toBe('problem-detail');
    expect(describeBackTargetLabel(state)).toBe('返回错题库');

    state = pressBack(state);
    expect(topRoute(state)).toBeNull();
    expect(state.tab).toBe('library');
  });

  test('从复习 tab 进详情，按钮文案是「返回复习」而不是写死的「返回错题库」', () => {
    const state = openRoute(atTab('review'), detailRoute);
    expect(describeBackTargetLabel(state)).toBe('返回复习');
    expect(pressBack(state)).toEqual(atTab('review'));
  });

  test('抽屉里点「＋ 新增科目」，返回回到打开抽屉的那个 tab，不是设置', () => {
    let state = openRoute(atTab('library'), { kind: 'dimension-drawer' });
    expect(isDimensionDrawerOpen(state)).toBe(true);
    expect(shouldShowDimensionSummary(state)).toBe(true);

    state = replaceTopRoute(state, { kind: 'dimensions' });
    expect(isDimensionDrawerOpen(state)).toBe(false);
    expect(describeBackTargetLabel(state)).toBe('返回错题库');
    expect(pressBack(state)).toEqual(atTab('library'));
  });

  test('首页 → 录入页 → 校对页：取消校对回录入页，再返回回首页', () => {
    const capturePage = openRoute(atTab('home'), captureRoute);
    expect(hasVisibleOverlay(capturePage)).toBe(true);
    expect(shouldShowDimensionSummary(capturePage)).toBe(false);
    expect(describeBackTargetLabel(capturePage)).toBe('返回首页');

    let state = openRoute(capturePage, captureReviewRoute);
    expect(describeBackTargetLabel(state)).toBe('返回录入错题');
    state = pressBack(state);
    expect(topRoute(state)).toEqual(captureRoute);
    expect(pressBack(state)).toEqual(atTab('home'));
  });

  test('全局提示条在录入页可见，在其它覆盖层与校对页仍隐藏', () => {
    expect(shouldShowGlobalMessage(atTab('home'))).toBe(true);
    const capturePage = openRoute(atTab('home'), captureRoute);
    expect(shouldShowGlobalMessage(capturePage)).toBe(true);
    expect(
      shouldShowGlobalMessage(openRoute(capturePage, captureReviewRoute)),
    ).toBe(false);
    expect(
      shouldShowGlobalMessage(openRoute(atTab('library'), detailRoute)),
    ).toBe(false);
  });

  test('题目详情与 AI 对话都会盖住底部导航', () => {
    expect(hasVisibleOverlay(openRoute(atTab('library'), detailRoute))).toBe(
      true,
    );
    expect(
      hasVisibleOverlay(
        openRoute(openRoute(atTab('library'), detailRoute), chatRoute),
      ),
    ).toBe(true);
  });
});

describe('原图、组卷与引导覆盖层', () => {
  test('详情 → 原图，返回回详情，再返回回错题库', () => {
    let state = openRoute(
      openRoute(atTab('library'), detailRoute),
      imageViewerRoute,
    );
    expect(hasVisibleOverlay(state)).toBe(true);
    expect(describeBackTargetLabel(state)).toBe('返回题目详情');
    state = pressBack(state);
    expect(topRoute(state)?.kind).toBe('problem-detail');
    expect(pressBack(state)).toEqual(atTab('library'));
  });

  test('错题库多选后组卷，返回回错题库', () => {
    const state = openRoute(atTab('library'), printComposerRoute);
    expect(hasVisibleOverlay(state)).toBe(true);
    expect(shouldShowDimensionSummary(state)).toBe(false);
    expect(describeBackTargetLabel(state)).toBe('返回错题库');
    expect(pressBack(state)).toEqual(atTab('library'));
  });

  test('从组卷页打开的原图，返回文案是「返回组卷打印」', () => {
    const state = openRoute(
      openRoute(atTab('library'), printComposerRoute),
      imageViewerRoute,
    );
    expect(describeBackTargetLabel(state)).toBe('返回组卷打印');
  });

  test('引导页盖住底部导航，返回直接关闭回到首页', () => {
    const state = openRoute(atTab('home'), { kind: 'onboarding' });
    expect(hasVisibleOverlay(state)).toBe(true);
    expect(pressBack(state)).toEqual(atTab('home'));
  });
});

describe('二级页与底部高亮', () => {
  test('从设置进同步页，返回回设置且底部高亮设置', () => {
    const state = openRoute(atTab('settings'), { kind: 'synchronization' });
    expect(resolveHighlightedTab(state)).toBe('settings');
    expect(shouldShowDimensionSummary(state)).toBe(false);
    expect(describeBackTargetLabel(state)).toBe('返回设置');
    expect(pressBack(state)).toEqual(atTab('settings'));
  });

  test('从错题库抽屉进档案页，底部高亮仍是错题库且摘要条不显示', () => {
    const state = replaceTopRoute(
      openRoute(atTab('library'), { kind: 'dimension-drawer' }),
      { kind: 'dimensions' },
    );
    expect(resolveHighlightedTab(state)).toBe('library');
    expect(shouldShowDimensionSummary(state)).toBe(false);
    expect(pressBack(state)).toEqual(atTab('library'));
  });

  test('从设置进档案页，返回回设置', () => {
    const state = openRoute(atTab('settings'), { kind: 'dimensions' });
    expect(resolveHighlightedTab(state)).toBe('settings');
    expect(describeBackTargetLabel(state)).toBe('返回设置');
  });

  test('从设置进分类二级页，返回回设置且底部高亮设置', () => {
    const state = openRoute(atTab('settings'), {
      kind: 'settings-category',
      category: 'ai-settings',
    });
    expect(resolveHighlightedTab(state)).toBe('settings');
    expect(describeBackTargetLabel(state)).toBe('返回设置');
    expect(pressBack(state)).toEqual(atTab('settings'));
  });

  test('点底部导航换 tab 会清掉所有覆盖层与二级页', () => {
    const state = openRoute(
      openRoute(atTab('library'), detailRoute),
      chatRoute,
    );
    expect(switchToTab(state, 'review')).toEqual(atTab('review'));
  });

  test('录入提交后直接落到错题库，录入页与校对页一起出栈', () => {
    const state = openRoute(
      openRoute(atTab('home'), captureRoute),
      captureReviewRoute,
    );
    expect(switchToTab(state, 'library')).toEqual(atTab('library'));
  });
});

describe('档案编辑页按真实来处回退', () => {
  test('设置 → 档案划分 → 编辑学生：返回回档案划分，再返回回设置', () => {
    let state = openRoute(
      openRoute(atTab('settings'), { kind: 'dimensions' }),
      profileEditorRoute,
    );
    expect(resolveHighlightedTab(state)).toBe('settings');
    expect(shouldShowDimensionSummary(state)).toBe(false);
    expect(hasVisibleOverlay(state)).toBe(false);
    expect(describeBackTargetLabel(state)).toBe('返回档案划分');
    state = pressBack(state);
    expect(topRoute(state)).toEqual({ kind: 'dimensions' });
    expect(pressBack(state)).toEqual(atTab('settings'));
  });

  test('抽屉里进档案划分再新增学科，返回仍在列表上', () => {
    let state = replaceTopRoute(
      openRoute(atTab('library'), { kind: 'dimension-drawer' }),
      { kind: 'dimensions' },
    );
    state = openRoute(state, {
      kind: 'dimension-profile-editor',
      dimensionKind: 'subject',
      profileIdentifier: null,
    });
    expect(describeBackTargetLabel(state)).toBe('返回档案划分');
    state = pressBack(state);
    expect(topRoute(state)).toEqual({ kind: 'dimensions' });
    expect(pressBack(state)).toEqual(atTab('library'));
  });

  test('路由标签按新增 / 编辑区分，都可用作返回目标文案', () => {
    const creating = openRoute(atTab('home'), {
      kind: 'dimension-profile-editor',
      dimensionKind: 'student',
      profileIdentifier: null,
    });
    expect(describeBackTargetLabel(openRoute(creating, detailRoute))).toBe(
      '返回新增档案',
    );
    expect(
      describeBackTargetLabel(
        openRoute(openRoute(atTab('home'), profileEditorRoute), detailRoute),
      ),
    ).toBe('返回编辑档案');
  });
});

describe('返回裁决不会误退出', () => {
  test('有栈时一律 pop，绝不返回 exit-prompt', () => {
    const routes: NavigationRoute[] = [
      { kind: 'synchronization' },
      { kind: 'dimensions' },
      profileEditorRoute,
      { kind: 'settings-category', category: 'local-backup' },
      { kind: 'dimension-drawer' },
      captureRoute,
      captureReviewRoute,
      detailRoute,
      chatRoute,
      imageViewerRoute,
      printComposerRoute,
      { kind: 'onboarding' },
    ];
    for (const route of routes) {
      const action = resolveBackAction(openRoute(atTab('home'), route));
      expect(action.kind).toBe('pop');
      if (action.kind === 'pop') {
        expect(action.closed).toEqual(route);
        expect(action.next.stack).toHaveLength(0);
      }
    }
  });

  test('非首页 tab 连续按返回：先回首页，下一次才要求确认', () => {
    const afterFirst = pressBack(atTab('settings'));
    expect(afterFirst.tab).toBe('home');
    expect(resolveBackAction(afterFirst).kind).toBe('exit-prompt');
  });
});

describe('返回键接线只有一个订阅者', () => {
  const applicationSource = readSource('src/app/App.tsx');
  const drawerSource = readSource('src/app/DimensionDrawer.tsx');
  const detailSource = readSource('src/app/screens/ProblemDetailScreen.tsx');
  const chatSource = readSource('src/app/screens/AiChatScreen.tsx');
  const dimensionsSource = readSource(
    'src/app/screens/DimensionManagementScreen.tsx',
  );
  const synchronizationSource = readSource(
    'src/app/screens/SynchronizationScreen.tsx',
  );
  const navigationSource = readSource('src/app/navigationStructure.ts');

  test('App 只注册一次全局 hardwareBackPress，且不再有旧的四个页面开关', () => {
    expect(
      applicationSource.match(/BackHandler\.addEventListener\(/g),
    ).toHaveLength(1);
    expect(applicationSource).toContain("'hardwareBackPress'");
    expect(applicationSource).toContain('EXIT_CONFIRMATION_MESSAGE');
    expect(applicationSource).not.toContain('setActiveTab(');
    expect(applicationSource).not.toContain('setDetailIdentifier(');
    expect(applicationSource).not.toContain('setCaptureBatch(');
    expect(applicationSource).not.toContain('setDimensionDrawerVisible(');
  });

  test('抽屉的局部 BackHandler 已删除，避免两个订阅者互相抢事件', () => {
    expect(drawerSource).not.toContain('BackHandler');
    expect(drawerSource).not.toContain('hardwareBackPress');
  });

  test('四个返回按钮都改用按来处生成的动态文案', () => {
    for (const source of [
      detailSource,
      chatSource,
      dimensionsSource,
      synchronizationSource,
    ]) {
      expect(source).toContain('<CircularPageHeader');
      expect(source).toContain('backLabel={backLabel}');
      expect(source).toContain('onBack={onBack}');
    }
    expect(detailSource).not.toContain('label="返回错题库"');
    expect(chatSource).not.toContain('label="返回题目详情"');
    expect(dimensionsSource).not.toContain('label="返回设置"');
  });

  test('TabKey 收敛为底部四项，二级页不再混进 tab 值', () => {
    expect(navigationSource).not.toContain("| 'synchronization'");
    expect(navigationSource).not.toContain("| 'dimensions'");
  });

  test('静态预览的同步屏用圆形返回箭头，页脚写明文案作无障碍标签', () => {
    const previewSource = readSource('docs/ui-preview.html');
    expect(previewSource).toContain('文案由导航栈按来处生成、只作无障碍标签');
    const synchronizationSection =
      previewSource.split('07 / 局域网同步')[1] ?? '';
    expect(synchronizationSection.slice(0, 1200)).toContain('circular-back');
    expect(synchronizationSection.slice(0, 1200)).toContain(
      'circular-title">局域网同步',
    );
  });
});
