package com.baastiklabs.pickless.notify

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationManagerCompat
import com.baastiklabs.pickless.PicklessApp
import com.baastiklabs.pickless.data.CheckInEntity
import com.baastiklabs.pickless.log.AppLog
import kotlinx.coroutines.launch

/**
 * Notification buttons that don't need the app on screen: "All good" on the evening check-in saves
 * a good day (only if there's no check-in yet: it never overwrites one), and "All good" on the
 * after-meal nudge just clears it.
 */
class NotificationActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val id = intent.getIntExtra(Notifications.EXTRA_ID, 0)
        if (id != 0) NotificationManagerCompat.from(context).cancel(id)
        if (intent.action != Notifications.ACTION_GOOD_DAY) return
        val app = context.applicationContext as? PicklessApp ?: return
        val c = app.container
        val pending = goAsync()
        c.scope.launch {
            try {
                val day = c.repo.today()
                val already = c.db.checkins().get(day) != null
                if (!already) {
                    c.db.checkins().upsert(CheckInEntity(day, overall = 4, nicotine = "usual"))
                    AppLog.i("notify", "check-in saved from the notification")
                }
                Notifications.checkInSaved(context, already)
            } catch (e: Exception) {
                AppLog.e("notify", "quick check-in failed", e)
            } finally {
                pending.finish()
            }
        }
    }
}
