package com.baastiklabs.pickless

import android.graphics.Bitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.hasScrollAction
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.baastiklabs.pickless.core.habits.Usual
import com.baastiklabs.pickless.data.BmEntity
import com.baastiklabs.pickless.data.CheckInEntity
import kotlinx.coroutines.runBlocking
import com.baastiklabs.pickless.ui.screens.WhatsNew
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** Launches the real app under Robolectric, walks the main flows and saves screenshots. */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
@Config(sdk = [32], qualifiers = "w411dp-h891dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AppSmokeTest {
    @get:Rule val compose = createEmptyComposeRule()

    private val app get() = ApplicationProvider.getApplicationContext<PicklessApp>()

    private var scenario: ActivityScenario<MainActivity>? = null

    /** Draw the activity's window into a PNG (Robolectric native graphics). */
    private fun shot(name: String) {
        val dir = System.getProperty("pickless.screenshots") ?: return
        compose.waitForIdle()
        scenario?.onActivity { activity ->
            runCatching {
                val v = activity.window.decorView
                val bmp = Bitmap.createBitmap(v.width.coerceAtLeast(1), v.height.coerceAtLeast(1), Bitmap.Config.ARGB_8888)
                v.draw(android.graphics.Canvas(bmp))
                File(dir).mkdirs()
                File(dir, "$name.png").outputStream().use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
            }.onFailure { System.err.println("SCREENSHOT $name failed: $it") }
        }
    }

    /** Generous timeout: shared CI machines can be many times slower than a laptop. */
    private fun waitText(text: String, timeout: Long = 20_000) {
        compose.waitUntil(timeout) { compose.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty() }
    }

    /** Wait for the detective's first analysis to land, so nothing on Today changes under a tap. */
    private fun settle() {
        compose.waitUntil(20_000) { app.container.insights.report.value != null }
        compose.waitForIdle()
    }

    /** Onboarded, with the current "what's new" notes already read (so Today looks like an ordinary day). */
    private fun onboarded() = runBlocking {
        app.container.settings.setOnboarded(true)
        app.container.settings.setNotesSeen(WhatsNew.load(app).first().id)
    }

    private fun food(id: Long) = runBlocking { app.container.db.food().byId(id) }

    private fun logBanana(time: Long = System.currentTimeMillis()): Long = runBlocking {
        val a = app.container.repo.analyze("food:banana")!!
        app.container.repo.logFood("food:banana", a, 118.0, "1 whole", time, "snack")
    }

    @Test fun onboardingWalkthrough() {
        runBlocking { app.container.settings.setOnboarded(false) } // DataStore is a JVM singleton across Robolectric tests
        ActivityScenario.launch(MainActivity::class.java).also { scenario = it }.use {
            waitText("Welcome to Pickless")
            shot("01-onboarding")
            repeat(4) { compose.onNodeWithText("Next").performClick(); compose.waitForIdle() }
            shot("02-onboarding-reminders")
            compose.onNodeWithText("Next").performClick()
            waitText("Last bits")
            compose.onNodeWithText("Start").performClick()
            waitText("Log BM")
        }
    }

    @Test fun checkAFoodAndLogIt() {
        onboarded()
        ActivityScenario.launch(MainActivity::class.java).also { scenario = it }.use {
            waitText("Log BM")
            settle()
            shot("03-today-empty")
            compose.onNodeWithText("Check").performClick()
            waitText("Check a food")
            compose.onNodeWithText("Type a food, dish or product").performTextInput("oat milk")
            waitText("Oat milk")
            shot("04-search")
            compose.onAllNodesWithText("Oat milk").onFirst().performClick()
            waitText("Your avoid list")
            shot("05-result-oat-milk")
            compose.onNodeWithText("Log it").performClick()
            waitText("How much")
            shot("06-log-food")
            compose.onAllNodesWithText("Log it").onFirst().performClick()
            waitText("Today")
        }
    }

    @Test fun almondMilkLooksGood() {
        onboarded()
        ActivityScenario.launch(MainActivity::class.java).also { scenario = it }.use {
            waitText("Log BM")
            compose.onNodeWithText("Check").performClick()
            compose.onNodeWithText("Type a food, dish or product").performTextInput("almond milk")
            waitText("Almond milk")
            compose.onAllNodesWithText("Almond milk").onFirst().performClick()
            waitText("Looks good for you")
            shot("07-result-almond-milk")
        }
    }

    @Test fun findAUsdaFood() {
        onboarded()
        ActivityScenario.launch(MainActivity::class.java).also { scenario = it }.use {
            waitText("Log BM")
            compose.onNodeWithText("Check").performClick()
            compose.onNodeWithText("Type a food, dish or product").performTextInput("fried egg")
            waitText("More foods (USDA)")
            shot("04b-search-usda")
            compose.onAllNodesWithText("Egg, whole, fried", substring = true).onFirst().performClick()
            waitText("US recipe")
            shot("05b-result-usda")
            compose.onNodeWithText("Log it").assertExists()
        }
    }

    @Test fun logABadBmAndSeeWhy() {
        onboarded()
        ActivityScenario.launch(MainActivity::class.java).also { scenario = it }.use {
            waitText("Log BM")
            compose.onNodeWithText("Log BM").performClick()
            waitText("Mushy, ragged")
            shot("08-log-bm")
            compose.onNodeWithText("Mushy, ragged").performClick()
            compose.onNodeWithText("Save").performClick()
            waitText("Why was that one bad?")
            shot("09-explain")
        }
    }

    @Test fun mainTabsRender() {
        onboarded()
        runBlocking { app.container.db.bm().insert(BmEntity(time = System.currentTimeMillis() - 3_600_000, bristol = 4)) }
        ActivityScenario.launch(MainActivity::class.java).also { scenario = it }.use {
            waitText("Log BM")
            compose.onNodeWithText("Insights").performClick()
            waitText("Trigger detective")
            shot("10-insights")
            compose.onNodeWithText("History").performClick()
            waitText("Green: logged")
            shot("11-history")
            compose.onNodeWithText("More").performClick()
            waitText("Avoid list")
            shot("12-more")
            compose.onNodeWithText("Coach: food tests").performClick()
            waitText("Your avoid list")
            shot("13-coach")
        }
    }

    @Test fun settingsAndAvoidList() {
        onboarded()
        ActivityScenario.launch(MainActivity::class.java).also { scenario = it }.use {
            waitText("Log BM")
            compose.onNodeWithText("More").performClick()
            compose.onNodeWithText("Avoid list").performClick()
            waitText("Brussels sprouts")
            shot("14-avoid-list")
            compose.onNodeWithText("Brussels sprouts").assertExists()
        }
        ActivityScenario.launch(MainActivity::class.java).also { scenario = it }.use {
            waitText("Log BM")
            compose.onNodeWithText("More").performClick()
            compose.onNodeWithText("Settings").performClick()
            waitText("Bad BMs are")
            shot("15-settings")
        }
    }

    @Test fun checkInAndCard() {
        onboarded()
        ActivityScenario.launch(MainActivity::class.java).also { scenario = it }.use {
            waitText("About 20 seconds")
            settle()
            compose.onNodeWithText("About 20 seconds", substring = true).performClick()
            waitText("Overall gut day")
            shot("16-checkin")
        }
        ActivityScenario.launch(MainActivity::class.java).also { scenario = it }.use {
            waitText("Log BM")
            compose.onNodeWithText("More").performClick()
            compose.onNodeWithText("Restaurant card").performClick()
            waitText("For medical reasons")
            shot("17-restaurant-card")
        }
    }

    @Test fun whatsNewShowsOnceAfterAnUpdate() {
        onboarded()
        runBlocking { app.container.settings.setNotesSeen("") } // as after updating from a version without notes
        ActivityScenario.launch(MainActivity::class.java).also { scenario = it }.use {
            waitText("what's new")
            shot("02-whats-new")
            compose.onNodeWithText("Got it").performClick()
            compose.waitUntil(10_000) { compose.onAllNodesWithText("what's new", substring = true).fetchSemanticsNodes().isEmpty() }
            assertEquals(WhatsNew.load(app).first().id, runBlocking { app.container.settings.current().notesSeen })
        }
    }

    @Test fun editAFoodEntryThenDeleteItAndUndo() {
        onboarded()
        val id = logBanana()
        ActivityScenario.launch(MainActivity::class.java).also { scenario = it }.use {
            waitText("Log BM")
            settle()
            waitText("Banana (ripe)")
            compose.onAllNodesWithText("Banana (ripe)").onFirst().performClick()
            waitText("Edit Banana")
            compose.onNodeWithText("2 whole").performClick()
            shot("07-edit-food")
            compose.onNodeWithText("Save").performClick()
            compose.waitUntil(10_000) { food(id)?.grams == 236.0 }
            waitText("Tap anything to change")

            compose.onAllNodesWithText("Banana (ripe)").onFirst().performClick()
            waitText("Edit Banana")
            compose.onNodeWithText("Delete").performClick()
            compose.waitUntil(10_000) { food(id) == null }
            waitText("Deleted Banana")
            compose.onNodeWithText("Undo").performClick()
            compose.waitUntil(10_000) { food(id) != null }
            assertEquals(236.0, food(id)!!.grams, 0.01)
        }
    }

    @Test fun lookBackAndAddToAnEarlierDay() {
        onboarded()
        val repo = app.container.repo
        ActivityScenario.launch(MainActivity::class.java).also { scenario = it }.use {
            waitText("Log BM")
            settle()
            compose.onNodeWithContentDescription("Earlier day").performClick()
            waitText("Yesterday")
            waitText("Back to today")
            shot("08-yesterday")
            compose.onNodeWithText("Food").performClick()
            waitText("Add to ")
            compose.onNodeWithText("Type a food, dish or product").performTextInput("banana")
            waitText("Banana (ripe)")
            compose.onAllNodesWithText("Banana (ripe)").onFirst().performClick()
            waitText("Log it")
            compose.onNodeWithText("Log it").performClick()
            waitText("Adding to ")
            shot("09-log-earlier-day")
            compose.onAllNodesWithText("Log it").onFirst().performClick()
            waitText("Back to today")
            val yesterday = repo.today() - 1
            compose.waitUntil(10_000) {
                runBlocking { app.container.db.food().betweenOnce(repo.startOf(yesterday), repo.startOf(yesterday + 1)) }.any { it.ref == "food:banana" }
            }
        }
    }

    @Test fun quickLogCanBeDeletedAndRestored() {
        onboarded()
        fun coffees() = runBlocking { app.container.db.events().allOnce() }.count { it.type == "coffee" }
        val before = coffees()
        ActivityScenario.launch(MainActivity::class.java).also { scenario = it }.use {
            waitText("Log BM")
            settle()
            compose.onNodeWithText("+ Coffee").performClick()
            waitText("Coffee logged")
            compose.waitUntil(10_000) { coffees() == before + 1 }
            compose.onAllNodesWithText("Coffee").onFirst().performClick()
            waitText("Logged with a quick button")
            shot("10-quick-edit")
            compose.onNodeWithText("Delete").performClick()
            compose.waitUntil(10_000) { coffees() == before }
            waitText("Deleted coffee")
            compose.onNodeWithText("Undo").performClick()
            compose.waitUntil(10_000) { coffees() == before + 1 }
        }
    }

    @Test fun usualMealThenLogItAsAPlate() {
        onboarded()
        val repo = app.container.repo
        // Eggs and sourdough at this time of day, each of the last four days.
        val now = System.currentTimeMillis()
        val meal = Usual.mealFor(java.time.Instant.ofEpochMilli(now).atZone(repo.zone).hour)
        runBlocking {
            for (d in 1..4) for ((ref, grams, label) in listOf(Triple("food:eggs", 100.0, "2 eggs"), Triple("food:sourdough", 64.0, "2 slices"))) {
                repo.logFood(ref, repo.analyze(ref)!!, grams, label, now - d * 86_400_000L, meal)
            }
        }
        fun today() = runBlocking { app.container.db.food().betweenOnce(repo.startOf(repo.today()), repo.startOf(repo.today() + 1)) }
        ActivityScenario.launch(MainActivity::class.java).also { scenario = it }.use {
            waitText("Your usual $meal?")
            settle()
            shot("18-usual-meal")
            compose.onNodeWithText("Change").performClick()
            waitText("Log 2 foods as $meal")
            shot("19-plate")
            compose.onNodeWithText("Log 2 foods as $meal").performClick()
            // The message comes once both are saved (waiting on it also lets the screen get on with saving).
            waitText("Logged 2 foods as $meal")
            assertEquals(setOf("food:eggs", "food:sourdough"), today().map { it.ref }.toSet())
            assertEquals(listOf(100.0, 64.0), today().sortedBy { it.ref }.map { it.grams })
            waitText("Log BM")
        }
    }

    @Test fun checkAMenu() {
        onboarded()
        ActivityScenario.launch(MainActivity::class.java).also { scenario = it }.use {
            waitText("Log BM")
            compose.onNodeWithText("Check").performClick()
            waitText("Check a food")
            compose.onNodeWithText("Menu").performClick()
            waitText("Check a menu")
            // No camera here: type it in.
            compose.onAllNodesWithText("Type or paste", substring = true).onFirst().performClick()
            compose.onNode(hasSetTextAction()).performTextInput("MAINS\nShrimp Scampi 22\nlinguine, garlic butter\nGrilled Salmon 24\nrice, green beans\nZorblax Special 18")
            compose.onNodeWithText("Check the dishes").performClick()
            waitText("3 dishes read")
            waitText("Going by USDA's recipe for shrimp scampi")
            shot("20-menu")
            compose.onNodeWithText("Couldn't place (1)").assertExists()
        }
    }

    @Test fun aSuspectShowsItsDays() {
        onboarded()
        val label = runBlocking {
            val repo = app.container.repo
            val start = repo.startOf(repo.today() - 20)
            for (d in 0 until 18) {
                val t = start + d * 86_400_000L
                val ref = if (d % 3 == 0) "food:pizza" else "food:chicken-rice"
                val a = repo.analyze(ref)!!
                repo.logFood(ref, a, a.portion.grams, "1 serving", t + 12 * 3_600_000L, "lunch")
                app.container.db.bm().insert(BmEntity(time = t + 9 * 3_600_000L, bristol = 4))
                if (d % 3 == 0) app.container.db.bm().insert(BmEntity(time = t + 31 * 3_600_000L, bristol = 7, urgency = 3))
                app.container.db.checkins().upsert(CheckInEntity(repo.epochDay(t), overall = 3, nicotine = "usual"))
            }
            app.container.insights.refresh().suspects.first().label
        }
        ActivityScenario.launch(MainActivity::class.java).also { scenario = it }.use {
            waitText("Log BM")
            compose.onNodeWithText("Insights").performClick()
            waitText(label)
            compose.onAllNodes(hasText(label, substring = true) and hasClickAction()).onFirst().performClick()
            waitText("Chance it's a real effect")
            scrollTo("Show me the days")
            scrollTo("BM, type 7 (bad)")
            shot("21-suspect-days")
        }
    }

    private fun scrollTo(text: String) = compose.onAllNodes(hasScrollAction()).onFirst().performScrollToNode(hasText(text))
}
