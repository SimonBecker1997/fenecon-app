import Foundation
import Capacitor

/// Liefert die IPv4-Adresse des iPhones im WLAN, damit die App das Netz nach dem FEMS absuchen kann.
@objc(LocalNetworkPlugin)
class LocalNetworkPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "LocalNetworkPlugin"
    let jsName = "LocalNetwork"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getAddresses", returnType: CAPPluginReturnPromise)
    ]

    @objc func getAddresses(_ call: CAPPluginCall) {
        var addresses: [String] = []
        var list: UnsafeMutablePointer<ifaddrs>?
        if getifaddrs(&list) == 0 {
            var entry = list
            while let item = entry {
                let name = String(cString: item.pointee.ifa_name)
                // en0 ist das WLAN; Mobilfunk (pdp_ip…) und VPN (utun…) bleiben außen vor.
                if name.hasPrefix("en"), let addr = item.pointee.ifa_addr, addr.pointee.sa_family == UInt8(AF_INET) {
                    var host = [CChar](repeating: 0, count: Int(NI_MAXHOST))
                    if getnameinfo(addr, socklen_t(addr.pointee.sa_len), &host, socklen_t(host.count), nil, 0, NI_NUMERICHOST) == 0 {
                        let ip = String(cString: host)
                        if !ip.hasPrefix("169.254.") { addresses.append(ip) }
                    }
                }
                entry = item.pointee.ifa_next
            }
            freeifaddrs(list)
        }
        call.resolve(["addresses": addresses])
    }
}
