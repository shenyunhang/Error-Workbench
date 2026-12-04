import React, { useCallback, useEffect, useState } from 'react';
import { Alert, ScrollView, Text, TouchableOpacity } from 'react-native';
import {
  getSetting,
  listPairedDevices,
  type PairedDeviceRecord,
} from '../../data/database/repository';
import {
  getLocalDeviceDisplayName,
  setLocalDeviceDisplayName,
} from '../../feature/synchronization/pairingIdentity';
import {
  ActionButton,
  Card,
  MessageText,
  PageHeader,
  SectionTitle,
  StatusLine,
  TextField,
  usePalette,
} from '../components';
import {
  applyPermissionAction,
  readSynchronizationPermissionGuidance,
} from '../../platform/permissions';
import { applicationStyles } from '../styles';
import type { RealtimeSynchronizationState } from '../useRealtimeSynchronization';

interface SynchronizationScreenProps {
  isDarkMode: boolean;
  /** 由导航栈按真实来处生成。 */
  backLabel: string;
  onBack: () => void;
  onMessage: (message: string) => void;
  realtime: RealtimeSynchronizationState;
}

export default function SynchronizationScreen({
  isDarkMode,
  backLabel,
  onBack,
  onMessage,
  realtime,
}: SynchronizationScreenProps) {
  const palette = usePalette(isDarkMode);
  const [displayName, setDisplayName] = useState(() =>
    getSetting('local_device_display_name') ?? 'Android 设备',
  );
  const [pairingCodeInput, setPairingCodeInput] = useState('');
  const [selectedServiceName, setSelectedServiceName] = useState<string | null>(
    null,
  );
  const [pairedDevices, setPairedDevices] = useState<PairedDeviceRecord[]>([]);
  const [permissionGuidance, setPermissionGuidance] = useState<string | null>(
    null,
  );

  const refreshPairedDevices = useCallback(() => {
    try {
      setPairedDevices(listPairedDevices());
    } catch (error) {
      onMessage(error instanceof Error ? error.message : '读取配对设备失败');
    }
  }, [onMessage]);

  useEffect(() => {
    refreshPairedDevices();
    // 只读检查，失败静默；权限未开启只提示，不阻止启动临时服务。
    readSynchronizationPermissionGuidance()
      .then(setPermissionGuidance)
      .catch(() => setPermissionGuidance(null));
  }, [refreshPairedDevices, realtime.peerCount, realtime.lastSyncedAt]);

  useEffect(() => {
    if (
      selectedServiceName !== null &&
      !realtime.services.some(service => service.name === selectedServiceName)
    ) {
      setSelectedServiceName(null);
    }
  }, [realtime.services, selectedServiceName]);

  const handleSaveDisplayName = useCallback(() => {
    const trimmed = displayName.trim();
    if (trimmed.length === 0) {
      onMessage('本机显示名称不能为空');
      return;
    }
    setDisplayName(trimmed);
    // pairIdentity 与页面共用同一个 local_ 设置键，避免两处写入不同值。
    setLocalDeviceDisplayName(trimmed);
    realtime.restartHost();
    onMessage('显示名称已保存，临时服务已用新名称重新广播');
  }, [displayName, onMessage, realtime]);

  const selectedService = realtime.services.find(
    service => service.name === selectedServiceName,
  );
  const selectedAlreadyPaired =
    selectedService !== undefined &&
    realtime.pairedPeers.some(
      peer =>
        peer.deviceIdentifier ===
        selectedService.announcement.deviceIdentifier,
    );
  const selectedNeedsPairingCode =
    selectedService?.announcement.pairingMode === 'code' &&
    !selectedAlreadyPaired;

  const handleSynchronize = useCallback(async () => {
    if (selectedService === undefined) {
      onMessage('请先选择一个扫描到的设备');
      return;
    }
    if (selectedNeedsPairingCode && !/^\d{6}$/.test(pairingCodeInput.trim())) {
      onMessage('请输入对端显示的六位配对码');
      return;
    }
    const succeeded = await realtime.synchronizeNow(
      selectedService,
      selectedNeedsPairingCode ? pairingCodeInput.trim() : undefined,
    );
    if (succeeded) {
      setPairingCodeInput('');
      refreshPairedDevices();
      onMessage('同步完成，配置与 API Key 已随数据一起同步');
    }
  }, [
    onMessage,
    pairingCodeInput,
    realtime,
    refreshPairedDevices,
    selectedNeedsPairingCode,
    selectedService,
  ]);

  const handleClearPairings = useCallback(() => {
    Alert.alert(
      '清除全部配对记录',
      '清除后两端会退回首次配对模式，需要重新输入一次六位配对码。已同步的数据不会被删除。',
      [
        { text: '取消', style: 'cancel' },
        {
          text: '清除',
          style: 'destructive',
          onPress: () => {
            realtime.clearPairings();
            refreshPairedDevices();
            onMessage('已清除配对记录');
          },
        },
      ],
    );
  }, [onMessage, realtime, refreshPairedDevices]);

  return (
    <ScrollView
      style={[applicationStyles.container, { backgroundColor: palette.background }]}
      contentContainerStyle={applicationStyles.content}>
      <ActionButton
        label={backLabel}
        onPress={onBack}
        tone="secondary"
        isDarkMode={isDarkMode}
      />
      <PageHeader title="局域网同步" isDarkMode={isDarkMode} />
      <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
        首次在同一 WiFi 下输入一次六位配对码，之后两台设备只要都在前台就会自动保持同步。大模型配置（含 API Key 明文）随数据一起同步；App 进入后台会暂停，回到前台自动恢复，不占用后台常驻服务。数据不经过任何服务器。
      </Text>

      {permissionGuidance !== null ? (
        <Card isDarkMode={isDarkMode}>
          <MessageText isDarkMode={isDarkMode} tone="error">
            {permissionGuidance}
          </MessageText>
          <ActionButton
            label="去开启本地网络权限"
            onPress={() => {
              applyPermissionAction('localNetwork')
                .then(() =>
                  readSynchronizationPermissionGuidance().then(
                    setPermissionGuidance,
                  ),
                )
                .catch(() => undefined);
            }}
            tone="secondary"
            isDarkMode={isDarkMode}
          />
        </Card>
      ) : null}

      <SectionTitle isDarkMode={isDarkMode}>实时同步状态</SectionTitle>
      <Card isDarkMode={isDarkMode}>
        <StatusLine
          label="临时服务"
          value={realtime.isHosting ? `监听端口 ${realtime.hostPort}` : '未启动'}
          isDarkMode={isDarkMode}
        />
        <StatusLine
          label="配对模式"
          value={
            realtime.pairingMode === 'persistent'
              ? '已配对 · 免码自动同步'
              : '等待首次配对'
          }
          isDarkMode={isDarkMode}
        />
        <StatusLine
          label="已配对设备"
          value={`${realtime.peerCount} 台`}
          isDarkMode={isDarkMode}
        />
        <StatusLine
          label="自动同步"
          value={realtime.isSynchronizing ? '正在同步…' : '空闲（每 10 秒检查一次）'}
          isDarkMode={isDarkMode}
        />
        <StatusLine
          label="最近同步"
          value={
            realtime.lastSyncedAt === null
              ? '尚未同步'
              : new Date(realtime.lastSyncedAt).toLocaleString()
          }
          isDarkMode={isDarkMode}
        />
        {realtime.pairingMode === 'code' ? (
          <>
            <Text
              style={[applicationStyles.pairingCode, { color: palette.primary }]}>
              {realtime.isHosting ? realtime.pairingCode : '------'}
            </Text>
            <MessageText isDarkMode={isDarkMode}>
              把这六位数字告诉另一端，只需输入一次；配对码会固定保存，清除配对后才会重新生成。
            </MessageText>
          </>
        ) : (
          <MessageText isDarkMode={isDarkMode}>
            长期配对凭据已保存，无需再输入配对码。两台设备都保持前台即可自动同步。
          </MessageText>
        )}
        {realtime.lastError !== null ? (
          <MessageText isDarkMode={isDarkMode} tone="error">
            {realtime.lastError}
          </MessageText>
        ) : null}
      </Card>

      <SectionTitle isDarkMode={isDarkMode}>本机设置</SectionTitle>
      <TextField
        label="本机显示名称"
        value={displayName}
        onChangeText={setDisplayName}
        isDarkMode={isDarkMode}
      />
      <ActionButton
        label="保存并重新广播"
        onPress={handleSaveDisplayName}
        tone="secondary"
        isDarkMode={isDarkMode}
      />

      <SectionTitle isDarkMode={isDarkMode}>附近设备与首次配对</SectionTitle>
      {realtime.services.length === 0 ? (
        <MessageText isDarkMode={isDarkMode}>
          正在持续扫描同一 WiFi 下的设备。若无结果，请确认两台设备都在前台、连的是同一 WiFi，且路由器没有开启 AP 隔离。
        </MessageText>
      ) : (
        realtime.services.map(service => (
          <TouchableOpacity
            key={service.name}
            style={[
              applicationStyles.listItem,
              {
                backgroundColor: palette.surface,
                borderColor:
                  selectedServiceName === service.name
                    ? palette.primary
                    : palette.border,
              },
            ]}
            onPress={() => setSelectedServiceName(service.name)}>
            <Text
              style={[applicationStyles.listItemTitle, { color: palette.text }]}>
              {service.announcement.displayName}
            </Text>
            <Text
              style={[applicationStyles.listItemMeta, { color: palette.mutedText }]}>
              {`${service.baseUrl} · ${
                service.announcement.pairingMode === 'persistent'
                  ? '已配对模式'
                  : '需要首次配对码'
              } · schema ${service.announcement.schemaVersion}`}
            </Text>
          </TouchableOpacity>
        ))
      )}

      {selectedNeedsPairingCode ? (
        <TextField
          label="对端显示的六位配对码"
          value={pairingCodeInput}
          onChangeText={setPairingCodeInput}
          placeholder="000000"
          keyboardType="numeric"
          isDarkMode={isDarkMode}
        />
      ) : null}
      <ActionButton
        label={
          realtime.isSynchronizing
            ? '正在同步…'
            : selectedAlreadyPaired
              ? '立即同步一次'
              : '配对并同步'
        }
        onPress={handleSynchronize}
        disabled={realtime.isSynchronizing || selectedService === undefined}
        isDarkMode={isDarkMode}
      />
      <MessageText isDarkMode={isDarkMode}>
        同步内容包含题目、复习记录、学科与学生档案、附件、大模型配置以及钥匙串里的 API Key，全部走配对会话的加密信封。
      </MessageText>

      <SectionTitle isDarkMode={isDarkMode}>已配对设备</SectionTitle>
      {pairedDevices.length === 0 ? (
        <MessageText isDarkMode={isDarkMode}>还没有配对记录</MessageText>
      ) : (
        pairedDevices.map(device => (
          <Card key={device.deviceIdentifier} isDarkMode={isDarkMode}>
            <StatusLine label="名称" value={device.displayName} isDarkMode={isDarkMode} />
            <StatusLine
              label="指纹"
              value={device.fingerprint}
              isDarkMode={isDarkMode}
            />
            <StatusLine
              label="最近同步"
              value={
                device.lastSyncedAt === null
                  ? '从未'
                  : new Date(device.lastSyncedAt).toLocaleString()
              }
              isDarkMode={isDarkMode}
            />
          </Card>
        ))
      )}
      <ActionButton
        label="清除全部配对记录"
        onPress={handleClearPairings}
        tone="danger"
        isDarkMode={isDarkMode}
      />

      <SectionTitle isDarkMode={isDarkMode}>同步日志</SectionTitle>
      <Card isDarkMode={isDarkMode}>
        <StatusLine
          label="本机名称"
          value={getLocalDeviceDisplayName()}
          isDarkMode={isDarkMode}
        />
        {realtime.events.length === 0 ? (
          <MessageText isDarkMode={isDarkMode}>暂无日志</MessageText>
        ) : (
          realtime.events.map((line, index) => (
            <Text
              key={`${index}-${line}`}
              style={[applicationStyles.logLine, { color: palette.mutedText }]}>
              {line}
            </Text>
          ))
        )}
      </Card>
    </ScrollView>
  );
}
