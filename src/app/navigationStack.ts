/**
 * 统一的页面导航栈：不引入 react-navigation，用一条纯数据栈记住「来处」。
 *
 * 底部四项是底座，二级页与覆盖层按打开顺序入栈。Android 返回键与 App 内的
 * 返回按钮共用同一个 goBack()，因此回到的一定是打开当前页之前的地方，而不是
 * 写死的目标页。栈退空后先回首页 tab，再按一次才允许退出。
 */
import type { CaptureCandidateBatch } from '../feature/capture/capturePipeline';
import type { DimensionKind } from '../feature/dimensions/dimensionConstants';
import { describeSettingsEntryTitle, type SettingsCategoryKey } from './settingsCategories';
import {
  DIMENSION_SUMMARY_TABS,
  TAB_DEFINITIONS,
  type TabKey,
} from './navigationStructure';

/** 全屏原图查看器的入参；boundingBox 为 problem_attachment 里的 JSON 原文。 */
export interface ImageViewerTarget {
  relativePath: string;
  boundingBox: string | null;
  title: string;
  /** 打开时就把题界放大到视口中央，用于详情页的「点击放大」。 */
  focusProblemOnOpen?: boolean;
}

/** 二级页与覆盖层路由；主 tab 不进栈，只作为底座。 */
export type NavigationRoute =
  | { kind: 'synchronization' }
  | { kind: 'dimensions' }
  | {
      kind: 'dimension-profile-editor';
      dimensionKind: DimensionKind;
      /** null 表示新增档案；非空表示编辑这份档案。 */
      profileIdentifier: string | null;
    }
  | { kind: 'settings-category'; category: SettingsCategoryKey }
  | { kind: 'capture' }
  | { kind: 'capture-review'; batch: CaptureCandidateBatch }
  | { kind: 'problem-detail'; problemIdentifier: string }
  | {
      kind: 'ai-chat';
      problemIdentifier: string;
      conversationIdentifier: string | null;
    }
  | { kind: 'dimension-drawer' }
  | { kind: 'image-viewer'; target: ImageViewerTarget }
  | { kind: 'print-composer'; problemIdentifiers: readonly string[] }
  | { kind: 'onboarding' };

export interface NavigationState {
  tab: TabKey;
  /** 栈顶在数组末尾。 */
  stack: readonly NavigationRoute[];
}

export const INITIAL_NAVIGATION_STATE: NavigationState = {
  tab: 'home',
  stack: [],
};

export const EXIT_CONFIRMATION_WINDOW_MS = 2000;
export const EXIT_CONFIRMATION_MESSAGE = '再按一次返回键退出';

/** 这些页面会盖住底部导航与摘要条；抽屉只是覆盖层，不影响底下的布局。 */
const OVERLAY_ROUTE_KINDS: readonly NavigationRoute['kind'][] = [
  'capture',
  'capture-review',
  'problem-detail',
  'ai-chat',
  'image-viewer',
  'print-composer',
  'onboarding',
];

export function topRoute(state: NavigationState): NavigationRoute | null {
  return state.stack.length === 0
    ? null
    : state.stack[state.stack.length - 1];
}

export function hasVisibleOverlay(state: NavigationState): boolean {
  return state.stack.some(route => OVERLAY_ROUTE_KINDS.includes(route.kind));
}

/**
 * 全局提示条默认被覆盖层盖住；录入页例外，打开相机失败、识别失败等提示
 * 要在用户还停留在录入页时就看到。
 */
export function shouldShowGlobalMessage(state: NavigationState): boolean {
  return !hasVisibleOverlay(state) || topRoute(state)?.kind === 'capture';
}

export function isDimensionDrawerOpen(state: NavigationState): boolean {
  return topRoute(state)?.kind === 'dimension-drawer';
}

/** 二级页不占导航项：从设置页进去高亮设置，从抽屉进去高亮打开抽屉时的 tab。 */
const SECONDARY_ROUTE_KINDS: readonly NavigationRoute['kind'][] = [
  'synchronization',
  'dimensions',
  'dimension-profile-editor',
  'settings-category',
];

export function resolveHighlightedTab(state: NavigationState): TabKey {
  return state.tab;
}

export function shouldShowDimensionSummary(state: NavigationState): boolean {
  const current = topRoute(state);
  const isSecondaryPage =
    current !== null &&
    SECONDARY_ROUTE_KINDS.some(kind => kind === current.kind);
  return (
    !hasVisibleOverlay(state) &&
    !isSecondaryPage &&
    DIMENSION_SUMMARY_TABS.includes(resolveHighlightedTab(state))
  );
}

export function openRoute(
  state: NavigationState,
  route: NavigationRoute,
): NavigationState {
  return { ...state, stack: [...state.stack, route] };
}

/** 抽屉里的「＋ 新增科目」：关掉抽屉再开档案页，返回时回到打开抽屉的那个 tab。 */
export function replaceTopRoute(
  state: NavigationState,
  route: NavigationRoute,
): NavigationState {
  return { ...state, stack: [...state.stack.slice(0, -1), route] };
}

/** 点底部导航直接换 tab，并清掉所有覆盖层与二级页。 */
export function switchToTab(
  state: NavigationState,
  tab: TabKey,
): NavigationState {
  return { tab, stack: [] };
}

export function isAtRoot(state: NavigationState): boolean {
  return state.stack.length === 0 && state.tab === 'home';
}

export type BackAction =
  | { kind: 'pop'; next: NavigationState; closed: NavigationRoute }
  | { kind: 'go-home'; next: NavigationState }
  | { kind: 'exit-prompt' };

/**
 * 返回键的统一裁决：先逐层弹出栈，栈空且不在首页时回首页，已在首页才要求
 * 二次确认。调用方拿到 exit-prompt 后自行决定放行还是拦截，纯逻辑层不碰系统。
 */
export function resolveBackAction(state: NavigationState): BackAction {
  const current = topRoute(state);
  if (current !== null) {
    return {
      kind: 'pop',
      next: { ...state, stack: state.stack.slice(0, -1) },
      closed: current,
    };
  }
  if (state.tab !== 'home') {
    return { kind: 'go-home', next: { ...state, tab: 'home' } };
  }
  return { kind: 'exit-prompt' };
}

function describeTabLabel(tab: TabKey): string {
  return (
    TAB_DEFINITIONS.find(definition => definition.key === tab)?.label ?? '首页'
  );
}

function describeRouteLabel(route: NavigationRoute): string {
  switch (route.kind) {
    case 'problem-detail':
      return '题目详情';
    case 'ai-chat':
      return '讲解对话';
    case 'capture':
      return '录入错题';
    case 'capture-review':
      return '录入校对';
    case 'dimensions':
      return '档案划分';
    case 'dimension-profile-editor':
      return route.profileIdentifier === null ? '新增档案' : '编辑档案';
    case 'synchronization':
      return '局域网同步';
    case 'settings-category':
      return describeSettingsEntryTitle(route.category);
    case 'dimension-drawer':
      return '侧滑抽屉';
    case 'image-viewer':
      return '原图';
    case 'print-composer':
      return '组卷打印';
    case 'onboarding':
      return '新手引导';
  }
}

/** App 内返回按钮的文案按真实来处生成。 */
export function describeBackTargetLabel(state: NavigationState): string {
  const action = resolveBackAction(state);
  if (action.kind === 'exit-prompt') {
    return '返回首页';
  }
  const nextTop = topRoute(action.next);
  return `返回${
    nextTop === null
      ? describeTabLabel(action.next.tab)
      : describeRouteLabel(nextTop)
  }`;
}
