package com.baastiklabs.pickless

import android.app.Notification
import android.app.NotificationManager
import android.content.Intent
import android.content.IntentFilter
import android.os.Looper
import androidx.core.content.ContextCompat
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.baastiklabs.pickless.core.analysis.Verdict
import com.baastiklabs.pickless.data.BmEntity
import com.baastiklabs.pickless.data.CheckInEntity
import com.baastiklabs.pickless.data.QuickEventEntity
import com.baastiklabs.pickless.core.detective.Nicotine
import com.baastiklabs.pickless.core.menu.MenuReader
import com.baastiklabs.pickless.notify.NotificationActionReceiver
import com.baastiklabs.pickless.notify.Notifications
import com.baastiklabs.pickless.suggest.SuggestionBox
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** The app's data plumbing: logging through Room into the detective. */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [32])
class RepositoryTest {
    private val c get() = ApplicationProvider.getApplicationContext<PicklessApp>().container

    @Test fun logsFlowIntoTheDetective() = runBlocking {
        val repo = c.repo
        val day = 86_400_000L
        val start = repo.startOf(repo.today() - 20)
        for (d in 0 until 18) {
            val t = start + d * day
            val ref = if (d % 3 == 0) "food:pizza" else "food:chicken-rice"
            val a = repo.analyze(ref)!!
            repo.logFood(ref, a, a.portion.grams, "1 serving", t + 12 * 3_600_000L, "lunch")
            c.db.bm().insert(BmEntity(time = t + 9 * 3_600_000L, bristol = 4))
            if (d % 3 == 0) c.db.bm().insert(BmEntity(time = t + 31 * 3_600_000L, bristol = 7, urgency = 3))
            c.db.checkins().upsert(CheckInEntity(repo.epochDay(t), overall = 3, nicotine = "usual"))
        }
        val diary = repo.diary()
        assertEquals(18, diary.meals.size)
        assertTrue(diary.meals.first().keys.any { it.startsWith("food:") })
        val report = c.insights.refresh()
        assertTrue(report.analyzedDays >= 15)
        assertTrue(report.suspects.isNotEmpty())
        assertTrue(report.suspects.first().label.isNotBlank())
        val bad = c.db.bm().allOnce().last { it.bristol == 7 }
        val why = c.insights.explain(bad.id)
        assertNotNull(why)
        assertTrue(why!!.bad)
    }

    @Test fun extraPouchesMakeANicotineDay() = runBlocking {
        val repo = c.repo
        val t = repo.startOf(repo.today() - 2) + 10 * 3_600_000L
        c.db.events().insert(QuickEventEntity(time = t, type = "nicotine"))
        val d = repo.diary().days.first { it.epochDay == repo.epochDay(t) }
        assertEquals(Nicotine.MORE, d.nicotine)
    }

    @Test fun usdaFoodsCanBeCheckedLoggedAndNamed() = runBlocking {
        val repo = c.repo
        val hits = repo.searchGeneric("cheese pizza", emptySet())
        assertTrue(hits.isNotEmpty())
        val ref = hits.first { it.name.startsWith("Pizza, cheese") }.ref
        val a = repo.analyze(ref)!!
        assertEquals(Verdict.AVOID, a.verdict)
        assertTrue(a.subtitle!!.startsWith("US recipe"))
        val id = repo.logFood(ref, a, a.portion.grams, a.portion.name, System.currentTimeMillis(), "dinner")
        val logged = c.db.food().byId(id)!!
        assertTrue(ref in repo.features(logged).foods)
        assertTrue("ing:wheat-flour" in repo.features(logged).keys())
        assertEquals(a.title, repo.labeler()("food:$ref"))
        // A single food Pickless lists itself isn't repeated, but counts as that food when logged.
        assertTrue(repo.searchGeneric("banana", setOf("banana")).none { it.name == "Bananas, raw" })
        val banana = repo.analyze("usda:s9040")!!
        assertTrue("banana" in banana.features.foods)
    }

    @Test fun avoidListIsAppliedToAnalysis() = runBlocking {
        assertEquals(Verdict.AVOID, c.repo.analyze("food:latte")!!.verdict)
        assertEquals(Verdict.AVOID, c.repo.analyze("food:brussels-sprouts")!!.verdict)
        assertEquals(Verdict.GOOD, c.repo.analyze("food:almond-milk")!!.verdict)
        assertTrue(c.repo.analyze("guess:kohlrabi slaw") != null)
    }

    @Test fun usualBreakfastCanBeLoggedInOneTap() = runBlocking {
        val repo = c.repo
        val hour = 3_600_000L
        val now = repo.startOf(repo.today()) + 8 * hour + 30 * 60_000L
        for (d in 1..5) for ((ref, grams, label) in listOf(Triple("food:eggs", 100.0, "2 eggs"), Triple("food:sourdough", 64.0, "2 slices"))) {
            repo.logFood(ref, repo.analyze(ref)!!, grams, label, repo.startOf(repo.today() - d) + 8 * hour, "breakfast")
        }
        val u = repo.usuals(now)
        assertEquals("breakfast", u.meal)
        val usual = u.usualMeal!!
        assertEquals(setOf("food:eggs", "food:sourdough"), usual.foods.map { it.ref }.toSet())
        assertEquals(5, usual.times)
        assertEquals(5, usual.outOf)
        val eggs = usual.foods.first { it.ref == "food:eggs" }
        assertEquals(100.0, eggs.grams, 0.01)
        assertEquals("2 eggs", eggs.portionLabel)
        assertEquals(u, repo.usualsCached(now))

        usual.foods.forEach { assertNotNull(repo.logAgain(it, now, "breakfast")) }
        val today = c.db.food().betweenOnce(repo.startOf(repo.today()), repo.startOf(repo.today() + 1))
        assertEquals(setOf("food:eggs", "food:sourdough"), today.map { it.ref }.toSet())
        assertTrue(today.all { it.meal == "breakfast" && it.time == now })
        assertEquals(64.0, today.first { it.ref == "food:sourdough" }.grams, 0.01)
        // Once it's logged, it isn't offered again today.
        assertEquals(null, repo.usuals(now).usualMeal)
    }

    @Test fun ratesAMenu() = runBlocking {
        val menu = """
            MAINS
            Shrimp Scampi 22
            linguine, garlic butter
            Chicken Marsala 22
            mushrooms, marsala wine sauce
            Grilled Salmon 24
            rice, green beans
            Zorblax Special 18
        """.trimIndent()
        val r = c.repo.rateMenu(MenuReader.dishes(menu)).associateBy { it.dish.name }
        assertEquals(listOf("Shrimp Scampi", "Chicken Marsala", "Grilled Salmon", "Zorblax Special"), r.keys.toList())
        val scampi = r.getValue("Shrimp Scampi")
        assertEquals(Verdict.AVOID, scampi.verdict)
        assertEquals("USDA's recipe for shrimp scampi", scampi.basis)
        assertTrue(scampi.reasons.toString(), "Contains dairy" in scampi.reasons)
        assertEquals(Verdict.GOOD, r.getValue("Grilled Salmon").verdict)
        assertEquals(Verdict.UNKNOWN, r.getValue("Zorblax Special").verdict)
        assertEquals(null, r.getValue("Zorblax Special").ref)
        // Every rated dish opens to its details.
        for (rating in r.values) rating.ref?.let { ref -> assertNotNull(ref, c.repo.analyze(ref)) }
    }

    @Test fun allGoodOnTheCheckInSavesAGoodDayButNeverOverwritesOne() {
        val app = ApplicationProvider.getApplicationContext<PicklessApp>()
        val manager = app.getSystemService(NotificationManager::class.java)
        val notifications = shadowOf(manager)
        val day = c.repo.today()
        // The button sends an explicit broadcast to the receiver; Robolectric only delivers to registered filters.
        ContextCompat.registerReceiver(app, NotificationActionReceiver(), IntentFilter(Notifications.ACTION_GOOD_DAY), ContextCompat.RECEIVER_EXPORTED)
        fun tap() {
            app.sendBroadcast(Intent(Notifications.ACTION_GOOD_DAY).setPackage(app.packageName).putExtra(Notifications.EXTRA_ID, Notifications.CHECKIN_ID))
            shadowOf(Looper.getMainLooper()).idle()
        }
        fun title() = notifications.getNotification(Notifications.CHECKIN_SAVED_ID)?.extras?.getCharSequence(Notification.EXTRA_TITLE)?.toString()
        fun waitFor(title: String) {
            val end = System.currentTimeMillis() + 10_000
            while (title() != title && System.currentTimeMillis() < end) Thread.sleep(25)
            assertEquals(title, title())
        }

        tap()
        waitFor("Check-in saved")
        val saved = runBlocking { c.db.checkins().get(day) }!!
        assertEquals(4, saved.overall)
        assertEquals("usual", saved.nicotine)

        // A bad day logged in the app since, then "All good" on a notification left over from earlier: kept as it was.
        runBlocking { c.db.checkins().upsert(saved.copy(overall = 1)) }
        manager.cancelAll()
        tap()
        waitFor("Already checked in today")
        assertEquals(1, runBlocking { c.db.checkins().get(day) }!!.overall)
    }

    @Test fun suggestionEndpointRules() {
        assertTrue(SuggestionBox.validEndpoint("https://script.google.com/macros/s/AKfy123/exec"))
        assertTrue(!SuggestionBox.validEndpoint("https://evil.example/exec"))
        assertTrue(!SuggestionBox.validEndpoint("http://script.google.com/macros/s/x/exec"))
    }
}
