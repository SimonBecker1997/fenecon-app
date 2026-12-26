package de.simonbecker.energie;

import android.Manifest;
import android.content.SharedPreferences;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.time.LocalDate;

/** Übergibt Zugang und Auswahl der Meldungen an den Hintergrunddienst. */
@CapacitorPlugin(name = "Monitor", permissions = @Permission(alias = "notify", strings = Manifest.permission.POST_NOTIFICATIONS))
public class MonitorPlugin extends Plugin {

    /** Erwartet faults, reports, usage (boolean) und config {host, password, prices}. */
    @PluginMethod
    public void save(PluginCall call) {
        if ((on(call, "faults") || on(call, "reports") || on(call, "usage")) && missingPermission()) requestPermissionForAlias("notify", call, "afterPermission");
        else store(call);
    }

    @PermissionCallback
    private void afterPermission(PluginCall call) {
        if (missingPermission()) call.reject("Benachrichtigungen sind nicht erlaubt", "PERMISSION");
        else store(call);
    }

    /** Verbindet sich wie der Hintergrunddienst und zeigt den letzten Wochenbericht. */
    @PluginMethod
    public void test(PluginCall call) {
        getBridge().execute(() -> {
            try (FemsSession fems = MonitorWorker.connect(getContext())) {
                Message message = MonitorWorker.createReport(getContext(), fems, PlantMonitor.lastWeek(LocalDate.now()));
                Notifications.WEEK.show(getContext(), message != null ? message
                    : new Message("Die Meldungen funktionieren", "Für einen Wochenbericht hat das FEMS noch keine Werte."));
                call.resolve();
            } catch (Exception e) {
                call.reject("Test fehlgeschlagen", "FAILED", e);
            }
        });
    }

    private static boolean on(PluginCall call, String key) {
        return Boolean.TRUE.equals(call.getBoolean(key, false));
    }

    private boolean missingPermission() {
        return Build.VERSION.SDK_INT >= 33 && getPermissionState("notify") != PermissionState.GRANTED;
    }

    private void store(PluginCall call) {
        SharedPreferences prefs = MonitorWorker.prefs(getContext());
        SharedPreferences.Editor edit = prefs.edit().putString("config", call.getObject("config", new JSObject()).toString());
        // Beim Einschalten nicht sofort über den vergangenen Zeitraum berichten, sondern ab dem nächsten.
        if (on(call, "reports") && !prefs.getBoolean("reports", false)) {
            edit.putString("reportWEEK", PlantMonitor.lastWeek(LocalDate.now()).key()).putString("reportMONTH", PlantMonitor.lastMonth(LocalDate.now()).key());
        }
        for (String key : new String[] { "faults", "reports", "usage" }) edit.putBoolean(key, on(call, key));
        edit.apply();
        MonitorWorker.schedule(getContext());
        call.resolve();
    }
}
