import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { getCurrentSynchronizationCursor } from '../data/database/changeLog';
import { getDeviceIdentifier } from '../data/database/repository';
import { listLanAddresses } from '../platform/networkAddress';
import {
  describeAutomaticSynchronizationBlock,
  describeAutomaticSynchronizationTrigger,
  isDailySynchronizationDue,
  resolveLanNetworkKey,
  shouldRunAutomaticSynchronization,
  type AutomaticSynchronizationTrigger,
} from '../feature/synchronization/automaticSynchronizationPolicy';
import {
  clearAutomaticSynchronizationNetworkKey,
  readAutomaticSynchronizationCursor,
  readAutomaticSynchronizationNetworkKey,
  readLastAutomaticSynchronizationAt,
  recordAutomaticSynchronizationSuccess,
  writeAutomaticSynchronizationNetworkKey,
} from '../feature/synchronization/automaticSynchronizationState';
import {
  createSynchronizationScanner,
  type DiscoveredSynchronizationService,
  type SynchronizationDiscoveryHandle,
} from '../feature/synchronization/discovery';
import {
  clearPairedPeers,
  getLocalDeviceDisplayName,
  listPairedPeers,
} from '../feature/synchronization/pairingIdentity';
import type { PairingMode } from '../feature/synchronization/protocol';
import {
  REALTIME_DISCOVERY_DURATION_MILLISECONDS,
  REALTIME_SYNCHRONIZATION_INTERVAL_MILLISECONDS,
  findPairedPeerService,
  shouldInitiateSynchronization,
  type PairedPeer,
} from '../feature/synchronization/realtimeSynchronization';
import {
  startHostSession,
  type SynchronizationHostSession,
} from '../feature/synchronization/synchronizationServer';
import {
  probeManualHost,
  synchronizeWithHost,
} from '../feature/synchronization/synchronizationClient';
import { parseManualHostAddress } from '../feature/synchronization/manualHost';
import { takeSynchronizationSnapshot } from '../feature/backup/synchronizationSnapshot';

const MANUAL_PROBE_TIMEOUT_MILLISECONDS = 5000;

/** 写入对端数据前先拍快照；返回 Promise 供同步流程等待，失败时中止同步。 */
async function snapshotBeforeSynchronization(peerDisplayName: string): Promise<void> {
  await takeSynchronizationSnapshot(peerDisplayName);
}

/** mDNS 结果与手动连接的设备合并，同一设备以扫描结果为准（地址更新更及时）。 */
function mergeServices(
  discovered: readonly DiscoveredSynchronizationService[],
  manual: readonly DiscoveredSynchronizationService[],
): DiscoveredSynchronizationService[] {
  const seen = new Set(
    discovered.map(service => service.announcement.deviceIdentifier),
  );
  return [
    ...discovered,
    ...manual.filter(
      service => !seen.has(service.announcement.deviceIdentifier),
    ),
  ];
}

const MAXIMUM_EVENT_LINES = 40;

export interface RealtimeSynchronizationState {
  isHosting: boolean;
  pairingCode: string;
  pairingMode: PairingMode;
  hostPort: number;
  peerCount: number;
  pairedPeers: PairedPeer[];
  isSynchronizing: boolean;
  lastSyncedAt: number | null;
  /** 配对时记住的 IPv4 /24 网段，null 表示还没记下来。 */
  automaticSynchronizationNetworkKey: string | null;
  /** 当前局域网是否就是配对时那个；null 表示本次前台还没检测过。 */
  isOnPairedNetwork: boolean | null;
  lastError: string | null;
  services: DiscoveredSynchronizationService[];
  events: string[];
  refreshPeers: () => void;
  restartHost: () => void;
  clearPairings: () => void;
  synchronizeNow: (
    service: DiscoveredSynchronizationService,
    pairingCode?: string,
  ) => Promise<boolean>;
  /** 按「IP:端口」探测对端，成功后加入设备列表并参与自动同步；返回错误信息或 null。 */
  connectManually: (input: string) => Promise<string | null>;
}

export interface UseRealtimeSynchronizationOptions {
  /** 数据库初始化完成后再开启，避免首屏 effect 访问未建好的表。 */
  enabled: boolean;
  onDataChanged: () => void;
  /** 本地数据刷新计数：变化时检查同步游标，判断题库是否有本机新写入。 */
  dataVersion: number;
}

/**
 * 配对一次之后的前台自动同步：
 * - App 在前台时自动启动临时服务并持续扫描，两端都在前台时按设备标识字典序选出发起方；
 * - 打开 App、题库有本机新写入、距上次同步满一天都会立即用长期密钥免码重连；
 * - 另有 1 分钟兜底轮询捕捉对端上线；都只在配对时那个局域网网段里执行；
 * - 进后台立即停服务、停扫描、取消在途请求，回前台自动恢复，不引入后台常驻服务。
 */
export function useRealtimeSynchronization({
  enabled,
  onDataChanged,
  dataVersion,
}: UseRealtimeSynchronizationOptions): RealtimeSynchronizationState {
  const [isActive, setIsActive] = useState(
    () => AppState.currentState === 'active',
  );
  const [isHosting, setIsHosting] = useState(false);
  const [pairingCode, setPairingCode] = useState('');
  const [pairingMode, setPairingMode] = useState<PairingMode>('code');
  const [hostPort, setHostPort] = useState(0);
  const [peerCount, setPeerCount] = useState(0);
  const [pairedPeers, setPairedPeers] = useState<PairedPeer[]>([]);
  const [isSynchronizing, setIsSynchronizing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [automaticSynchronizationNetworkKey, setAutomaticSynchronizationNetworkKey] =
    useState<string | null>(null);
  const [isOnPairedNetwork, setIsOnPairedNetwork] = useState<boolean | null>(
    null,
  );
  const [lastError, setLastError] = useState<string | null>(null);
  const [services, setServices] = useState<DiscoveredSynchronizationService[]>(
    [],
  );
  const [events, setEvents] = useState<string[]>([]);
  const [pairingVersion, setPairingVersion] = useState(0);

  const servicesRef = useRef<DiscoveredSynchronizationService[]>([]);
  const discoveredRef = useRef<DiscoveredSynchronizationService[]>([]);
  const manualServicesRef = useRef<DiscoveredSynchronizationService[]>([]);
  const busyRef = useRef(false);
  const hostRef = useRef<SynchronizationHostSession | null>(null);
  const scannerRef = useRef<SynchronizationDiscoveryHandle | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const checkingTriggerRef = useRef(false);
  const startupPendingRef = useRef(true);
  const networkMismatchLoggedRef = useRef(false);
  const previousDataVersionRef = useRef(dataVersion);

  const appendEvent = useCallback((message: string) => {
    setEvents(current =>
      [`${new Date().toLocaleTimeString()} ${message}`, ...current].slice(
        0,
        MAXIMUM_EVENT_LINES,
      ),
    );
  }, []);

  const refreshPeers = useCallback(() => {
    try {
      const peers = listPairedPeers();
      setPairedPeers(peers);
      setPeerCount(peers.length);
    } catch {
      setPairedPeers([]);
      setPeerCount(0);
    }
  }, []);

  const restartHost = useCallback(() => {
    setPairingVersion(current => current + 1);
  }, []);

  const clearPairings = useCallback(() => {
    clearPairedPeers();
    clearAutomaticSynchronizationNetworkKey();
    setAutomaticSynchronizationNetworkKey(null);
    setIsOnPairedNetwork(null);
    appendEvent('已清除全部配对记录，下次同步需要重新输入配对码');
    refreshPeers();
    // 从 persistent 退回 code 模式需要重启临时服务。
    setPairingVersion(current => current + 1);
  }, [appendEvent, refreshPeers]);

  const runSynchronization = useCallback(
    async (
      service: DiscoveredSynchronizationService,
      pairingCodeOverride?: string,
    ): Promise<boolean> => {
      if (busyRef.current) {
        appendEvent('已有同步正在进行，跳过本次请求');
        return false;
      }
      busyRef.current = true;
      setIsSynchronizing(true);
      const controller = new AbortController();
      abortRef.current = controller;
      const peersBefore = listPairedPeers().length;
      try {
        const displayName = getLocalDeviceDisplayName();
        const summary = await synchronizeWithHost({
          service,
          pairingCode: pairingCodeOverride,
          displayName,
          onEvent: appendEvent,
          signal: controller.signal,
          beforeApplyingRemoteRecords: snapshotBeforeSynchronization,
        });
        const syncedAt = Date.now();
        setLastSyncedAt(syncedAt);
        setLastError(null);
        try {
          recordAutomaticSynchronizationSuccess(syncedAt);
        } catch {
          // 本机状态写不进去只影响触发判定，不把这次成功同步判成失败。
        }
        if (
          summary.writtenRecordCount > 0 ||
          summary.downloadedAttachmentCount > 0 ||
          summary.credentialCount > 0
        ) {
          onDataChanged();
        }
        const peersAfter = listPairedPeers();
        setPairedPeers(peersAfter);
        setPeerCount(peersAfter.length);
        // 只有首次配对导致配对数量变化时才重启服务切到长期密钥模式；
        // 常规自动同步不能每轮重启，否则对端连接会被打断。
        if (peersAfter.length !== peersBefore) {
          setPairingVersion(current => current + 1);
          // 首次配对成立时把当时的局域网记为「对应 WiFi」，后续自动同步只认这个网段。
          const pairedNetworkKey = resolveLanNetworkKey(
            await listLanAddresses(),
          );
          if (pairedNetworkKey !== null) {
            writeAutomaticSynchronizationNetworkKey(pairedNetworkKey);
            setAutomaticSynchronizationNetworkKey(pairedNetworkKey);
            setIsOnPairedNetwork(true);
          }
        }
        return true;
      } catch (error) {
        if (!controller.signal.aborted) {
          const message =
            error instanceof Error ? error.message : '自动同步失败';
          setLastError(message);
          appendEvent(`同步失败：${message}`);
        }
        return false;
      } finally {
        busyRef.current = false;
        abortRef.current = null;
        setIsSynchronizing(false);
      }
    },
    [appendEvent, onDataChanged],
  );

  /** 四类触发共用的判定入口：先确认网段与配对，再按触发类型决定是否真的同步。 */
  const triggerAutomaticSynchronization = useCallback(
    async (trigger: AutomaticSynchronizationTrigger): Promise<void> => {
      if (!enabled || !isActive || checkingTriggerRef.current) {
        return;
      }
      checkingTriggerRef.current = true;
      try {
        const currentNetworkKey = resolveLanNetworkKey(
          await listLanAddresses(),
        );
        const storedNetworkKey = readAutomaticSynchronizationNetworkKey();
        const networkKeyMatches =
          currentNetworkKey !== null &&
          storedNetworkKey !== null &&
          currentNetworkKey === storedNetworkKey;
        setIsOnPairedNetwork(networkKeyMatches);
        const peers = listPairedPeers();
        const match = findPairedPeerService(servicesRef.current, peers);
        const decision = shouldRunAutomaticSynchronization({
          trigger,
          isActive: AppState.currentState === 'active',
          isSynchronizing: busyRef.current,
          hasPairedPeers: peers.length > 0,
          hasDiscoveredPeer: match !== null,
          networkKeyMatches,
          isInitiator:
            match !== null &&
            shouldInitiateSynchronization({
              appStateIsActive: true,
              isSynchronizing: false,
              localDeviceIdentifier: getDeviceIdentifier(),
              peerDeviceIdentifier: match.peer.deviceIdentifier,
            }),
          lastSyncedAt: readLastAutomaticSynchronizationAt(),
          now: Date.now(),
          currentCursor: getCurrentSynchronizationCursor(),
          cursorAtLastSynchronization: readAutomaticSynchronizationCursor(),
        });
        if (!decision.shouldRun) {
          if (
            decision.reason === 'network-mismatch' &&
            !networkMismatchLoggedRef.current
          ) {
            networkMismatchLoggedRef.current = true;
            appendEvent(describeAutomaticSynchronizationBlock(decision.reason));
          }
          return;
        }
        networkMismatchLoggedRef.current = false;
        if (match === null) {
          return;
        }
        if (trigger === 'startup') {
          startupPendingRef.current = false;
        }
        appendEvent(
          `${describeAutomaticSynchronizationTrigger(trigger)}${
            decision.isDailyDue ? '（距上次同步已满一天）' : ''
          }`,
        );
        await runSynchronization(match.service);
      } catch {
        // 网卡、设置或游标读取失败不该让前台循环崩掉，下一轮触发会重试。
      } finally {
        checkingTriggerRef.current = false;
      }
    },
    [appendEvent, enabled, isActive, runSynchronization],
  );

  // 本地数据刷新后检查同步游标；同步成功自身也会刷新一次，此时游标已对齐，不会自激。
  useEffect(() => {
    if (previousDataVersionRef.current === dataVersion) {
      return;
    }
    previousDataVersionRef.current = dataVersion;
    if (!enabled || !isActive) {
      return;
    }
    triggerAutomaticSynchronization('data-changed').catch(() => undefined);
  }, [dataVersion, enabled, isActive, triggerAutomaticSynchronization]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      setIsActive(state === 'active');
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!enabled) {
      return undefined;
    }
    refreshPeers();
    let storedNetworkKey: string | null = null;
    try {
      setLastSyncedAt(readLastAutomaticSynchronizationAt());
      storedNetworkKey = readAutomaticSynchronizationNetworkKey();
      setAutomaticSynchronizationNetworkKey(storedNetworkKey);
    } catch {
      // 本机状态读不出来时按「未记住网段」处理，不会让启动崩溃。
    }
    let cancelled = false;
    // 旧版本已有配对但没有记录网段：按当前局域网补记一次，
    // 否则升级后 networkKeyMatches 永远为 false，自动同步会一直停摆。
    const rememberPairedNetwork = async () => {
      if (storedNetworkKey !== null || listPairedPeers().length === 0) {
        return;
      }
      const currentNetworkKey = resolveLanNetworkKey(
        await listLanAddresses(),
      );
      if (cancelled || currentNetworkKey === null) {
        return;
      }
      writeAutomaticSynchronizationNetworkKey(currentNetworkKey);
      setAutomaticSynchronizationNetworkKey(currentNetworkKey);
      appendEvent(`已按当前局域网 ${currentNetworkKey}.0/24 记住配对时的 WiFi`);
    };
    rememberPairedNetwork().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [appendEvent, enabled, refreshPeers]);

  // 前台临时服务：配对状态变化会重启服务以切换 code / persistent 模式。
  useEffect(() => {
    if (!enabled || !isActive) {
      return undefined;
    }
    let cancelled = false;
    let session: SynchronizationHostSession | null = null;
    setIsHosting(false);
    startHostSession({
      displayName: getLocalDeviceDisplayName(),
      onEvent: appendEvent,
      beforeApplyingRemoteRecords: snapshotBeforeSynchronization,
    })
      .then(started => {
        if (cancelled) {
          started.stop().catch(() => undefined);
          return;
        }
        session = started;
        hostRef.current = started;
        setIsHosting(true);
        setPairingCode(started.pairingCode);
        setPairingMode(started.pairingMode);
        setHostPort(started.port);
      })
      .catch(error => {
        if (!cancelled) {
          appendEvent(
            `临时服务启动失败：${error instanceof Error ? error.message : '未知原因'}`,
          );
        }
      });
    return () => {
      cancelled = true;
      const current = session ?? hostRef.current;
      hostRef.current = null;
      setIsHosting(false);
      setPairingCode('');
      setPairingMode('code');
      setHostPort(0);
      current?.stop().catch(() => undefined);
    };
  }, [appendEvent, enabled, isActive, pairingVersion]);

  // 前台持续扫描 + 四类自动同步触发；离开前台时全部停掉。
  useEffect(() => {
    if (!enabled || !isActive) {
      return undefined;
    }
    discoveredRef.current = [];
    servicesRef.current = [...manualServicesRef.current];
    setServices(servicesRef.current);
    startupPendingRef.current = true;
    networkMismatchLoggedRef.current = false;
    setIsOnPairedNetwork(null);
    const scanner = createSynchronizationScanner({
      durationMilliseconds: REALTIME_DISCOVERY_DURATION_MILLISECONDS,
      onServicesChanged: discovered => {
        const remoteOnly = discovered.filter(
          service =>
            service.announcement.deviceIdentifier !== getDeviceIdentifier(),
        );
        discoveredRef.current = remoteOnly;
        servicesRef.current = mergeServices(remoteOnly, manualServicesRef.current);
        setServices(servicesRef.current);
        // 打开 App 或回前台后，一发现已配对设备就立刻同步，不等第一个轮询间隔。
        if (startupPendingRef.current) {
          triggerAutomaticSynchronization('startup').catch(() => undefined);
        }
      },
      onError: error => appendEvent(`发现服务出错：${error.message}`),
    });
    scannerRef.current = scanner;

    // 手工连接过的设备不依赖 mDNS，进入前台先判一次。
    triggerAutomaticSynchronization('startup').catch(() => undefined);
    const timer = setInterval(() => {
      let trigger: AutomaticSynchronizationTrigger = 'poll';
      try {
        if (
          isDailySynchronizationDue(
            readLastAutomaticSynchronizationAt(),
            Date.now(),
          )
        ) {
          trigger = 'daily';
        }
      } catch {
        // 本机状态读不出来时按兜底轮询处理。
      }
      triggerAutomaticSynchronization(trigger).catch(() => undefined);
    }, REALTIME_SYNCHRONIZATION_INTERVAL_MILLISECONDS);

    return () => {
      clearInterval(timer);
      scanner.stop();
      scannerRef.current = null;
      abortRef.current?.abort();
      servicesRef.current = [];
      discoveredRef.current = [];
    };
  }, [appendEvent, enabled, isActive, triggerAutomaticSynchronization]);

  const connectManually = useCallback(
    async (input: string): Promise<string | null> => {
      const address = parseManualHostAddress(input);
      if (address === null) {
        return '地址格式不对，请输入对端同步页显示的「IP:端口」，例如 192.168.1.23:38517';
      }
      const controller = new AbortController();
      const timer = setTimeout(
        () => controller.abort(),
        MANUAL_PROBE_TIMEOUT_MILLISECONDS,
      );
      try {
        appendEvent(`正在连接 ${address.host}:${address.port}…`);
        const service = await probeManualHost(address, fetch, controller.signal);
        const deviceIdentifier = service.announcement.deviceIdentifier;
        manualServicesRef.current = [
          service,
          ...manualServicesRef.current.filter(
            existing => existing.announcement.deviceIdentifier !== deviceIdentifier,
          ),
        ];
        servicesRef.current = mergeServices(
          discoveredRef.current,
          manualServicesRef.current,
        );
        setServices(servicesRef.current);
        appendEvent(`已找到 ${service.announcement.displayName || service.host}`);
        return null;
      } catch (error) {
        const message = controller.signal.aborted
          ? '连接超时：确认两台设备在同一 WiFi，且对端停留在同步页'
          : error instanceof Error
            ? error.message
            : '连接失败';
        appendEvent(`手动连接失败：${message}`);
        return message;
      } finally {
        clearTimeout(timer);
      }
    },
    [appendEvent],
  );

  // 同步事件、扫描结果与下载进度都会让根组件重渲染；返回对象按字段 memo，
  // 保证只有真正变化的字段才换引用，传给子组件的其余回调不跟着失效。
  return useMemo(
    () => ({
      isHosting,
      pairingCode,
      pairingMode,
      hostPort,
      peerCount,
      pairedPeers,
      isSynchronizing,
      lastSyncedAt,
      automaticSynchronizationNetworkKey,
      isOnPairedNetwork,
      lastError,
      services,
      events,
      refreshPeers,
      restartHost,
      clearPairings,
      synchronizeNow: runSynchronization,
      connectManually,
    }),
    [
      isHosting,
      pairingCode,
      pairingMode,
      hostPort,
      peerCount,
      pairedPeers,
      isSynchronizing,
      lastSyncedAt,
      automaticSynchronizationNetworkKey,
      isOnPairedNetwork,
      lastError,
      services,
      events,
      refreshPeers,
      restartHost,
      clearPairings,
      runSynchronization,
      connectManually,
    ],
  );
}
