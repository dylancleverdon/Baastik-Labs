package com.baastiklabs.pickless.core.detective

/** How a suspect changed over the week: [from] null is new, [to] null dropped off the list. */
data class SuspectMove(val key: String, val label: String, val from: Tier?, val to: Tier?) {
    val text: String get() = when {
        from == null -> "New suspect: $label (${to!!.label.lowercase()})"
        to == null -> "$label dropped off the list"
        to.rank > from.rank -> "$label firmed up: ${from.label.lowercase()} to ${to.label.lowercase()}"
        else -> "$label faded: ${from.label.lowercase()} to ${to.label.lowercase()}"
    }
}

/** The Sunday summary: the last 7 days against the 7 before. */
data class WeeklyDigest(
    val endDay: Long,
    val badThisWeek: Int,
    val badLastWeek: Int,
    val bmsThisWeek: Int,
    val bmsLastWeek: Int,
    /** Days this week with any food logged. */
    val daysLogged: Int,
    /** Meals this week that broke the avoid list. */
    val slips: Int,
    val moves: List<SuspectMove>,
    val top: Suspect?,
    val nextTest: NextTest?,
) {
    val headline: String get() = when {
        bmsThisWeek == 0 -> "No BMs logged this week"
        bmsLastWeek == 0 -> "$badThisWeek bad BM${s(badThisWeek)} out of $bmsThisWeek this week"
        badThisWeek < badLastWeek -> "Better week: $badThisWeek bad BM${s(badThisWeek)}, down from $badLastWeek"
        badThisWeek > badLastWeek -> "Rougher week: $badThisWeek bad BM${s(badThisWeek)}, up from $badLastWeek"
        else -> "Same as last week: $badThisWeek bad BM${s(badThisWeek)}"
    }

    /** Short lines under the headline, most useful first. */
    val lines: List<String> get() = buildList {
        top?.let { add("Top suspect: ${it.label} (${it.tier.label.lowercase()}), bad BMs ${"%.1f".format(it.ratio)}× more likely after it") }
        moves.take(3).forEach { add(it.text) }
        if (slips > 0) add("$slips meal${s(slips)} broke your avoid list")
        if (daysLogged < 7) add("Food logged on $daysLogged of 7 days: the more days, the sharper the detective")
        nextTest?.let { add("Next step: ${it.why}") }
    }

    private fun s(n: Int) = if (n == 1) "" else "s"
}

object Digest {
    /** The 7 days ending today ([now]'s day) against the 7 before, using [report] (and its week-ago view) for the suspects. */
    fun build(diary: Diary, now: Long, report: Report, badBm: BadBm): WeeklyDigest {
        val today = diary.dayOf(now)
        fun inWeek(t: Long, weeksBack: Int): Boolean {
            val d = diary.dayOf(t)
            return d in (today - 6 - 7 * weeksBack)..(today - 7 * weeksBack)
        }
        val thisWeek = diary.bms.filter { inWeek(it.time, 0) && it.time <= now }
        val lastWeek = diary.bms.filter { inWeek(it.time, 1) }
        val current = report.suspects + report.lifestyle
        val before = report.weekAgo
        val moves = if (before == null) emptyList() else {
            val was = before.filter { it.tier.rank >= Tier.EARLY.rank }.associateBy { it.key }
            val still = current.filter { it.tier.rank >= Tier.EARLY.rank }.associateBy { it.key }
            val changed = still.values.mapNotNull { s -> val w = was[s.key]; if (w == null || w.tier != s.tier) SuspectMove(s.key, s.label, w?.tier, s.tier) else null }
            val gone = was.values.filter { it.key !in still }.map { SuspectMove(it.key, it.label, it.tier, null) }
            // The strongest suspects now first (firmer before new at the same strength), then the ones gone.
            (changed + gone).sortedWith(compareByDescending<SuspectMove> { it.to?.rank ?: -1 }.thenByDescending { it.from?.rank ?: 0 })
        }
        return WeeklyDigest(
            endDay = today,
            badThisWeek = thisWeek.count { badBm.isBad(it) },
            badLastWeek = lastWeek.count { badBm.isBad(it) },
            bmsThisWeek = thisWeek.size,
            bmsLastWeek = lastWeek.size,
            daysLogged = diary.meals.filter { inWeek(it.time, 0) && it.time <= now }.map { diary.dayOf(it.time) }.toSet().size,
            slips = diary.meals.count { inWeek(it.time, 0) && it.time <= now && it.avoidHits.isNotEmpty() },
            moves = moves,
            top = report.suspects.firstOrNull { it.tier.rank >= Tier.WEAK.rank },
            nextTest = report.nextTest,
        )
    }
}
