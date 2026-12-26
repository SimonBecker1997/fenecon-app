import Foundation
import Capacitor

/// Meldet die installierte Version. Installieren kann eine App sich unter iOS nicht selbst.
@objc(UpdaterPlugin)
class UpdaterPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "UpdaterPlugin"
    let jsName = "Updater"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getVersion", returnType: CAPPluginReturnPromise)
    ]

    @objc func getVersion(_ call: CAPPluginCall) {
        call.resolve(["version": Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0"])
    }
}
