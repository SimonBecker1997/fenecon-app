package de.simonbecker.energie;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.work.Constraints;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import org.json.JSONObject;

/** Holt abends die Wetterprognose und meldet, ob sich das Laden des Autos morgen lohnt. */
public class ChargeTipWorker extends Worker {

    static final String PREFS = "chargetip";
    private static final String WORK = "chargetip";
    private static final String CHANNEL = "chargetip";

    public ChargeTipWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    /** Plant den nächsten Lauf zur eingestellten Uhrzeit; WorkManager übersteht auch einen Neustart des Handys. */
    static void schedule(Context context, ExistingWorkPolicy policy) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (!prefs.getBoolean("enabled", false)) {
            WorkManager.getInstance(context).cancelUniqueWork(WORK);
            return;
        }
        ZonedDateTime now = ZonedDateTime.now();
        ZonedDateTime next = now.with(LocalTime.of(prefs.getInt("hour", 19), 0));
        if (!next.isAfter(now)) next = next.plusDays(1);
        WorkManager.getInstance(context).enqueueUniqueWork(WORK, policy, new OneTimeWorkRequest.Builder(ChargeTipWorker.class)
            .setInitialDelay(Duration.between(now, next))
            .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .build());
    }

    @NonNull
    @Override
    public Result doWork() {
        Context context = getApplicationContext();
        try {
            notifyTip(context);
        } catch (Exception e) {
            if (getRunAttemptCount() < 4) return Result.retry();
        }
        // APPEND_OR_REPLACE, weil dieser Lauf noch als aktiv gilt und sich sonst selbst abbrechen würde.
        schedule(context, ExistingWorkPolicy.APPEND_OR_REPLACE);
        return Result.success();
    }

    /** Rechnet sofort und zeigt die Nachricht; wirft, wenn etwas fehlt. */
    static void notifyTip(Context context) throws Exception {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        JSONObject config = new JSONObject(prefs.getString("config", "{}"));
        JSONObject place = config.getJSONObject("place");
        String url = "https://api.open-meteo.com/v1/forecast?latitude=" + place.getDouble("lat") + "&longitude=" + place.getDouble("lon")
            + "&hourly=direct_radiation,diffuse_radiation&forecast_days=6&timeformat=unixtime";
        ChargeForecast.Tip tip = ChargeForecast.tip(config.getJSONObject("model"), new JSONObject(get(url)),
            config.getDouble("threshold"), Instant.now(), ZoneId.systemDefault());
        if (tip == null) throw new IOException("Keine Wetterdaten für morgen");
        if (Build.VERSION.SDK_INT >= 33
            && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;

        NotificationManager manager = context.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, "Ladetipp fürs Auto", NotificationManager.IMPORTANCE_DEFAULT));
        PendingIntent open = PendingIntent.getActivity(context, 0, new Intent(context, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        manager.notify(1, new NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(tip.title())
            .setContentText(tip.text())
            .setStyle(new NotificationCompat.BigTextStyle().bigText(tip.text()))
            .setContentIntent(open)
            .setAutoCancel(true)
            .build());
    }

    private static String get(String url) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(15000);
        connection.setReadTimeout(20000);
        try {
            if (connection.getResponseCode() != 200) throw new IOException("HTTP " + connection.getResponseCode());
            try (var in = connection.getInputStream()) {
                var out = new java.io.ByteArrayOutputStream();
                byte[] buffer = new byte[16384];
                for (int n; (n = in.read(buffer)) > 0; ) out.write(buffer, 0, n);
                return new String(out.toByteArray(), StandardCharsets.UTF_8);
            }
        } finally {
            connection.disconnect();
        }
    }
}
