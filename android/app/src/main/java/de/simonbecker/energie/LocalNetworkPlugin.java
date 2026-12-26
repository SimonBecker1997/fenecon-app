package de.simonbecker.energie;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.net.Inet4Address;
import java.net.NetworkInterface;
import java.net.SocketException;
import java.util.Collections;

/** Liefert die IPv4-Adresse des Handys im WLAN, damit die App das Netz nach dem FEMS absuchen kann. */
@CapacitorPlugin(name = "LocalNetwork")
public class LocalNetworkPlugin extends Plugin {

    @PluginMethod
    public void getAddresses(PluginCall call) {
        JSArray addresses = new JSArray();
        try {
            for (NetworkInterface net : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                // Nur WLAN und LAN; Mobilfunk (rmnet…) und VPN (tun…) bleiben außen vor.
                String name = net.getName();
                if (!net.isUp() || !(name.startsWith("wlan") || name.startsWith("eth"))) continue;
                for (var address : Collections.list(net.getInetAddresses())) {
                    if (address instanceof Inet4Address && address.isSiteLocalAddress()) addresses.put(address.getHostAddress());
                }
            }
        } catch (SocketException e) {
            call.reject("Netzwerk nicht lesbar", e);
            return;
        }
        JSObject result = new JSObject();
        result.put("addresses", addresses);
        call.resolve(result);
    }
}
