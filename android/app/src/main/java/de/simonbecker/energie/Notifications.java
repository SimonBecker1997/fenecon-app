package de.simonbecker.energie;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.app.NotificationCompat;

/** Zeigt Benachrichtigungen. Jede Art hat einen eigenen Kanal und lässt sich in Android einzeln abschalten. */
enum Notifications {
    CHARGE_TIP("chargetip", "Ladetipp fürs Auto", 1),
    FAULT("faults", "Störungen der Anlage", 2),
    WEEK("reports", "Wochen- und Monatsbericht", 3),
    MONTH("reports", "Wochen- und Monatsbericht", 4),
    USAGE("usage", "Ungewöhnlicher Verbrauch", 5);

    private final String channel;
    private final String label;
    private final int id;

    Notifications(String channel, String label, int id) {
        this.channel = channel;
        this.label = label;
        this.id = id;
    }

    void show(Context context, Message message) {
        if (Build.VERSION.SDK_INT >= 33
            && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(channel, label, NotificationManager.IMPORTANCE_DEFAULT));
        PendingIntent open = PendingIntent.getActivity(context, 0, new Intent(context, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        manager.notify(id, new NotificationCompat.Builder(context, channel)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(message.title())
            .setContentText(message.text())
            .setStyle(new NotificationCompat.BigTextStyle().bigText(message.text()))
            .setContentIntent(open)
            .setAutoCancel(true)
            .build());
    }

    void cancel(Context context) {
        context.getSystemService(NotificationManager.class).cancel(id);
    }
}
