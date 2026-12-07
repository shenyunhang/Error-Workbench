/**
 * 学科与学生划分的共享常量。本文件不 import 任何原生模块，也不 import 其它
 * 维度模块，可在纯逻辑测试、repository 与展示层之间安全复用。
 */

/** 档案种类：学生档案走头像字段，学科档案走图标字段，编辑页与导航栈共用。 */
export type DimensionKind = 'student' | 'subject';

/** 档案照片登记进 attachment 表时用的来源标记，与题目照片、同步落地的附件区分。 */
export const PROFILE_PHOTO_SOURCE_TYPE = 'profile-photo';
/** 头像只需要小图：取图时把长边压到 512，避免一张手机原图占满同步清单。 */
export const PROFILE_PHOTO_MAXIMUM_EDGE = 512;
export const PROFILE_PHOTO_QUALITY = 0.8 as const;

/** 筛选值中的「全部」：不加任何 WHERE 条件。 */
export const ALL_DIMENSIONS_SELECTION = '__all__';

/** 筛选值中的「未分类 / 未分配」：匹配数据库里的 NULL 归属。 */
export const UNCLASSIFIED_DIMENSION_SELECTION = '__unclassified__';

export const UNCLASSIFIED_SUBJECT_LABEL = '未分类学科';
export const UNCLASSIFIED_STUDENT_LABEL = '未分配学生';

/**
 * 默认学生档案使用固定标识：两台设备各自首次启动时不会生成两份不同的档案，
 * 局域网同步时也不会因为随机 id 出现重复学生。用户可在档案管理页改名。
 */
export const DEFAULT_STUDENT_ID = 'default-student';
export const DEFAULT_STUDENT_NAME = '默认学生';

/**
 * 默认学生是新录入归属的兜底档案，不能像普通档案那样软删除；
 * 否则新题会带上一个已软删的 student_id，卡片显示「未分配学生」却查不到。
 */
export function isSystemDefaultStudentProfile(identifier: string): boolean {
  return identifier === DEFAULT_STUDENT_ID;
}

/**
 * 档案配色白名单：全部是加深过的语义色，白色首字在上面达到 WCAG AA 4.5:1。
 * 学生头像底色与学科图标底色都只能从这里选；同步过来的非法色值会被
 * normalizeDimensionColor() 丢弃，避免任意颜色破坏对比度。
 */
export const DIMENSION_COLOR_CHOICES: readonly string[] = [
  '#5533D8',
  '#0A7353',
  '#A1600A',
  '#2159C7',
  '#C93B3B',
  '#6B6885',
];

/** 档案页可一键选择的 emoji；也可以在输入框里直接填一个 emoji 或单个字符。 */
export const DIMENSION_EMOJI_CHOICES: readonly string[] = [
  '📖',
  '📐',
  '🔤',
  '🧲',
  '⚗️',
  '🧬',
  '📜',
  '📍',
  '✒️',
  '🔬',
  '🎵',
  '🎨',
  '⚽',
  '💻',
  '📚',
  '✏️',
  '🧠',
  '🎯',
  '📝',
  '🔖',
  '🎒',
  '⭐',
];

/** 九门内置学科与常见学科名称的固定图标；用户改名后仍按名称里的关键词匹配。 */
export const SUBJECT_ICON_BY_NAME: Readonly<Record<string, string>> = {
  语文: '📖',
  数学: '📐',
  英语: '🔤',
  物理: '🧲',
  化学: '⚗️',
  生物: '🧬',
  历史: '📜',
  地理: '📍',
  政治: '✒️',
  科学: '🔬',
  音乐: '🎵',
  美术: '🎨',
  体育: '⚽',
  信息技术: '💻',
};

/** 完全自定义的学科从这组图标里按名称稳定取一个，不会每次渲染乱跳。 */
export const CUSTOM_SUBJECT_ICONS: readonly string[] = [
  '📚',
  '✏️',
  '🧠',
  '🎯',
  '📝',
  '🔖',
];

/** 首次启动写入的默认学生外观；用户可在档案页改掉。 */
export const DEFAULT_STUDENT_AVATAR_EMOJI = '🎒';
export const DEFAULT_STUDENT_AVATAR_COLOR = '#5533D8';

export interface DefaultSubjectSeed {
  id: string;
  name: string;
  sortOrder: number;
  /** 存入 subject.icon_emoji，不再靠名称推导。 */
  iconEmoji: string;
  /** 存入 subject.icon_color，值必须来自 DIMENSION_COLOR_CHOICES。 */
  iconColor: string;
}

/** 首次启动写入 subject 档案表的内置学科，同样使用固定标识保证多设备一致。 */
export const DEFAULT_SUBJECT_SEEDS: readonly DefaultSubjectSeed[] = [
  {
    id: 'default-subject-chinese',
    name: '语文',
    sortOrder: 1,
    iconEmoji: '📖',
    iconColor: '#5533D8',
  },
  {
    id: 'default-subject-mathematics',
    name: '数学',
    sortOrder: 2,
    iconEmoji: '📐',
    iconColor: '#2159C7',
  },
  {
    id: 'default-subject-english',
    name: '英语',
    sortOrder: 3,
    iconEmoji: '🔤',
    iconColor: '#0A7353',
  },
  {
    id: 'default-subject-physics',
    name: '物理',
    sortOrder: 4,
    iconEmoji: '🧲',
    iconColor: '#A1600A',
  },
  {
    id: 'default-subject-chemistry',
    name: '化学',
    sortOrder: 5,
    iconEmoji: '⚗️',
    iconColor: '#C93B3B',
  },
  {
    id: 'default-subject-biology',
    name: '生物',
    sortOrder: 6,
    iconEmoji: '🧬',
    iconColor: '#6B6885',
  },
  {
    id: 'default-subject-history',
    name: '历史',
    sortOrder: 7,
    iconEmoji: '📜',
    iconColor: '#5533D8',
  },
  {
    id: 'default-subject-geography',
    name: '地理',
    sortOrder: 8,
    iconEmoji: '📍',
    iconColor: '#2159C7',
  },
  {
    id: 'default-subject-politics',
    name: '政治',
    sortOrder: 9,
    iconEmoji: '✒️',
    iconColor: '#0A7353',
  },
];

export const LOCAL_ACTIVE_STUDENT_SETTING_KEY = 'local_active_student_id';
export const LOCAL_ACTIVE_SUBJECT_SETTING_KEY = 'local_active_subject_id';

/** 一批新录入题目的归属；null 表示尚未分类 / 尚未分配。 */
export interface DimensionAssignment {
  subjectId: string | null;
  studentId: string | null;
}
