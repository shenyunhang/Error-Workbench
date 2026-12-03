import React, { useCallback, useEffect, useState } from 'react';
import { AppState, Text, View } from 'react-native';
import {
  applyPermissionAction,
  countPermissionsNeedingAction,
  readPermissionReport,
  type PermissionAction,
  type PermissionKey,
  type PermissionReport,
  type PermissionState,
} from '../platform/permissions';
import { selectVisiblePermissionDescriptors } from '../platform/permissionVisibility';
import {
  ActionButton,
  Card,
  MessageText,
  SectionTitle,
  usePalette,
} from './components';
import { applicationStyles } from './styles';
import type { ApplicationPalette } from './styles';

interface PermissionCenterProps {
  isDarkMode: boolean;
}

function stateColor(state: PermissionState, palette: ApplicationPalette): string {
  if (state === 'action-needed') {
    return palette.danger;
  }
  if (state === 'enabled') {
    return palette.secondary;
  }
  return palette.mutedText;
}

export default function PermissionCenter({
  isDarkMode,
}: PermissionCenterProps) {
  const palette = usePalette(isDarkMode);
  const [report, setReport] = useState<PermissionReport | null>(null);
  const [busyKey, setBusyKey] = useState<PermissionKey | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const refresh = useCallback(() => {
    readPermissionReport()
      .then(setReport)
      .catch(error =>
        setMessage(
          error instanceof Error ? error.message : '权限状态读取失败',
        ),
      );
  }, []);

  useEffect(() => {
    refresh();
    // 用户从系统设置返回时自动刷新，不用手动再点一次。
    const subscription = AppState.addEventListener('change', nextState => {
      if (nextState === 'active') {
        refresh();
      }
    });
    return () => subscription.remove();
  }, [refresh]);

  const handleAction = useCallback(
    async (key: PermissionKey, action: PermissionAction) => {
      if (action === null) {
        return;
      }
      setBusyKey(key);
      try {
        await applyPermissionAction(key);
        setMessage('已打开系统设置；回到本页会自动重新检测权限状态');
      } catch (error) {
        setMessage(
          error instanceof Error ? error.message : '打开系统设置失败',
        );
      } finally {
        setBusyKey(null);
        refresh();
      }
    },
    [refresh],
  );

  const actionNeededCount = countPermissionsNeedingAction(report);
  // 系统托管、无需授权以及本设备不适用的条目没有可操作性，不占用设置页版面。
  const visibleDescriptors = selectVisiblePermissionDescriptors(
    report?.descriptors,
  );

  return (
    <>
      <SectionTitle isDarkMode={isDarkMode}>权限与系统设置</SectionTitle>
      <MessageText isDarkMode={isDarkMode}>
        {actionNeededCount > 0
          ? `当前有 ${actionNeededCount} 项建议开启。`
          : '当前没有需要额外开启的权限。'}
        权限不是启动必需：全部关闭也能打开 App、查看本地错题库、复习和导出备份；只在用到对应功能时才需要。本页只读取状态，不会自动弹授权框。系统托管、无需授权的条目不在此列出。
      </MessageText>

      {report === null ? (
        <MessageText isDarkMode={isDarkMode}>正在读取权限状态…</MessageText>
      ) : visibleDescriptors.length === 0 ? (
        <MessageText isDarkMode={isDarkMode}>
          本设备没有需要手动开启的权限项。
        </MessageText>
      ) : (
        visibleDescriptors.map(descriptor => (
          <Card key={descriptor.key} isDarkMode={isDarkMode}>
            <View style={applicationStyles.statusLine}>
              <Text style={[applicationStyles.label, { color: palette.text }]}>
                {descriptor.label}
              </Text>
              <Text
                style={[
                  applicationStyles.value,
                  { color: stateColor(descriptor.state, palette) },
                ]}>
                {descriptor.stateLabel}
              </Text>
            </View>
            <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
              用途：{descriptor.purpose}
            </Text>
            <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
              {descriptor.guidance}
            </Text>
            {descriptor.action !== null && descriptor.actionLabel !== null ? (
              <ActionButton
                label={
                  busyKey === descriptor.key
                    ? '正在打开…'
                    : descriptor.actionLabel
                }
                onPress={() => {
                  handleAction(descriptor.key, descriptor.action).catch(
                    () => undefined,
                  );
                }}
                disabled={busyKey !== null}
                tone="secondary"
                isDarkMode={isDarkMode}
              />
            ) : null}
          </Card>
        ))
      )}

      <ActionButton
        label="重新检测权限状态"
        onPress={refresh}
        tone="secondary"
        isDarkMode={isDarkMode}
      />
      {message !== null ? (
        <MessageText isDarkMode={isDarkMode}>{message}</MessageText>
      ) : null}
    </>
  );
}
