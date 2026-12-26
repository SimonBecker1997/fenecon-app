package de.simonbecker.energie;

import android.content.Context;
import android.content.SharedPreferences;
import androidx.annotation.NonNull;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

/** Fragt im WLAN etwa alle 30 Minuten das FEMS ab und meldet Störungen, Berichte und hohen Nachtverbrauch. */
public class MonitorWorker extends Worker {

    static final String PREFS = "monitor";
    private static final String WORK = "monitor";
    private static final long REPEAT_FAULT = TimeUnit.HOURS.toMillis(12);

    public MonitorWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static void schedule(Context context) {
        SharedPreferences prefs = prefs(context);
        WorkManager manager = WorkManager.getInstance(context);
        if (!prefs.getBoolean("faults", false) && !prefs.getBoolean("reports", false) && !prefs.getBoolean("usage", false)) {
            manager.cancelUniqueWork(WORK);
            return;
        }
        manager.enqueueUniquePeriodicWork(WORK, ExistingPeriodicWorkPolicy.KEEP, new PeriodicWorkRequest.Builder(MonitorWorker.class, 30, TimeUnit.MINUTES)
            .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.UNMETERED).build())
            .build());
    }

    static FemsSession connect(Context context) throws Exception {
        JSONObject config = new JSONObject(prefs(context).getString("config", "{}"));
        return FemsSession.open(config.getString("host"), config.getString("password"));
    }

    @NonNull
    @Override
    public Result doWork() {
        Context context = getApplicationContext();
        SharedPreferences prefs = prefs(context);
        ZonedDateTime now = ZonedDateTime.now();
        LocalDate today = now.toLocalDate();
        try (FemsSession fems = connect(context)) {
            if (prefs.getBoolean("faults", false)) checkFault(context, prefs, fems);
            boolean awake = now.getHour() >= 8 && now.getHour() < 22;
            if (awake && prefs.getBoolean("reports", false)) {
                report(context, prefs, fems, PlantMonitor.lastWeek(today), Notifications.WEEK);
                report(context, prefs, fems, PlantMonitor.lastMonth(today), Notifications.MONTH);
            }
            if (awake && prefs.getBoolean("usage", false)) checkUsage(context, prefs, fems, today);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } catch (Exception e) {
            // Unterwegs ist das FEMS nicht erreichbar; der nächste Lauf versucht es wieder.
        }
        return Result.success();
    }

    private static void checkFault(Context context, SharedPreferences prefs, FemsSession fems) throws Exception {
        int state = PlantMonitor.state(fems), known = prefs.getInt("faultLevel", 0);
        if (state < PlantMonitor.WARNING) {
            if (known > 0) {
                Notifications.FAULT.cancel(context);
                prefs.edit().putInt("faultLevel", 0).apply();
            }
            return;
        }
        // Kurz wiederkehrende Meldungen gleicher Stufe höchstens alle 12 Stunden zeigen.
        long since = System.currentTimeMillis() - prefs.getLong("faultAt", 0);
        boolean show = state > known && (state > prefs.getInt("faultShown", 0) || since > REPEAT_FAULT);
        if (show) {
            Notifications.FAULT.show(context, PlantMonitor.fault(fems, state));
            prefs.edit().putInt("faultShown", state).putLong("faultAt", System.currentTimeMillis()).apply();
        }
        prefs.edit().putInt("faultLevel", state).apply();
    }

    private static void report(Context context, SharedPreferences prefs, FemsSession fems, PlantMonitor.Period period, Notifications kind) throws Exception {
        String done = "report" + kind.name();
        if (period.key().equals(prefs.getString(done, null))) return;
        Message message = createReport(context, fems, period);
        if (message == null) return;
        kind.show(context, message);
        prefs.edit().putString(done, period.key()).apply();
    }

    static Message createReport(Context context, FemsSession fems, PlantMonitor.Period period) throws Exception {
        ZoneId zone = ZoneId.systemDefault();
        PlantMonitor.Energy now = PlantMonitor.energy(fems, period.from(), period.to(), zone);
        if (now == null) return null;
        PlantMonitor.Energy before = PlantMonitor.energy(fems, period.beforeFrom(), period.beforeTo(), zone);
        return PlantMonitor.report(period, now, before, new JSONObject(prefs(context).getString("config", "{}")).optJSONObject("prices"));
    }

    private static void checkUsage(Context context, SharedPreferences prefs, FemsSession fems, LocalDate today) throws Exception {
        if (today.toString().equals(prefs.getString("usageDay", null))) return;
        Message message = PlantMonitor.unusual(PlantMonitor.nights(fems, today, ZoneId.systemDefault()), today);
        // Bleibt der Verbrauch hoch, nicht jeden Morgen dasselbe melden, sondern erst nach einer Woche wieder.
        String shown = prefs.getString("usageShown", null);
        SharedPreferences.Editor edit = prefs.edit().putString("usageDay", today.toString());
        if (message == null) edit.remove("usageShown");
        else if (shown == null || LocalDate.parse(shown).plusDays(7).compareTo(today) <= 0) {
            Notifications.USAGE.show(context, message);
            edit.putString("usageShown", today.toString());
        }
        edit.apply();
    }
}
