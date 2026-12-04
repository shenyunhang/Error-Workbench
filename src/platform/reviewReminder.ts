import { NativeModules, PermissionsAndroid, Platform } from 'react-native';

export interface ReviewReminderConfiguration {
  enabled: boolean;
  hour: number;
  minute: number;
}

interface ReviewReminderNativeModule {
  configure(enabled: boolean, hour: number, minute: number): Promise<number>;
  getConfiguration(): Promise<ReviewReminderConfiguration>;
  updateDueSnapshot(timestamps: number[], scopeLabel: string): Promise<number>;
  areNotificationsEnabled(): Promise<boolean>;
  openNotificationSettings(): void;
  sendTestNotification(dueCount: number): Promise<boolean>;
  consumeLaunchTarget(): Promise<string | null>;
}

const reviewReminder = NativeModules.ReviewReminder as
  | ReviewReminderNativeModule
  | undefined;

export const DEFAULT_REVIEW_REMINDER: ReviewReminderConfiguration = {
  enabled: false,
  hour: 19,
  minute: 30,
};

/** 快照最多保留这么多个到期时间戳，足够覆盖千题量级且 SharedPreferences 不会过大。 */
export const MAXIMUM_DUE_SNAPSHOT_SIZE = 2000;

const NOTIFICATION_PERMISSION_MINIMUM_API_LEVEL = 33;
const POST_NOTIFICATIONS =
  'android.permission.POST_NOTIFICATIONS' as Parameters<typeof PermissionsAndroid.request>[0];

export function isReviewReminderAvailable(): boolean {
  return Platform.OS === 'android' && reviewReminder !== undefined;
}

function requireModule(): ReviewReminderNativeModule {
  if (!isReviewReminderAvailable() || reviewReminder === undefined) {
    throw new Error('当前设备不支持复习提醒');
  }
  return reviewReminder;
}

export function formatReminderTime(hour: number, minute: number): string {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/** 解析「HH:MM」或「H:MM」，非法时返回 null。 */
export function parseReminderTime(text: string): { hour: number; minute: number } | null {
  const match = /^\s*(\d{1,2})\s*[:：]\s*(\d{1,2})\s*$/.exec(text);
  if (match === null) {
    return null;
  }
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) {
    return null;
  }
  return { hour, minute };
}

/**
 * 把复习排程整理成提醒快照：一题一条，只留有效值并升序。不去重：同一批入库
 * 的题到期时间常常相同，去重会让通知里的题数偏少。超过上限时丢弃最晚的部分，
 * 触发时只数「今天结束前到期」的题，最早的那些才决定通知内容。
 * 过去已到期的题保留，它们今天仍然待复习。
 */
export function buildDueSnapshot(dueTimestamps: readonly number[]): number[] {
  return dueTimestamps
    .filter(value => Number.isFinite(value) && value > 0)
    .map(Math.floor)
    .sort((left, right) => left - right)
    .slice(0, MAXIMUM_DUE_SNAPSHOT_SIZE);
}

export async function readReminderConfiguration(): Promise<ReviewReminderConfiguration> {
  if (!isReviewReminderAvailable()) {
    return DEFAULT_REVIEW_REMINDER;
  }
  try {
    return await requireModule().getConfiguration();
  } catch {
    return DEFAULT_REVIEW_REMINDER;
  }
}

/**
 * 开启提醒前先确保通知权限：Android 13+ 走运行时授权，低版本直接看系统开关。
 * 返回是否最终可以发通知；被拒绝时提醒仍会排程，只是系统不会显示。
 */
export async function ensureNotificationPermission(): Promise<boolean> {
  if (!isReviewReminderAvailable()) {
    return false;
  }
  if (Number(Platform.Version) >= NOTIFICATION_PERMISSION_MINIMUM_API_LEVEL) {
    try {
      const result = await PermissionsAndroid.request(POST_NOTIFICATIONS);
      if (result !== PermissionsAndroid.RESULTS.GRANTED) {
        return false;
      }
    } catch {
      return false;
    }
  }
  try {
    return await requireModule().areNotificationsEnabled();
  } catch {
    return false;
  }
}

export async function areNotificationsEnabled(): Promise<boolean> {
  if (!isReviewReminderAvailable()) {
    return false;
  }
  try {
    return await requireModule().areNotificationsEnabled();
  } catch {
    return false;
  }
}

/** 返回下一次触发的时间戳；关闭时为 0。 */
export async function configureReviewReminder(
  configuration: ReviewReminderConfiguration,
): Promise<number> {
  return requireModule().configure(
    configuration.enabled,
    configuration.hour,
    configuration.minute,
  );
}

export async function updateReviewReminderSnapshot(
  dueTimestamps: readonly number[],
  scopeLabel: string,
): Promise<void> {
  if (!isReviewReminderAvailable()) {
    return;
  }
  try {
    await requireModule().updateDueSnapshot(buildDueSnapshot(dueTimestamps), scopeLabel);
  } catch {
    // 快照写失败只影响通知里的题数，下次数据变化会再写一次。
  }
}

export function openNotificationSettings(): void {
  if (isReviewReminderAvailable()) {
    requireModule().openNotificationSettings();
  }
}

export async function sendTestReminder(dueCount: number): Promise<void> {
  await requireModule().sendTestNotification(dueCount);
}

/** 点复习提醒通知进入 App 时返回 'review'，其余情况返回 null。读取后即清除。 */
export async function consumeReminderLaunchTarget(): Promise<'review' | null> {
  if (!isReviewReminderAvailable()) {
    return null;
  }
  try {
    const target = await requireModule().consumeLaunchTarget();
    return target === 'review' ? 'review' : null;
  } catch {
    return null;
  }
}
