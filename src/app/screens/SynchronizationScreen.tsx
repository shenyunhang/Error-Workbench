import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import {
  getDeviceIdentifier,
  getSetting,
  listPairedDevices,
  setSetting,
  type PairedDeviceRecord,
} from '../../data/database/repository';
import {
  createSynchronizationScanner,
  type DiscoveredSynchronizationService,
  type SynchronizationDiscoveryHandle,
} from '../../feature/synchronization/discovery';
import { startHostSession, type SynchronizationHostSession } from '../../feature/synchronization/synchronizationServer';
import {
  synchronizeWithHost,
  type SynchronizationSummary,
} from '../../feature/synchronization/synchronizationClient';
import {
  ActionButton,
  Card,
  ChoiceChip,
  MessageText,
  SectionTitle,
  StatusLine,
  TextField,
  ToggleRow,
  usePalette,
} from '../components';
import {
  applyPermissionAction,
  readSynchronizationPermissionGuidance,
} from '../../platform/permissions';
import { applicationStyles } from '../styles';

interface SynchronizationScreenProps {
  isDarkMode: boolean;
  onDataChanged: () => void;
  onMessage: (message: string) => void;
}

type SynchronizationMode = 'host' | 'client';

const MAXIMUM_LOG_LINES = 40;

export default function SynchronizationScreen({
  isDarkMode,
  onDataChanged,
  onMessage,
}: SynchronizationScreenProps) {
  const palette = usePalette(isDarkMode);
  const [mode, setMode] = useState<SynchronizationMode>('host');
  const [displayName, setDisplayName] = useState(
    () => getSetting('local_device_display_name') ?? 'Android 设备',
  );
  const [hostAllowCredentials, setHostAllowCredentials] = useState(false);
  const [clientIncludeCredentials, setClientIncludeCredentials] =
    useState(false);
  const [pairingCodeInput, setPairingCodeInput] = useState('');
  const [isHosting, setIsHosting] = useState(false);
  const [hostPairingCode, setHostPairingCode] = useState('');
  const [hostPort, setHostPort] = useState(0);
  const [isScanning, setIsScanning] = useState(false);
  const [isSynchronizing, setIsSynchronizing] = useState(false);
  const [services, setServices] = useState<DiscoveredSynchronizationService[]>(
    [],
  );
  const [selectedServiceName, setSelectedServiceName] = useState<string | null>(
    null,
  );
  const [summary, setSummary] = useState<SynchronizationSummary | null>(null);
  const [logs, setLogs] = useState<string[]>([]);
  const [pairedDevices, setPairedDevices] = useState<PairedDeviceRecord[]>([]);
  const [localDeviceIdentifier, setLocalDeviceIdentifier] = useState('');
  const [permissionGuidance, setPermissionGuidance] = useState<string | null>(
    null,
  );

  const hostSessionRef = useRef<SynchronizationHostSession | null>(null);
  const scannerRef = useRef<SynchronizationDiscoveryHandle | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const appendLog = useCallback((message: string) => {
    setLogs(current =>
      [`${new Date().toLocaleTimeString()} ${message}`, ...current].slice(
        0,
        MAXIMUM_LOG_LINES,
      ),
    );
  }, []);

  const refreshPairedDevices = useCallback(() => {
    try {
      setPairedDevices(listPairedDevices());
      setLocalDeviceIdentifier(getDeviceIdentifier());
    } catch (error) {
      onMessage(error instanceof Error ? error.message : '读取配对设备失败');
    }
  }, [onMessage]);

  const stopHost = useCallback(async () => {
    const session = hostSessionRef.current;
    hostSessionRef.current = null;
    if (session !== null) {
      await session.stop();
    }
    setIsHosting(false);
    setHostPairingCode('');
    setHostPort(0);
  }, []);

  useEffect(() => {
    refreshPairedDevices();
    // 只读检查，失败静默；权限未开启只提示，不阻止启动临时服务。
    readSynchronizationPermissionGuidance()
      .then(setPermissionGuidance)
      .catch(() => setPermissionGuidance(null));
    return () => {
      stopHost().catch(() => undefined);
      scannerRef.current?.stop();
      abortControllerRef.current?.abort();
    };
  }, [refreshPairedDevices, stopHost]);

  // 设计约束：Android 首期不依赖后台保活，进后台主动关闭临时服务。
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active' && hostSessionRef.current !== null) {
        appendLog('App 进入后台，临时同步服务已关闭');
        stopHost().catch(() => undefined);
      }
    });
    return () => subscription.remove();
  }, [appendLog, stopHost]);

  const handleStartHost = useCallback(async () => {
    if (isHosting) {
      return;
    }
    appendLog('正在启动临时服务…');
    try {
      setSetting('local_device_display_name', displayName.trim());
      const session = await startHostSession({
        displayName: displayName.trim(),
        allowCredentialSynchronization: hostAllowCredentials,
        onEvent: appendLog,
      });
      hostSessionRef.current = session;
      setIsHosting(true);
      setHostPairingCode(session.pairingCode);
      setHostPort(session.port);
      refreshPairedDevices();
    } catch (error) {
      appendLog(error instanceof Error ? error.message : '启动失败');
    }
  }, [
    appendLog,
    displayName,
    hostAllowCredentials,
    isHosting,
    refreshPairedDevices,
  ]);

  const handleStopHost = useCallback(async () => {
    await stopHost();
    appendLog('已手动关闭临时服务');
  }, [appendLog, stopHost]);

  const handleScan = useCallback(() => {
    scannerRef.current?.stop();
    setServices([]);
    setSelectedServiceName(null);
    setIsScanning(true);
    appendLog('正在扫描同一 WiFi 下的同步服务…');
    const scanner = createSynchronizationScanner({
      durationMilliseconds: 8_000,
      onServicesChanged: discovered => setServices([...discovered]),
      onError: error => appendLog(`发现服务出错：${error.message}`),
    });
    scannerRef.current = scanner;
    scanner.finished
      .then(() => {
        setIsScanning(false);
        appendLog('扫描结束');
      })
      .catch(() => setIsScanning(false));
  }, [appendLog]);

  const handleSynchronize = useCallback(async () => {
    const service = services.find(
      item => item.name === selectedServiceName,
    );
    if (service === undefined) {
      appendLog('请先扫描并选择一个同步服务');
      return;
    }
    if (pairingCodeInput.replace(/\D/g, '').length !== 6) {
      appendLog('请输入对端显示的六位配对码');
      return;
    }
    setIsSynchronizing(true);
    const controller = new AbortController();
    abortControllerRef.current = controller;
    try {
      const result = await synchronizeWithHost({
        service,
        pairingCode: pairingCodeInput.replace(/\D/g, ''),
        displayName: displayName.trim(),
        includeCredentials: clientIncludeCredentials,
        onEvent: appendLog,
        signal: controller.signal,
      });
      setSummary(result);
      refreshPairedDevices();
      onDataChanged();
    } catch (error) {
      appendLog(error instanceof Error ? error.message : '同步失败');
    } finally {
      abortControllerRef.current = null;
      setIsSynchronizing(false);
    }
  }, [
    appendLog,
    clientIncludeCredentials,
    displayName,
    onDataChanged,
    pairingCodeInput,
    refreshPairedDevices,
    selectedServiceName,
    services,
  ]);

  const selectedService = services.find(
    item => item.name === selectedServiceName,
  );

  return (
    <ScrollView
      style={[applicationStyles.container, { backgroundColor: palette.background }]}
      contentContainerStyle={applicationStyles.content}>
      <Text style={[applicationStyles.title, { color: palette.text }]}>
        局域网同步
      </Text>
      <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
        一端在前台点「开始同步」并广播临时服务，另一端扫描后输入配对码。两台设备都需保持前台，同步完成后关闭服务。数据不经过任何服务器。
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

      <View style={applicationStyles.chipRow}>
        <ChoiceChip
          label="作为服务端（广播）"
          isSelected={mode === 'host'}
          onPress={() => setMode('host')}
          isDarkMode={isDarkMode}
        />
        <ChoiceChip
          label="作为客户端（连接）"
          isSelected={mode === 'client'}
          onPress={() => setMode('client')}
          isDarkMode={isDarkMode}
        />
      </View>

      <TextField
        label="本机显示名称"
        value={displayName}
        onChangeText={setDisplayName}
        isDarkMode={isDarkMode}
      />

      {mode === 'host' ? (
        <>
          <Card isDarkMode={isDarkMode}>
            <StatusLine
              label="服务状态"
              value={isHosting ? `监听端口 ${hostPort}` : '未启动'}
              isDarkMode={isDarkMode}
            />
            <Text
              style={[applicationStyles.pairingCode, { color: palette.primary }]}>
              {isHosting ? hostPairingCode : '------'}
            </Text>
            <MessageText isDarkMode={isDarkMode}>
              把这六位数字告诉另一端；配对码每次启动都会更换。
            </MessageText>
          </Card>
          <ToggleRow
            label="允许同步模型凭据"
            description="开启后，对端可读取本机 API Key，也可把它的 Key 写入本机钥匙串。凭据只在加密会话内传输。"
            value={hostAllowCredentials}
            onValueChange={setHostAllowCredentials}
            isDarkMode={isDarkMode}
          />
          {isHosting ? (
            <ActionButton label="关闭同步服务" onPress={handleStopHost} tone="danger" />
          ) : (
            <ActionButton label="开始同步（启动临时服务）" onPress={handleStartHost} />
          )}
        </>
      ) : (
        <>
          <ActionButton
            label={isScanning ? '扫描中…' : '扫描同一 WiFi 下的设备'}
            onPress={handleScan}
            disabled={isScanning}
          />
          {services.length === 0 ? (
            <MessageText isDarkMode={isDarkMode}>
              暂未发现服务。确认两台设备连的是同一 WiFi、服务端已点「开始同步」，且路由器没有开启 AP 隔离。
            </MessageText>
          ) : (
            services.map(service => (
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
                  {`${service.baseUrl} · schema ${service.announcement.schemaVersion}`}
                </Text>
              </TouchableOpacity>
            ))
          )}

          <TextField
            label="对端显示的六位配对码"
            value={pairingCodeInput}
            onChangeText={setPairingCodeInput}
            placeholder="000000"
            keyboardType="numeric"
            isDarkMode={isDarkMode}
          />
          <ToggleRow
            label="同步模型凭据"
            description="默认关闭：只同步 base_url、模型、温度、Prompt 与启用状态；API Key 留在本机。"
            value={clientIncludeCredentials}
            onValueChange={setClientIncludeCredentials}
            isDarkMode={isDarkMode}
          />
          <ActionButton
            label={isSynchronizing ? '正在同步…' : '开始双向同步'}
            onPress={handleSynchronize}
            disabled={isSynchronizing || selectedService === undefined}
            tone="secondary"
          />
          {summary !== null ? (
            <Card isDarkMode={isDarkMode}>
              <StatusLine label="对端设备" value={summary.peerDisplayName} isDarkMode={isDarkMode} />
              <StatusLine label="拉取记录" value={String(summary.pulledRecordCount)} isDarkMode={isDarkMode} />
              <StatusLine label="推送记录" value={String(summary.pushedRecordCount)} isDarkMode={isDarkMode} />
              <StatusLine label="本机写入" value={String(summary.writtenRecordCount)} isDarkMode={isDarkMode} />
              <StatusLine label="下载附件" value={String(summary.downloadedAttachmentCount)} isDarkMode={isDarkMode} />
              <StatusLine label="上传附件" value={String(summary.uploadedAttachmentCount)} isDarkMode={isDarkMode} />
              <StatusLine label="同步凭据" value={String(summary.credentialCount)} isDarkMode={isDarkMode} />
              <StatusLine label="时钟偏移" value={`${summary.clockOffsetMilliseconds} ms`} isDarkMode={isDarkMode} />
              {summary.skippedAttachmentCount > 0 ? (
                <MessageText isDarkMode={isDarkMode}>
                  {`有 ${summary.skippedAttachmentCount} 个附件超出单次上限，请再同步一次继续补齐。`}
                </MessageText>
              ) : null}
            </Card>
          ) : null}
        </>
      )}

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

      <SectionTitle isDarkMode={isDarkMode}>同步日志</SectionTitle>
      <Card isDarkMode={isDarkMode}>
        <StatusLine
          label="本机标识"
          value={localDeviceIdentifier || '读取中'}
          isDarkMode={isDarkMode}
        />
        {logs.length === 0 ? (
          <MessageText isDarkMode={isDarkMode}>暂无日志</MessageText>
        ) : (
          logs.map((line, index) => (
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
