package cn.example.errorworkbench

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.net.Inet4Address
import java.net.NetworkInterface

/**
 * 列出本机已启用网卡上的 IPv4 地址，供同步页显示「手动连接」所需的 IP。
 * 只读 NetworkInterface，不需要额外权限；回环地址与未启用的网卡会被跳过。
 */
class NetworkAddressModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = MODULE_NAME

    @ReactMethod
    fun listLocalIpv4Addresses(promise: Promise) {
        try {
            val result = Arguments.createArray()
            val interfaces = NetworkInterface.getNetworkInterfaces()
            if (interfaces != null) {
                for (networkInterface in interfaces.toList()) {
                    if (!networkInterface.isUp || networkInterface.isLoopback) {
                        continue
                    }
                    for (address in networkInterface.inetAddresses.toList()) {
                        if (address is Inet4Address && !address.isLoopbackAddress) {
                            val hostAddress = address.hostAddress ?: continue
                            result.pushMap(
                                Arguments.createMap().apply {
                                    putString("interfaceName", networkInterface.name)
                                    putString("address", hostAddress)
                                },
                            )
                        }
                    }
                }
            }
            promise.resolve(result)
        } catch (error: Exception) {
            promise.reject("NETWORK_ADDRESS_FAILED", error.message, error)
        }
    }

    companion object {
        const val MODULE_NAME = "NetworkAddress"
    }
}
