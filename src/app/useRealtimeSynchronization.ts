import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { getDeviceIdentifier } from '../data/database/repository';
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
}

/**
 * 配对一次之后的前台实时同步：
 * - App 在前台时自动启动临时服务并持续扫描，两端都在前台时按设备标识字典序选出发起方；
 * - 发起方每 10 秒用长期配对密钥免码重连一次，双向 pull/push；
 * - 进后台立即停服务、停扫描、取消在途请求，回前台自动恢复，不引入后台常驻服务。
 */
export function useRealtimeSynchronization({
  enabled,
  onDataChanged,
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
        setLastSyncedAt(Date.now());
        setLastError(null);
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

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      setIsActive(state === 'active');
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    refreshPeers();
  }, [enabled, refreshPeers]);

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

  // 前台持续扫描 + 定时自动同步；离开前台时全部停掉。
  useEffect(() => {
    if (!enabled || !isActive) {
      return undefined;
    }
    discoveredRef.current = [];
    servicesRef.current = [...manualServicesRef.current];
    setServices(servicesRef.current);
    const localDeviceIdentifier = getDeviceIdentifier();
    const scanner = createSynchronizationScanner({
      durationMilliseconds: REALTIME_DISCOVERY_DURATION_MILLISECONDS,
      onServicesChanged: discovered => {
        const remoteOnly = discovered.filter(
          service =>
            service.announcement.deviceIdentifier !== localDeviceIdentifier,
        );
        discoveredRef.current = remoteOnly;
        servicesRef.current = mergeServices(remoteOnly, manualServicesRef.current);
        setServices(servicesRef.current);
      },
      onError: error => appendEvent(`发现服务出错：${error.message}`),
    });
    scannerRef.current = scanner;

    const runAutomaticCycle = () => {
      if (busyRef.current || !listPairedPeers().length) {
        return;
      }
      const match = findPairedPeerService(
        servicesRef.current,
        listPairedPeers(),
      );
      if (match === null) {
        return;
      }
      if (
        !shouldInitiateSynchronization({
          appStateIsActive: AppState.currentState === 'active',
          isSynchronizing: false,
          localDeviceIdentifier,
          peerDeviceIdentifier: match.peer.deviceIdentifier,
        })
      ) {
        return;
      }
      runSynchronization(match.service).catch(() => undefined);
    };

    const timer = setInterval(
      runAutomaticCycle,
      REALTIME_SYNCHRONIZATION_INTERVAL_MILLISECONDS,
    );

    return () => {
      clearInterval(timer);
      scanner.stop();
      scannerRef.current = null;
      abortRef.current?.abort();
      servicesRef.current = [];
      discoveredRef.current = [];
    };
  }, [appendEvent, enabled, isActive, runSynchronization]);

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

  return {
    isHosting,
    pairingCode,
    pairingMode,
    hostPort,
    peerCount,
    pairedPeers,
    isSynchronizing,
    lastSyncedAt,
    lastError,
    services,
    events,
    refreshPeers,
    restartHost,
    clearPairings,
    synchronizeNow: runSynchronization,
    connectManually,
  };
}
