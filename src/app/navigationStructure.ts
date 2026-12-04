/**
 * 底部导航与顶栏（菜单按钮 + 当前学生与学科）的唯一定义。
 *
 * 统计内容已全部平铺进首页，底部固定四项。局域网同步与档案管理是二级页，
 * 由 navigationStack.ts 的路由栈承载，不占导航项、也不是合法的 tab 值。
 */
export type TabKey = 'home' | 'library' | 'review' | 'settings';

export interface TabDefinition {
  key: TabKey;
  icon: string;
  label: string;
}

/** 手机端底部四项；首页同时承载录入与统计，不再有独立的统计 tab。 */
export const TAB_DEFINITIONS: readonly TabDefinition[] = [
  { key: 'home', icon: '⌂', label: '首页' },
  { key: 'library', icon: '▤', label: '错题库' },
  { key: 'review', icon: '↻', label: '复习' },
  { key: 'settings', icon: '⚙', label: '设置' },
];

/** 这三个主 tab 的数据按当前学生 / 学科划分，顶部只显示只读摘要，切换统一在侧滑抽屉。 */
export const DIMENSION_SUMMARY_TABS: readonly TabKey[] = [
  'home',
  'library',
  'review',
];
