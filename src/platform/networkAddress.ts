import { NativeModules, Platform } from 'react-native';
import {
  selectLanAddresses,
  type LocalNetworkAddress,
} from '../feature/synchronization/manualHost';

interface NetworkAddressNativeModule {
  listLocalIpv4Addresses(): Promise<LocalNetworkAddress[]>;
}

const networkAddress = NativeModules.NetworkAddress as
  | NetworkAddressNativeModule
  | undefined;

/** 本机可用于局域网连接的 IPv4 地址；原生模块缺失或读取失败时返回空数组。 */
export async function listLanAddresses(): Promise<LocalNetworkAddress[]> {
  if (Platform.OS !== 'android' || networkAddress === undefined) {
    return [];
  }
  try {
    return selectLanAddresses(await networkAddress.listLocalIpv4Addresses());
  } catch {
    return [];
  }
}
