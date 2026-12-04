package com.baastiklabs.pickless.notify

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.baastiklabs.pickless.MainActivity
import com.baastiklabs.pickless.R
import com.baastiklabs.pickless.core.detective.WeeklyDigest

object Notifications {
    const val REMINDERS = "reminders"
    const val UPDATES = "updates"
    const val COACH = "coach"

    const val CHECKIN_ID = 10
    const val NUDGE_ID = 11
    const val WEEKLY_ID = 12
    const val CHECKIN_SAVED_ID = 14

    /** Notification buttons handled without opening the app (see [NotificationActionReceiver]). */
    const val ACTION_GOOD_DAY = "com.baastiklabs.pickless.action.GOOD_DAY"
    const val ACTION_DISMISS = "com.baastiklabs.pickless.action.DISMISS"
    const val EXTRA_ID = "notification_id"

    fun createChannels(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = context.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(REMINDERS, "Check-ins and reminders", NotificationManager.IMPORTANCE_DEFAULT).apply { description = "Evening check-in, after-meal nudges, weekly check-in" })
        nm.createNotificationChannel(NotificationChannel(UPDATES, "Updates", NotificationManager.IMPORTANCE_LOW).apply { description = "When a new version of Pickless is ready" })
        nm.createNotificationChannel(NotificationChannel(COACH, "Food tests", NotificationManager.IMPORTANCE_DEFAULT).apply { description = "Reintroduction test days" })
    }

    private fun allowed(context: Context) = Build.VERSION.SDK_INT < 33 ||
        ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    /** Opens [route]; [cancel] is a notification to clear (buttons don't clear their notification by themselves). Each [code] must be unique. */
    fun open(context: Context, route: String, code: Int, cancel: Int? = null): PendingIntent = PendingIntent.getActivity(
        context, code,
        Intent(context, MainActivity::class.java).putExtra(MainActivity.EXTRA_ROUTE, route).apply { if (cancel != null) putExtra(MainActivity.EXTRA_CANCEL, cancel) }
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    private fun broadcast(context: Context, action: String, code: Int, id: Int): PendingIntent = PendingIntent.getBroadcast(
        context, code, Intent(context, NotificationActionReceiver::class.java).setAction(action).putExtra(EXTRA_ID, id),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    private fun button(label: String, intent: PendingIntent) = NotificationCompat.Action.Builder(R.drawable.ic_notification, label, intent).build()

    @android.annotation.SuppressLint("MissingPermission") // allowed() checks POST_NOTIFICATIONS first
    private fun post(
        context: Context, id: Int, channel: String, title: String, text: String, intent: PendingIntent,
        buttons: List<NotificationCompat.Action> = emptyList(), quiet: Boolean = false, timeoutMs: Long = 0,
    ) {
        if (!allowed(context)) return
        val n = NotificationCompat.Builder(context, channel)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title).setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setContentIntent(intent).setAutoCancel(true)
            .setSilent(quiet)
            .apply { buttons.forEach { addAction(it) }; if (timeoutMs > 0) setTimeoutAfter(timeoutMs) }
            .build()
        runCatching { NotificationManagerCompat.from(context).notify(id, n) }
    }

    fun checkIn(context: Context) = post(
        context, CHECKIN_ID, REMINDERS, "Evening check-in", "20 seconds: how was your gut today? Sleep, stress, nicotine and any BMs.", open(context, "checkin", CHECKIN_ID),
        listOf(button("All good", broadcast(context, ACTION_GOOD_DAY, 1002, CHECKIN_ID)), button("Log BM", open(context, "bm", 1001, cancel = CHECKIN_ID))),
    )

    /**
     * After "All good": saved as a good day with the usual nicotine, or, with [already], today's
     * check-in was done earlier and is kept as it was. Tapping opens it.
     */
    fun checkInSaved(context: Context, already: Boolean = false) = post(
        context, CHECKIN_SAVED_ID, REMINDERS,
        if (already) "Already checked in today" else "Check-in saved",
        if (already) "Your check-in from earlier is kept as it was. Tap to see or change it." else "A good day, usual nicotine. Tap to change it or add sleep and stress.",
        open(context, "checkin", CHECKIN_SAVED_ID), quiet = true, timeoutMs = 2 * 60_000L,
    )

    fun nudge(context: Context, meal: String) = post(
        context, NUDGE_ID, REMINDERS, "How's your gut?", "A few hours since $meal. Any bloating, pain or a BM? One tap to log it.", open(context, "symptom", NUDGE_ID),
        listOf(
            button("Log BM", open(context, "bm", 1101, cancel = NUDGE_ID)),
            button("Symptom", open(context, "symptom", 1102, cancel = NUDGE_ID)),
            button("All good", broadcast(context, ACTION_DISMISS, 1103, NUDGE_ID)),
        ),
    )

    /** Sunday evening: how the week went (from [digest]) plus the weekly check-in; just the check-in when there's nothing to sum up. */
    fun weekly(context: Context, digest: WeeklyDigest? = null) {
        if (digest == null || digest.bmsThisWeek + digest.daysLogged == 0) {
            post(context, WEEKLY_ID, REMINDERS, "Weekly check-in", "Five quick questions to see whether the diet is helping overall.", open(context, "weekly", WEEKLY_ID))
            return
        }
        post(
            context, WEEKLY_ID, REMINDERS, digest.headline, (digest.lines + "Tap for the details, or do the weekly check-in.").joinToString("\n"), open(context, "insights", WEEKLY_ID),
            listOf(button("Weekly check-in", open(context, "weekly", 1201, cancel = WEEKLY_ID))),
        )
    }

    fun coach(context: Context, text: String) = post(context, 13, COACH, "Food test", text, open(context, "coach", 13))
    fun updateAvailable(context: Context, version: String) = post(context, 20, UPDATES, "Pickless $version is available", "Open Settings to install it.", open(context, "settings", 20))
    fun allowUpdates(context: Context) {
        val i = PendingIntent.getActivity(context, 21, com.baastiklabs.pickless.update.Updater(context).permissionIntent(), PendingIntent.FLAG_IMMUTABLE)
        post(context, 21, UPDATES, "Let Pickless update itself", "Tap, then turn on \"Allow from this source\" so updates can install.", i)
    }
    fun confirmInstall(context: Context, version: String, confirm: Intent) {
        val i = PendingIntent.getActivity(context, 22, confirm, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        post(context, 22, UPDATES, "Update ready: Pickless $version", "Tap to install.", i)
    }
}
