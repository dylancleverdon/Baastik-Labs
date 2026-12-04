package com.baastiklabs.pickless.core.habits

import java.time.Instant
import java.time.ZoneId

/** One food log, as much as finding habits needs. */
data class LoggedFood(
    val ref: String,
    val name: String,
    val grams: Double,
    val portionLabel: String,
    val meal: String,
    val time: Long,
    /** Reintroduction-test doses aren't habits. */
    val testDose: Boolean = false,
)

/** A food someone often has, with the amount they usually log. */
data class UsualFood(val ref: String, val name: String, val grams: Double, val portionLabel: String, val days: Int)

/** Foods that keep turning up together at the same meal ("your usual breakfast"): seen [times] out of [outOf] such meals. */
data class UsualMeal(val meal: String, val foods: List<UsualFood>, val times: Int, val outOf: Int)

/** What to offer for one-tap logging at [meal]: the usual combination, if there is one, and frequent foods. */
data class Usuals(val meal: String, val usualMeal: UsualMeal?, val foods: List<UsualFood>)

/**
 * Finds what someone usually eats, so logging it again takes one tap. Looks at the last four weeks
 * (not today), and never offers what's already logged for this meal today.
 */
object Usual {
    const val WINDOW_DAYS = 28
    private const val MEAL_GAP = 90 * 60_000L

    /** Which meal a time of day most likely is. */
    fun mealFor(hour: Int): String = when (hour) {
        in 4..10 -> "breakfast"
        in 11..14 -> "lunch"
        in 15..16 -> "snack"
        in 17..21 -> "dinner"
        else -> "snack"
    }

    /** Logs grouped into eating occasions: the same meal, within 90 minutes of its first item. */
    fun meals(logs: List<LoggedFood>): List<List<LoggedFood>> {
        val out = mutableListOf<List<LoggedFood>>()
        var group = mutableListOf<LoggedFood>()
        for (e in logs.sortedBy { it.time }) {
            val first = group.firstOrNull()
            if (first != null && (first.meal != e.meal || e.time - first.time > MEAL_GAP)) { out += group; group = mutableListOf() }
            group += e
        }
        if (group.isNotEmpty()) out += group
        return out
    }

    fun suggest(logs: List<LoggedFood>, now: Long, zone: ZoneId, meal: String = mealFor(Instant.ofEpochMilli(now).atZone(zone).hour), limit: Int = 8): Usuals {
        fun day(t: Long) = Instant.ofEpochMilli(t).atZone(zone).toLocalDate().toEpochDay()
        val today = day(now)
        val past = logs.filter { !it.testDose && day(it.time) in (today - WINDOW_DAYS) until today }
        val loggedNow = logs.filter { day(it.time) == today && it.meal == meal }.map { it.ref }.toSet()
        val occasions = meals(past).filter { it.first().meal == meal }.map { o -> o.distinctBy { it.ref } }

        // The usual combination: foods in at least half of these meals, as many as were eaten together at least twice.
        var usualMeal: UsualMeal? = null
        if (loggedNow.isEmpty() && occasions.size >= 2) {
            val n = occasions.size
            val counts = occasions.flatMap { o -> o.map { it.ref } }.groupingBy { it }.eachCount()
            val core = counts.filter { (_, c) -> c >= 2 && c * 2 >= n }.keys
            val best = occasions.map { o -> o.map { it.ref }.filter { it in core } }.filter { it.size >= 2 }.distinctBy { it.toSet() }
                .map { set -> set to occasions.count { o -> o.map { it.ref }.containsAll(set) } }
                .filter { it.second >= 2 }
                .maxWithOrNull(compareBy<Pair<List<String>, Int>>({ it.first.size * it.second }, { it.second }))
            if (best != null) {
                // In the order they were last logged.
                val lastTogether = occasions.last { o -> o.map { it.ref }.containsAll(best.first) }
                val order = lastTogether.map { it.ref }.filter { it in best.first }
                usualMeal = UsualMeal(meal, order.map { usualFood(it, past, meal, ::day) }, best.second, n)
            }
        }

        // Frequent single foods: days eaten at this meal count double.
        val inUsual = usualMeal?.foods?.map { it.ref }?.toSet() ?: emptySet()
        val foods = past.groupBy { it.ref }.mapNotNull { (ref, list) ->
            val days = list.map { day(it.time) }.distinct().size
            val atMeal = list.filter { it.meal == meal }.map { day(it.time) }.distinct().size
            if (days < 2 || ref in loggedNow || ref in inUsual) null else Triple(ref, atMeal * 2 + days, list.maxOf { it.time })
        }.sortedWith(compareByDescending<Triple<String, Int, Long>> { it.second }.thenByDescending { it.third })
            .take(limit).map { usualFood(it.first, past, meal, ::day) }
        return Usuals(meal, usualMeal, foods)
    }

    /** The amount usually logged (at this meal if it's eaten then), with the label from the latest log of that amount. */
    private fun usualFood(ref: String, past: List<LoggedFood>, meal: String, day: (Long) -> Long): UsualFood {
        val all = past.filter { it.ref == ref }
        val pool = all.filter { it.meal == meal }.ifEmpty { all }
        val byAmount = pool.groupBy { Math.round(it.grams) }
        val (_, logs) = byAmount.maxWith(compareBy<Map.Entry<Long, List<LoggedFood>>>({ it.value.size }, { e -> e.value.maxOf { it.time } }))
        val latest = logs.maxBy { it.time }
        val days = all.map { day(it.time) }.distinct().size
        return UsualFood(ref, all.maxBy { it.time }.name, latest.grams, latest.portionLabel, days)
    }
}
