package de.simonbecker.energie;

import android.Manifest;
import android.content.Context;
import android.os.Build;
import androidx.work.ExistingWorkPolicy;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/** Übergibt Modell und Einstellungen an den Hintergrunddienst für den Ladetipp. */
@CapacitorPlugin(name = "ChargeTip", permissions = @Permission(alias = "notify", strings = Manifest.permission.POST_NOTIFICATIONS))
public class ChargeTipPlugin extends Plugin {

    /** Erwartet config {place, model, threshold}, enabled und hour. Fragt bei Bedarf nach der Erlaubnis. */
    @PluginMethod
    public void save(PluginCall call) {
        if (Boolean.TRUE.equals(call.getBoolean("enabled", false)) && missingPermission()) {
            requestPermissionForAlias("notify", call, "afterPermission");
            return;
        }
        store(call);
    }

    @PermissionCallback
    private void afterPermission(PluginCall call) {
        if (missingPermission()) call.reject("Benachrichtigungen sind nicht erlaubt", "PERMISSION");
        else store(call);
    }

    /** Schickt die Nachricht sofort, zum Ausprobieren. */
    @PluginMethod
    public void test(PluginCall call) {
        getBridge().execute(() -> {
            try {
                ChargeTipWorker.notifyTip(getContext());
                call.resolve();
            } catch (Exception e) {
                call.reject("Test fehlgeschlagen", "FAILED", e);
            }
        });
    }

    private boolean missingPermission() {
        return Build.VERSION.SDK_INT >= 33 && getPermissionState("notify") != PermissionState.GRANTED;
    }

    private void store(PluginCall call) {
        getContext().getSharedPreferences(ChargeTipWorker.PREFS, Context.MODE_PRIVATE).edit()
            .putString("config", call.getObject("config", new JSObject()).toString())
            .putBoolean("enabled", Boolean.TRUE.equals(call.getBoolean("enabled", false)))
            .putInt("hour", call.getInt("hour", 19))
            .apply();
        ChargeTipWorker.schedule(getContext(), ExistingWorkPolicy.REPLACE);
        call.resolve();
    }
}
