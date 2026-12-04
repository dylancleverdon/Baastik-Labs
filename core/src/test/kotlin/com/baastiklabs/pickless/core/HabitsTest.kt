package com.baastiklabs.pickless.core

import com.baastiklabs.pickless.core.habits.LoggedFood
import com.baastiklabs.pickless.core.habits.Usual
import java.time.LocalDate
import java.time.ZoneId
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class HabitsTest {
    private val zone = ZoneId.of("America/Los_Angeles")
    private val today = LocalDate.of(2026, 11, 20)
    private fun at(daysAgo: Int, hour: Int, minute: Int = 0) =
        today.minusDays(daysAgo.toLong()).atTime(hour, minute).atZone(zone).toInstant().toEpochMilli()

    private fun log(ref: String, daysAgo: Int, hour: Int, minute: Int = 0, grams: Double = 100.0, meal: String = Usual.mealFor(hour), label: String = "1 serving") =
        LoggedFood(ref, ref.substringAfter(':').replace('-', ' '), grams, label, meal, at(daysAgo, hour, minute))

    /** Eggs and toast most mornings, with a banana or coffee-shop extras now and then. */
    private fun mornings(): List<LoggedFood> = (1..10).flatMap { d ->
        buildList {
            if (d != 4) { add(log("food:eggs", d, 8, grams = 100.0, label = "2 eggs")); add(log("food:sourdough", d, 8, 5, grams = 60.0, label = "1 slice")) }
            if (d % 2 == 0) add(log("food:banana", d, 8, 10, grams = 118.0, label = "1 whole"))
            if (d == 3) add(log("food:sourdough", d, 8, 6, grams = 120.0, label = "2 slices"))
        }
    }

    @Test fun mealOfTheDay() {
        assertEquals("breakfast", Usual.mealFor(7))
        assertEquals("lunch", Usual.mealFor(12))
        assertEquals("dinner", Usual.mealFor(19))
        assertEquals("snack", Usual.mealFor(23))
    }

    @Test fun findsTheUsualBreakfast() {
        val u = Usual.suggest(mornings(), at(0, 7, 30), zone)
        assertEquals("breakfast", u.meal)
        val m = u.usualMeal!!
        assertEquals(listOf("food:eggs", "food:sourdough"), m.foods.map { it.ref })
        assertEquals(9, m.times)
        // The usual amount, not the odd one.
        assertEquals(60.0, m.foods[1].grams)
        assertEquals("1 slice", m.foods[1].portionLabel)
        // The banana is only in some of them, so it's offered on its own.
        assertTrue("food:banana" in u.foods.map { it.ref })
        assertTrue(u.foods.none { it.ref == "food:eggs" || it.ref == "food:sourdough" })
    }

    @Test fun nothingOnceTheMealIsLogged() {
        val logs = mornings() + log("food:eggs", 0, 7)
        val u = Usual.suggest(logs, at(0, 7, 30), zone)
        assertNull(u.usualMeal)
        assertTrue(u.foods.none { it.ref == "food:eggs" })
    }

    @Test fun otherMealsAndTestDoses() {
        val logs = mornings() + (1..5).map { log("food:salmon", it, 19) } + (1..5).map { log("food:milk", it, 15).copy(testDose = true) }
        val dinner = Usual.suggest(logs, at(0, 18), zone)
        assertNull(dinner.usualMeal) // one food isn't a combination
        assertEquals("food:salmon", dinner.foods.first().ref)
        assertTrue(dinner.foods.none { it.ref == "food:milk" })
        // Nothing older than four weeks.
        val old = (30..40).flatMap { listOf(log("food:oats", it, 8), log("food:blueberries", it, 8)) }
        assertTrue(Usual.suggest(old, at(0, 8), zone).let { it.usualMeal == null && it.foods.isEmpty() })
    }

    @Test fun groupsMeals() {
        // Same meal within 90 minutes of its first food; a breakfast food two hours later starts another.
        val logs = listOf(log("food:a", 1, 8), log("food:b", 1, 9), log("food:c", 1, 12), log("food:d", 1, 8).copy(time = at(1, 10)))
        val meals = Usual.meals(logs)
        assertEquals(listOf(listOf("food:a", "food:b"), listOf("food:d"), listOf("food:c")), meals.map { m -> m.map { it.ref } })
    }
}
