package com.signals.dashboard;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;

import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;

import java.util.concurrent.TimeUnit;

/** Scheduling of the hourly background check and the phone notifications it sends. */
final class Signals {
    static final String CHANNEL = "signals";
    private static final String WORK = "addis4h-signals";
    private static final String WORK_NOW = "addis4h-signals-now";

    private Signals() {}

    private static Constraints online() {
        return new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build();
    }

    /** Check every hour (Android may shift it a little to save battery). Survives reboots. */
    static void enable(Context c) {
        PeriodicWorkRequest r = new PeriodicWorkRequest.Builder(SignalWorker.class, 1, TimeUnit.HOURS)
                .setConstraints(online()).build();
        WorkManager.getInstance(c).enqueueUniquePeriodicWork(WORK, ExistingPeriodicWorkPolicy.UPDATE, r);
    }

    static void disable(Context c) {
        WorkManager.getInstance(c).cancelUniqueWork(WORK);
    }

    /** One check right now ("Check now" button). */
    static void runOnce(Context c) {
        OneTimeWorkRequest r = new OneTimeWorkRequest.Builder(SignalWorker.class).setConstraints(online()).build();
        WorkManager.getInstance(c).enqueueUniqueWork(WORK_NOW, ExistingWorkPolicy.REPLACE, r);
    }

    static void ensureChannel(Context c) {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Trading signals", NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription("addis-4H Signals: breakout + trend lines + volume + oscillators agree");
            c.getSystemService(NotificationManager.class).createNotificationChannel(ch);
        }
    }

    static boolean allowed(Context c) {
        return Build.VERSION.SDK_INT < 33
                || c.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
    }

    @SuppressWarnings("deprecation")
    static void show(Context c, String id, String title, String body) {
        if (!allowed(c)) return;
        ensureChannel(c);
        Intent open = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(c, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(c, CHANNEL) : new Notification.Builder(c);
        b.setSmallIcon(R.drawable.ic_stat_signal)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setAutoCancel(true)
                .setContentIntent(pi);
        if (Build.VERSION.SDK_INT < 26) b.setPriority(Notification.PRIORITY_HIGH);
        c.getSystemService(NotificationManager.class).notify(id.hashCode(), b.build());
    }
}
