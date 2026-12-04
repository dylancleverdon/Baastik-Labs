package com.baastiklabs.pickless.core

import com.baastiklabs.pickless.core.detective.BadBm
import com.baastiklabs.pickless.core.detective.BmLog
import com.baastiklabs.pickless.core.detective.BmPattern
import com.baastiklabs.pickless.core.detective.DataQuality
import com.baastiklabs.pickless.core.detective.Detective
import com.baastiklabs.pickless.core.detective.Diary
import com.baastiklabs.pickless.core.detective.Digest
import com.baastiklabs.pickless.core.detective.FeatureKind
import com.baastiklabs.pickless.core.detective.MealLog
import com.baastiklabs.pickless.core.detective.NextTest
import com.baastiklabs.pickless.core.detective.Report
import com.baastiklabs.pickless.core.detective.Suspect
import com.baastiklabs.pickless.core.detective.Tier
import java.time.LocalDate
import java.time.ZoneId
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class DigestTest {
    private val zone = ZoneId.of("America/Los_Angeles")
    private val today = LocalDate.of(2026, 11, 29) // a Sunday
    private val now = today.atTime(18, 30).atZone(zone).toInstant().toEpochMilli()
    private fun at(daysAgo: Int, hour: Int) = today.minusDays(daysAgo.toLong()).atTime(hour, 0).atZone(zone).toInstant().toEpochMilli()

    private fun suspect(key: String, tier: Tier) = Suspect(
        key, key.substringAfter(':').replaceFirstChar { it.uppercase() }, Detective.kindOf(key), tier, 0.9, 2.0, 6, 4, 0.6, 0.2, null,
        emptyList(), tangledWith = emptyList(), separation = null, evidence = emptyList(),
    )

    private fun report(suspects: List<Suspect>, weekAgo: List<Suspect>?, next: NextTest? = null) = Report(
        now, suspects, emptyList(), emptyList(), emptyList(), DataQuality(20, 0.8, 30, 8, true, emptyList()), 0.2, 20, next,
        BmPattern(0, 0, 0.0, emptyMap(), 0.0, 0.0, 0.0, 0, ""), emptyMap(), weekAgo,
    )

    private val diary = Diary(
        meals = (0..6).filter { it != 2 && it != 4 }.map { d -> MealLog(d.toLong(), at(d, 12), setOf("food:rice"), avoidHits = if (d == 1) setOf("cat:dairy") else emptySet()) } +
            MealLog(100, at(9, 12), setOf("food:rice")),
        // This week 3 bad of 8; last week 6 bad of 10; one from today's future doesn't count.
        bms = (0..2).map { BmLog(it.toLong(), at(it, 9), 7) } + (0..4).map { BmLog(10L + it, at(it, 15), 4) } +
            (7..12).map { BmLog(20L + it, at(it, 9), 6) } + (7..10).map { BmLog(40L + it, at(it, 15), 4) },
        zone = zone,
    )

    @Test fun comparesTheWeeks() {
        val r = report(
            listOf(suspect("tag:garlic", Tier.MODERATE), suspect("tag:onion", Tier.WEAK)),
            weekAgo = listOf(suspect("tag:garlic", Tier.WEAK), suspect("tag:fried", Tier.EARLY)),
            next = NextTest("tag:garlic", "Garlic", "A planned 3-day test would confirm whether garlic is really a trigger."),
        )
        val d = Digest.build(diary, now, r, BadBm.MOSTLY_LOOSE)
        assertEquals(3, d.badThisWeek)
        assertEquals(6, d.badLastWeek)
        assertEquals(8, d.bmsThisWeek)
        assertEquals("Better week: 3 bad BMs, down from 6", d.headline)
        assertEquals(5, d.daysLogged)
        assertEquals(1, d.slips)
        // Firmer first, then new, then gone.
        assertEquals(listOf("Garlic firmed up: weak to moderate", "New suspect: Onion (weak)", "Fried dropped off the list"), d.moves.map { it.text })
        assertEquals("Top suspect: Garlic (moderate), bad BMs 2.0× more likely after it", d.lines.first())
        assertTrue(d.lines.any { it.startsWith("Food logged on 5 of 7 days") })
        assertTrue(d.lines.last().startsWith("Next step: A planned 3-day test"))
    }

    @Test fun headlines() {
        val quiet = Digest.build(diary.copy(bms = emptyList()), now, report(emptyList(), null), BadBm.MOSTLY_LOOSE)
        assertEquals("No BMs logged this week", quiet.headline)
        assertTrue(quiet.moves.isEmpty() && quiet.top == null)
        val firstWeek = Digest.build(diary.copy(bms = diary.bms.filter { it.time > at(6, 0) }), now, report(emptyList(), null), BadBm.MOSTLY_LOOSE)
        assertEquals("3 bad BMs out of 8 this week", firstWeek.headline)
    }

    @Test fun fromARealReport() {
        val (sim, end) = DetectiveTest().simulate(4, 40, "tag:garlic")
        val r = Detective({ it }).analyze(sim, end)
        val d = Digest.build(sim, end, r, BadBm.MOSTLY_LOOSE)
        assertTrue(d.bmsThisWeek > 0 && d.bmsLastWeek > 0)
        assertTrue(d.headline.isNotBlank() && d.lines.isNotEmpty())
    }
}
