/**
 * 设置页的分类入口与二级页的唯一定义。
 *
 * 主页只列入口，具体内容各自进一个二级页；分类标题同时供导航栈生成
 * 返回按钮文案，避免两处各写一份中文。学科与学生、局域网同步本来就有
 * 独立二级页，因此只作为入口列出，不归入 settings-category 路由。
 */
export type SettingsCategoryKey =
  | 'permissions-and-reminders'
  | 'cloud-model'
  | 'recognition'
  | 'github-updates'
  | 'local-backup'
  | 'device-information';

/** 主页入口的键：分类二级页，或已有独立页面。 */
export type SettingsEntryKey =
  | SettingsCategoryKey
  | 'dimensions'
  | 'synchronization';

export interface SettingsEntryDefinition {
  key: SettingsEntryKey;
  title: string;
  description: string;
  icon: string;
}

export const SETTINGS_ENTRIES: readonly SettingsEntryDefinition[] = [
  {
    key: 'permissions-and-reminders',
    title: '权限与提醒',
    description: '系统权限状态、复习提醒的时间与开关',
    icon: '◷',
  },
  {
    key: 'dimensions',
    title: '学科与学生',
    description: '按学生隔离数据、按学科筛选与分组',
    icon: '▦',
  },
  {
    key: 'synchronization',
    title: '局域网同步',
    description: '配对设备、实时同步与快照回滚',
    icon: '⇄',
  },
  {
    key: 'cloud-model',
    title: '云端模型',
    description: '服务地址、模型名、API Key、配置导入导出与连通性测试',
    icon: '✧',
  },
  {
    key: 'recognition',
    title: '识别设置',
    description: '去手写实验开关与整页识别的超时上限',
    icon: '▧',
  },
  {
    key: 'github-updates',
    title: 'GitHub 自更新',
    description: '仓库与镜像、自动更新开关、检查下载与安装确认',
    icon: '↑',
  },
  {
    key: 'local-backup',
    title: '本地备份',
    description: '导出与导入单个 JSON 归档、查看同步游标',
    icon: '▣',
  },
  {
    key: 'device-information',
    title: '本机信息',
    description: '设备标识、最近同步与数据存放说明',
    icon: 'ⓘ',
  },
];

export function isSettingsCategoryKey(
  key: SettingsEntryKey,
): key is SettingsCategoryKey {
  return key !== 'dimensions' && key !== 'synchronization';
}

export function describeSettingsEntryTitle(key: SettingsEntryKey): string {
  return SETTINGS_ENTRIES.find(entry => entry.key === key)?.title ?? '设置';
}
