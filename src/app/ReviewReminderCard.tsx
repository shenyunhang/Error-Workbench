import React, { useCallback, useEffect, useState } from 'react';
import { AppState, Text, View } from 'react-native';
import { listActiveDueTimestamps } from '../data/database/repository';
import {
  DEFAULT_REVIEW_REMINDER,
  areNotificationsEnabled,
  configureReviewReminder,
  ensureNotificationPermission,
  formatReminderTime,
  isReviewReminderAvailable,
  openNotificationSettings,
  parseReminderTime,
  readReminderConfiguration,
  sendTestReminder,
  updateReviewReminderSnapshot,
  type ReviewReminderConfiguration,
} from '../platform/reviewReminder';
import {
  ActionButton,
  Banner,
  Card,
  CompactButton,
  StatusLine,
  TextField,
  ToggleRow,
  usePalette,
} from './components';
import { applicationStyles } from './styles';

const QUICK_TIMES = ['07:00', '12:30', '19:30', '21:00'];

function describeNextTrigger(timestamp: number): string {
  if (timestamp <= 0) {
    return '未开启';
  }
  const date = new Date(timestamp);
  const today = new Date();
  const isToday = date.toDateString() === today.toDateString();
  return `${isToday ? '今天' : '明天'} ${formatReminderTime(date.getHours(), date.getMinutes())}`;
}

/** 设置页「每日复习提醒」：开关、时间、通知权限状态与测试通知。 */
export function ReviewReminderCard({
  isDarkMode,
  onMessage,
}: {
  isDarkMode: boolean;
  onMessage: (message: string) => void;
}) {
  const palette = usePalette(isDarkMode);
  const [configuration, setConfiguration] =
    useState<ReviewReminderConfiguration>(DEFAULT_REVIEW_REMINDER);
  const [timeText, setTimeText] = useState(
    formatReminderTime(DEFAULT_REVIEW_REMINDER.hour, DEFAULT_REVIEW_REMINDER.minute),
  );
  const [nextTriggerAt, setNextTriggerAt] = useState(0);
  const [notificationsEnabled, setNotificationsEnabled] = useState(true);
  const [isBusy, setIsBusy] = useState(false);
  const isAvailable = isReviewReminderAvailable();

  const refreshPermission = useCallback(() => {
    areNotificationsEnabled().then(setNotificationsEnabled);
  }, []);

  useEffect(() => {
    if (!isAvailable) {
      return undefined;
    }
    readReminderConfiguration().then(stored => {
      setConfiguration(stored);
      setTimeText(formatReminderTime(stored.hour, stored.minute));
      if (stored.enabled) {
        // 重新排一次，拿到下次触发时间；原生端排程是幂等的。
        configureReviewReminder(stored).then(setNextTriggerAt).catch(() => undefined);
      }
    });
    refreshPermission();
    // 用户从系统设置里改完通知开关回来，状态要跟着刷新。
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') {
        refreshPermission();
      }
    });
    return () => subscription.remove();
  }, [isAvailable, refreshPermission]);

  const apply = useCallback(
    async (next: ReviewReminderConfiguration) => {
      setIsBusy(true);
      try {
        if (next.enabled) {
          const granted = await ensureNotificationPermission();
          setNotificationsEnabled(granted);
          await updateReviewReminderSnapshot(listActiveDueTimestamps(), '');
        }
        const triggerAt = await configureReviewReminder(next);
        setConfiguration(next);
        setNextTriggerAt(triggerAt);
        setTimeText(formatReminderTime(next.hour, next.minute));
        onMessage(
          next.enabled
            ? `已开启每日复习提醒：每天 ${formatReminderTime(next.hour, next.minute)}，有到期题才提醒`
            : '已关闭每日复习提醒',
        );
      } catch (error) {
        onMessage(error instanceof Error ? error.message : '设置复习提醒失败');
      } finally {
        setIsBusy(false);
      }
    },
    [onMessage],
  );

  const handleTimeSubmit = useCallback(
    (text: string) => {
      const parsed = parseReminderTime(text);
      if (parsed === null) {
        onMessage('时间格式应为 HH:MM，例如 19:30');
        setTimeText(formatReminderTime(configuration.hour, configuration.minute));
        return;
      }
      apply({ ...configuration, ...parsed });
    },
    [apply, configuration, onMessage],
  );

  const handleTest = useCallback(async () => {
    try {
      const granted = await ensureNotificationPermission();
      setNotificationsEnabled(granted);
      if (!granted) {
        onMessage('通知权限未开启，请在系统设置里允许本应用发送通知');
        return;
      }
      const now = Date.now();
      const endOfToday = new Date();
      endOfToday.setHours(23, 59, 59, 999);
      const dueCount = listActiveDueTimestamps().filter(
        value => value <= Math.max(now, endOfToday.getTime()),
      ).length;
      await sendTestReminder(dueCount);
      onMessage('已发送一条测试通知，请下拉通知栏查看');
    } catch (error) {
      onMessage(error instanceof Error ? error.message : '发送测试通知失败');
    }
  }, [onMessage]);

  if (!isAvailable) {
    return (
      <Card isDarkMode={isDarkMode} compact>
        <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
          当前设备不支持复习提醒。
        </Text>
      </Card>
    );
  }

  return (
    <Card isDarkMode={isDarkMode}>
      <ToggleRow
        label="每日复习提醒"
        description="到点检查今天到期的题，有题才发一条通知；点通知直接进入复习"
        value={configuration.enabled}
        onValueChange={value => apply({ ...configuration, enabled: value })}
        isDarkMode={isDarkMode}
      />
      <StatusLine
        label="下次提醒"
        value={configuration.enabled ? describeNextTrigger(nextTriggerAt) : '未开启'}
        isDarkMode={isDarkMode}
      />
      <TextField
        label="提醒时间（24 小时制）"
        value={timeText}
        onChangeText={setTimeText}
        onSubmitEditing={() => handleTimeSubmit(timeText)}
        onBlur={() => handleTimeSubmit(timeText)}
        placeholder="19:30"
        keyboardType="numbers-and-punctuation"
        isDarkMode={isDarkMode}
      />
      <View style={applicationStyles.chipRow}>
        {QUICK_TIMES.map(time => (
          <CompactButton
            key={time}
            label={time}
            isActive={timeText === time}
            onPress={() => handleTimeSubmit(time)}
            disabled={isBusy}
            isDarkMode={isDarkMode}
          />
        ))}
      </View>
      {configuration.enabled && !notificationsEnabled ? (
        <Banner tone="warning" icon="!" isDarkMode={isDarkMode}>
          系统通知已关闭，提醒到点也不会显示。请在系统设置里允许本应用发送通知。
        </Banner>
      ) : null}
      <View style={applicationStyles.compactButtonRow}>
        <ActionButton
          label="发送测试通知"
          onPress={handleTest}
          tone="secondary"
          size="small"
          isDarkMode={isDarkMode}
        />
        <ActionButton
          label="系统通知设置"
          onPress={openNotificationSettings}
          tone="secondary"
          size="small"
          isDarkMode={isDarkMode}
        />
      </View>
      <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
        使用系统省电友好的非精确闹钟，可能比设定时间晚几分钟；重启手机或改时区后自动重新排程。提醒设置只保存在本机，不参与同步。
      </Text>
    </Card>
  );
}
