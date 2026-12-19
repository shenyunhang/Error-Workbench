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
  CircularPageHeader,
  MessageText,
  SectionTitle,
  StatusLine,
  TextField,
  usePalette,
} from '../components';
import {
  applyPermissionAction,
  readSynchronizationPermissionGuidance,
} from '../../platform/permissions';
import { listLanAddresses } from '../../platform/networkAddress';
import type { LocalNetworkAddress } from '../../feature/synchronization/manualHost';
import {
  deleteSynchronizationSnapshot,
  listSynchronizationSnapshots,
  restoreSynchronizationSnapshot,
  type SynchronizationSnapshotEntry,
} from '../../feature/backup/synchronizationSnapshot';
import { applicationStyles } from '../styles';
import type { RealtimeSynchronizationState } from '../useRealtimeSynchronization';

interface SynchronizationScreenProps {
  isDarkMode: boolean;
  /** 由导航栈按真实来处生成。 */
  backLabel: string;
  onBack: () => void;
  onMessage: (message: string) => void;
  /** 快照回滚改了本机数据，通知各页面重新读取。 */
  onDataChanged: () => void;
  realtime: RealtimeSynchronizationState;
}

function formatByteLength(byteLength: number): string {
  if (byteLength < 1024 * 1024) {
    return `${Math.max(1, Math.round(byteLength / 1024))} KB`;
  }
  return `${(byteLength / 1024 / 1024).toFixed(1)} MB`;
}

export default function SynchronizationScreen({
  isDarkMode,
  backLabel,
  onBack,
  onMessage,
  onDataChanged,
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
  const [localAddresses, setLocalAddresses] = useState<LocalNetworkAddress[]>([]);
  const [manualAddressInput, setManualAddressInput] = useState('');
  const [isConnectingManually, setIsConnectingManually] = useState(false);
  const [manualError, setManualError] = useState<string | null>(null);
  const [snapshots, setSnapshots] = useState<SynchronizationSnapshotEntry[]>([]);
  const [isRestoring, setIsRestoring] = useState(false);

  const refreshSnapshots = useCallback(() => {
    listSynchronizationSnapshots()
      .then(setSnapshots)
      .catch(() => setSnapshots([]));
  }, []);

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
    refreshSnapshots();
  }, [refreshSnapshots, realtime.lastSyncedAt]);

  // 端口随临时服务重启而变，地址随 WiFi 切换而变，跟着 hostPort 一起刷新。
  useEffect(() => {
    listLanAddresses()
      .then(setLocalAddresses)
      .catch(() => setLocalAddresses([]));
  }, [realtime.hostPort]);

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

  const handleConnectManually = useCallback(async () => {
    setIsConnectingManually(true);
    setManualError(null);
    const error = await realtime.connectManually(manualAddressInput);
    setIsConnectingManually(false);
    setManualError(error);
    if (error === null) {
      onMessage('已连接，请在下方设备列表中选择它并配对');
    }
  }, [manualAddressInput, onMessage, realtime]);

  const handleRestoreSnapshot = useCallback(
    (snapshot: SynchronizationSnapshotEntry) => {
      Alert.alert(
        '回滚到这份快照',
        `本机数据会恢复到 ${new Date(snapshot.takenAt).toLocaleString()} 的状态，之后新增的题目会被删除。回滚前会自动再存一份当前状态，可以再滚回来。已配对设备下次同步时也会跟着回滚。`,
        [
          { text: '取消', style: 'cancel' },
          {
            text: '回滚',
            style: 'destructive',
            onPress: () => {
              setIsRestoring(true);
              restoreSynchronizationSnapshot(snapshot.filePath)
                .then(result => {
                  onDataChanged();
                  onMessage(
                    `已回滚：恢复 ${result.restoredCount} 条记录，移除 ${result.tombstonedCount} 条快照之后新增的记录`,
                  );
                })
                .catch(error =>
                  onMessage(
                    `回滚失败，本机数据未改动：${error instanceof Error ? error.message : '未知原因'}`,
                  ),
                )
                .finally(() => {
                  setIsRestoring(false);
                  refreshSnapshots();
                });
            },
          },
        ],
      );
    },
    [onDataChanged, onMessage, refreshSnapshots],
  );

  const handleDeleteSnapshot = useCallback(
    (snapshot: SynchronizationSnapshotEntry) => {
      Alert.alert(
        '删除这份快照？',
        '删除后这份历史数据就不能再用来回滚了，当前题目不会受影响。',
        [
          { text: '取消', style: 'cancel' },
          {
            text: '删除',
            style: 'destructive',
            onPress: () => {
              deleteSynchronizationSnapshot(snapshot.filePath)
                .then(() => onMessage('已删除快照'))
                .catch(error =>
                  onMessage(error instanceof Error ? error.message : '删除快照失败'),
                )
                .finally(refreshSnapshots);
            },
          },
        ],
      );
    },
    [onMessage, refreshSnapshots],
  );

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
      <CircularPageHeader
        title="局域网同步"
        backLabel={backLabel}
        onBack={onBack}
        isDarkMode={isDarkMode}
      />
      <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
        首次在同一 WiFi 下输入一次六位配对码，之后在配对时那个局域网里，打开 App、题库有变化、每天到点都会自动同步，另有 1 分钟兜底检查；换 WiFi 会暂停自动同步。大模型配置（含 API Key 明文）随数据一起同步；App 进入后台会暂停，回到前台自动恢复，不占用后台常驻服务。数据不经过任何服务器。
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
          label="本机地址"
          value={
            !realtime.isHosting
              ? '服务未启动'
              : localAddresses.length === 0
                ? '未连接 WiFi'
                : localAddresses
                    .map(entry => `${entry.address}:${realtime.hostPort}`)
                    .join('\n')
          }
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
          value={
            realtime.isSynchronizing
              ? '正在同步…'
              : '打开 App / 题库变化 / 每日 · 1 分钟兜底'
          }
          isDarkMode={isDarkMode}
        />
        <StatusLine
          label="对应 WiFi"
          value={
            realtime.automaticSynchronizationNetworkKey === null
              ? '尚未记录'
              : `${realtime.automaticSynchronizationNetworkKey}.0/24 · ${
                  realtime.isOnPairedNetwork === true
                    ? '当前在此网络'
                    : realtime.isOnPairedNetwork === false
                      ? '当前不在此网络'
                      : '待检测'
                }`
          }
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
            长期配对凭据已保存，无需再输入配对码。在配对时那个 WiFi 下，两台设备都保持前台即可自动同步；换 WiFi 后自动同步会暂停。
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

      <TextField
        label="扫描不到？手动输入对端地址"
        value={manualAddressInput}
        onChangeText={setManualAddressInput}
        placeholder="192.168.1.23:38517"
        keyboardType="numbers-and-punctuation"
        onSubmitEditing={handleConnectManually}
        isDarkMode={isDarkMode}
      />
      <ActionButton
        label={isConnectingManually ? '正在连接…' : '按地址连接'}
        onPress={handleConnectManually}
        disabled={isConnectingManually || manualAddressInput.trim().length === 0}
        tone="secondary"
        isDarkMode={isDarkMode}
      />
      {manualError !== null ? (
        <MessageText isDarkMode={isDarkMode} tone="error">
          {manualError}
        </MessageText>
      ) : (
        <MessageText isDarkMode={isDarkMode}>
          地址在对端同步页「实时同步状态」里的「本机地址」一行。路由器开了组播过滤时扫描会失败，手动地址仍然可用。
        </MessageText>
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

      <SectionTitle isDarkMode={isDarkMode}>同步前快照</SectionTitle>
      <MessageText isDarkMode={isDarkMode}>
        每次收到对端数据、写入本机之前自动保存一份（数据没变或距上一份不到 5 分钟时跳过），保留最近 5 份。快照只含记录不含图片；图片按内容存储、不会被同步删除，回滚后照常显示。
      </MessageText>
      {snapshots.length === 0 ? (
        <MessageText isDarkMode={isDarkMode}>还没有快照</MessageText>
      ) : (
        snapshots.map(snapshot => (
          <Card key={snapshot.fileName} isDarkMode={isDarkMode}>
            <StatusLine
              label="时间"
              value={new Date(snapshot.takenAt).toLocaleString()}
              isDarkMode={isDarkMode}
            />
            <StatusLine
              label="来源"
              value={
                snapshot.label.length === 0
                  ? '同步前'
                  : snapshot.label === '回滚前'
                    ? '回滚前自动保存'
                    : `与「${snapshot.label}」同步前`
              }
              isDarkMode={isDarkMode}
            />
            <StatusLine
              label="大小"
              value={formatByteLength(snapshot.byteLength)}
              isDarkMode={isDarkMode}
            />
            <ActionButton
              label={isRestoring ? '正在回滚…' : '回滚到此'}
              onPress={() => handleRestoreSnapshot(snapshot)}
              disabled={isRestoring || realtime.isSynchronizing}
              tone="secondary"
              isDarkMode={isDarkMode}
            />
            <ActionButton
              label="删除这份快照"
              onPress={() => handleDeleteSnapshot(snapshot)}
              disabled={isRestoring}
              tone="danger"
              isDarkMode={isDarkMode}
            />
          </Card>
        ))
      )}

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
