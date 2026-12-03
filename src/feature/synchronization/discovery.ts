import Zeroconf, {
  type Service,
  type ZeroconfError,
} from 'react-native-zeroconf';
import {
  SYNCHRONIZATION_PROTOCOL_VERSION,
  SYNCHRONIZATION_SERVICE_TYPE,
  type PairingMode,
  type ServiceAnnouncement,
} from './protocol';

const SERVICE_SCAN_TYPE = 'errorworkbench';
const SERVICE_SCAN_PROTOCOL = 'tcp';
const DEFAULT_DISCOVERY_DURATION_MILLISECONDS = 6_000;

export interface DiscoveredSynchronizationService {
  name: string;
  host: string;
  port: number;
  addresses: string[];
  announcement: ServiceAnnouncement;
  baseUrl: string;
}

export interface PublishedSynchronizationService {
  serviceName: string;
  stop(): Promise<void>;
}

function parseAnnouncement(
  txt: Record<string, string> | undefined,
): ServiceAnnouncement | null {
  if (txt === undefined) {
    return null;
  }
  const pairingSalt = txt.pairingSalt ?? txt.salt;
  const deviceIdentifier = txt.deviceIdentifier ?? txt.device;
  if (
    pairingSalt === undefined ||
    pairingSalt.length < 16 ||
    deviceIdentifier === undefined
  ) {
    return null;
  }
  return {
    protocolVersion:
      txt.protocolVersion ?? String(SYNCHRONIZATION_PROTOCOL_VERSION),
    schemaVersion: txt.schemaVersion ?? '1',
    pairingSalt,
    pairingMode: txt.pairingMode === 'persistent' ? 'persistent' : 'code',
    deviceIdentifier,
    displayName: txt.displayName ?? deviceIdentifier,
  };
}

function formatHostAddress(address: string): string {
  return address.includes(':') && !address.startsWith('[')
    ? `[${address}]`
    : address;
}

export function buildServiceBaseUrl(service: {
  addresses: readonly string[];
  host: string;
  port: number;
}): string {
  const ipv4 = service.addresses.find(address => !address.includes(':'));
  const address = ipv4 ?? service.addresses[0] ?? service.host;
  return `http://${formatHostAddress(address.replace(/\.$/, ''))}:${service.port}`;
}

function toDiscoveredService(
  service: Service,
): DiscoveredSynchronizationService | null {
  if (
    service.name === undefined ||
    service.port <= 0 ||
    !service.name.startsWith('error-workbench-')
  ) {
    return null;
  }
  const announcement = parseAnnouncement(service.txt);
  if (announcement === null) {
    return null;
  }
  return {
    name: service.name,
    host: service.host,
    port: service.port,
    addresses: service.addresses,
    announcement,
    baseUrl: buildServiceBaseUrl(service),
  };
}

export async function publishSynchronizationService(options: {
  port: number;
  deviceIdentifier: string;
  displayName: string;
  pairingSalt: string;
  pairingMode: PairingMode;
  schemaVersion: number;
}): Promise<PublishedSynchronizationService> {
  const zeroconf = new Zeroconf();
  const serviceName = `error-workbench-${options.deviceIdentifier.slice(0, 12)}`;
  const published = await zeroconf.publishService({
    type: SERVICE_SCAN_TYPE,
    protocol: SERVICE_SCAN_PROTOCOL,
    name: serviceName,
    port: options.port,
    txt: {
      protocolVersion: String(SYNCHRONIZATION_PROTOCOL_VERSION),
      schemaVersion: String(options.schemaVersion),
      pairingSalt: options.pairingSalt,
      pairingMode: options.pairingMode,
      deviceIdentifier: options.deviceIdentifier,
      displayName: options.displayName,
    },
  });

  let stopped = false;
  return {
    serviceName: published.name,
    async stop() {
      if (stopped) {
        return;
      }
      stopped = true;
      try {
        await zeroconf.unpublishService(published.name);
      } finally {
        zeroconf.stop();
        zeroconf.removeDeviceListeners();
        zeroconf.removeAllListeners();
      }
    },
  };
}

export interface SynchronizationDiscoveryHandle {
  readonly services: readonly DiscoveredSynchronizationService[];
  stop(): void;
  finished: Promise<void>;
}

export interface SynchronizationScannerOptions {
  durationMilliseconds?: number;
  onServicesChanged?: (
    services: readonly DiscoveredSynchronizationService[],
  ) => void;
  onError?: (error: ZeroconfError) => void;
}

/**
 * 扫描 _errorworkbench._tcp。返回可随时停止的句柄，服务一经 resolve 就通过
 * onServicesChanged 推送；finished 在扫描窗口结束时兑现。
 */
export function createSynchronizationScanner(
  options: SynchronizationScannerOptions = {},
): SynchronizationDiscoveryHandle {
  const duration =
    options.durationMilliseconds ?? DEFAULT_DISCOVERY_DURATION_MILLISECONDS;
  const zeroconf = new Zeroconf();
  const servicesByName = new Map<string, DiscoveredSynchronizationService>();
  let stopped = false;
  let finish: () => void = () => undefined;

  const finished = new Promise<void>(resolve => {
    finish = resolve;
  });

  const publishCurrent = () => {
    options.onServicesChanged?.(Array.from(servicesByName.values()));
  };

  zeroconf.on('resolved', (service: Service) => {
    const discovered = toDiscoveredService(service);
    if (discovered !== null) {
      servicesByName.set(discovered.name, discovered);
      publishCurrent();
    }
  });
  zeroconf.on('remove', (name: string) => {
    servicesByName.delete(name);
    publishCurrent();
  });
  zeroconf.on('error', (error: ZeroconfError) => {
    options.onError?.(error);
  });

  const stop = () => {
    if (stopped) {
      return;
    }
    stopped = true;
    clearTimeout(timer);
    zeroconf.stop();
    zeroconf.removeDeviceListeners();
    zeroconf.removeAllListeners();
    finish();
  };

  const timer = setTimeout(stop, duration);

  zeroconf.scan({
    type: SERVICE_SCAN_TYPE,
    protocol: SERVICE_SCAN_PROTOCOL,
  });

  return {
    get services() {
      return Array.from(servicesByName.values());
    },
    stop,
    finished,
  };
}

export { SYNCHRONIZATION_SERVICE_TYPE };
