package com.baastiklabs.pickless.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.material3.IconButton
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.LocalCafe
import androidx.compose.material.icons.filled.LocalDrink
import androidx.compose.material.icons.filled.QrCodeScanner
import androidx.compose.material.icons.filled.Restaurant
import androidx.compose.material.icons.filled.SentimentDissatisfied
import androidx.compose.material.icons.filled.WaterDrop
import androidx.compose.material.icons.filled.Wc
import androidx.compose.material3.AssistChip
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.dp
import com.baastiklabs.pickless.core.analysis.Verdict
import com.baastiklabs.pickless.core.coach.Coach
import com.baastiklabs.pickless.core.coach.Phase
import com.baastiklabs.pickless.core.detective.Tier
import com.baastiklabs.pickless.data.QuickEventEntity
import com.baastiklabs.pickless.ui.components.Banner
import com.baastiklabs.pickless.ui.components.Hint
import com.baastiklabs.pickless.ui.components.InfoCard
import com.baastiklabs.pickless.ui.components.Pill
import com.baastiklabs.pickless.ui.components.SectionTitle
import com.baastiklabs.pickless.ui.components.VerdictPill
import com.baastiklabs.pickless.ui.components.bristolNames
import com.baastiklabs.pickless.ui.components.severityLabels
import com.baastiklabs.pickless.ui.components.timeText
import com.baastiklabs.pickless.ui.theme.Pal
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.LocalTime
import java.time.format.DateTimeFormatter

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun TodayScreen() {
    val c = LocalContainer.current
    val nav = LocalNav.current
    val msg = LocalMessages.current
    val scope = rememberUiScope()
    val repo = c.repo
    val prefs = LocalPrefs.current
    val today = repo.today()
    // How many days back from today we're looking at (0 = today). Kept as an offset so it stays
    // "today" across midnight.
    var back by rememberSaveable { mutableIntStateOf(0) }
    val day = today - back
    val isToday = back == 0
    val start = repo.startOf(day)
    val end = repo.startOf(day + 1)
    // Queries are remembered (per day) so recomposing doesn't restart them.
    val foods by remember(start) { c.db.food().between(start, end) }.collectAsState(initial = emptyList())
    val bms by remember { c.db.bm().all() }.collectAsState(initial = emptyList())
    val symptoms by remember { c.db.symptoms().all() }.collectAsState(initial = emptyList())
    val events by remember { c.db.events().all() }.collectAsState(initial = emptyList())
    // null until the database answers, so the card never flashes up for someone who already checked in.
    val checkin by remember(day) { c.db.checkins().observe(day).map { Loaded(it) } }.collectAsState(initial = null)
    val report by c.insights.report.collectAsState()
    val challenge by remember { c.db.challenges().active() }.collectAsState(initial = null)
    var editingQuick by remember { mutableStateOf<QuickEventEntity?>(null) }
    LaunchedEffect(Unit) { if (c.insights.report.value == null) runCatching { c.insights.refresh() } }
    // What's usually eaten now, for one-tap logging; redone as foods are logged (or undone).
    var usuals by remember { mutableStateOf(repo.usualsCached()) }
    LaunchedEffect(isToday, foods.size) { if (isToday) usuals = runCatching { repo.usuals() }.getOrNull() }

    val daysBms = bms.filter { it.time in start until end }
    val daysSymptoms = symptoms.filter { it.time in start until end }
    val daysEvents = events.filter { it.time in start until end }
    val hour = LocalTime.now().hour
    val greeting = when (hour) { in 5..11 -> "Good morning"; in 12..17 -> "Good afternoon"; else -> "Good evening" }

    fun quick(type: String, label: String) = scope.launch {
        val e = QuickEventEntity(time = System.currentTimeMillis(), type = type)
        val id = c.db.events().insert(e)
        c.insights.refreshSoon()
        msg.undo("$label logged") { c.db.events().delete(e.copy(id = id)); c.insights.refreshSoon() }
    }

    LazyColumn(Modifier.statusBarsPadding().padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            Row(Modifier.padding(top = 10.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(
                        LocalDate.ofEpochDay(day).format(DateTimeFormatter.ofPattern("EEEE, MMMM d")),
                        style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary,
                    )
                    Text(
                        when (back) { 0 -> greeting; 1 -> "Yesterday"; else -> "$back days ago" },
                        style = MaterialTheme.typography.headlineLarge,
                    )
                }
                IconButton(onClick = { back++ }) { Icon(Icons.AutoMirrored.Filled.KeyboardArrowLeft, "Earlier day") }
                IconButton(onClick = { if (back > 0) back-- }, enabled = !isToday) { Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, "Later day") }
            }
        }

        if (isToday) {
            item { WhatsNewCard() }
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    BigAction("Log BM", Icons.Filled.Wc, Modifier.weight(1f)) { nav.navigate("bm") }
                    BigAction("Symptom", Icons.Filled.SentimentDissatisfied, Modifier.weight(1f)) { nav.navigate("symptom") }
                }
            }
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    BigAction("Log food", Icons.Filled.Restaurant, Modifier.weight(1f)) { nav.navigate("check") }
                    BigAction("Scan", Icons.Filled.QrCodeScanner, Modifier.weight(1f)) { nav.navigate("scan?mode=product") }
                }
            }
            item {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    AssistChip(onClick = { quick("coffee", "Coffee") }, label = { Text("+ Coffee") }, leadingIcon = { Icon(Icons.Filled.LocalCafe, null, Modifier.size(18.dp)) })
                    AssistChip(onClick = { quick("alcohol", "Drink") }, label = { Text("+ Alcohol") }, leadingIcon = { Icon(Icons.Filled.LocalDrink, null, Modifier.size(18.dp)) })
                    AssistChip(onClick = { quick("water", "Water") }, label = { Text("+ Water") }, leadingIcon = { Icon(Icons.Filled.WaterDrop, null, Modifier.size(18.dp)) })
                    if (prefs.nicotineTracking) AssistChip(onClick = { quick("nicotine", "Extra pouch") }, label = { Text("+ Pouch") }, leadingIcon = { Icon(Icons.Filled.Add, null, Modifier.size(18.dp)) })
                }
            }
            usuals?.takeIf { it.usualMeal != null || it.foods.isNotEmpty() }?.let { u -> item(key = "usual") { UsualCard(u) } }

            // The latest BM was bad: explain it.
            val lastBad = daysBms.firstOrNull()?.takeIf { prefs.badBmRule.isBad(com.baastiklabs.pickless.core.detective.BmLog(it.id, it.time, it.bristol, it.urgency, it.accident)) }
            if (lastBad != null) item {
                Banner("Why was that one bad?", "See the likely culprits from the last 3 days.", Pal.signals.caution, Pal.signals.cautionBg) { nav.navigate("explain/${lastBad.id}") }
            }

            // Things to tap come before the detective card: its first analysis can land a moment after the
            // screen opens and changes its height, and that shouldn't move a card from under a finger.
            challenge?.let { e ->
                val p = Coach.protocol(e.protocolId)
                if (p != null) item {
                    val st = Coach.status(c.coach.toModel(e), p, today)
                    InfoCard(onClick = { nav.navigate("coach") }, container = MaterialTheme.colorScheme.tertiaryContainer) {
                        Text("Food test: ${p.title}", style = MaterialTheme.typography.titleMedium)
                        Text(st.message, style = MaterialTheme.typography.bodyMedium)
                        if (st.phase == Phase.DOSING && today !in c.coach.toModel(e).dosesTaken) {
                            TextButton(onClick = { scope.launch { c.coach.logDose(e); msg.show("Dose logged") } }) { Text("I had today's dose") }
                        }
                    }
                }
            }

            checkin?.let { ci ->
                item { CheckInCard(ci.value, day, evening = hour >= 17) }
            }

            item {
                val r = report
                InfoCard(onClick = { nav.navigate("insights") }) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("Trigger detective", style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                        if (r != null && !r.quality.solid) Pill("Early read", Pal.signals.caution, Pal.signals.cautionBg)
                    }
                    Spacer(Modifier.height(4.dp))
                    if (r == null) {
                        Text("Working it out…", style = MaterialTheme.typography.bodyMedium)
                    } else {
                        val top = r.suspects.firstOrNull { it.tier.rank >= Tier.WEAK.rank }
                        Text(
                            when {
                                top != null -> "Top suspect: ${top.label} (${top.tier.label.lowercase()}). Bad BMs ${"%.1f".format(top.ratio)}× more likely after it."
                                r.analyzedDays == 0 -> "Log meals and BMs and the detective starts working right away."
                                else -> "No clear suspect yet after ${r.analyzedDays} day${if (r.analyzedDays == 1) "" else "s"}. Keep logging."
                            },
                            style = MaterialTheme.typography.bodyMedium,
                        )
                        if (!r.quality.solid) Hint("Still learning, so this is a little inaccurate for now. To firm it up: ${r.quality.missing.first()}.")
                    }
                }
            }
        } else {
            item { AddToDayRow(day) }
            checkin?.let { ci -> item { CheckInCard(ci.value, day, evening = true) } }
            item {
                TextButton(onClick = { back = 0 }) { Text("Back to today") }
            }
        }

        item { SectionTitle(if (isToday) "Today" else "That day") }
        val entries = dayItems(foods, daysBms, daysSymptoms, daysEvents)
        if (entries.isEmpty()) item {
            Hint(if (isToday) "Nothing logged yet today. Tap Log food or Scan when you eat, and Log BM after each one." else "Nothing logged that day. Use the buttons above to add what you remember.")
        }
        items(entries, key = { it.key }) { DayItemRow(it) { e -> editingQuick = e } }
        if (entries.isNotEmpty()) item { Hint("Tap anything to change or delete it.") }
        item { Spacer(Modifier.height(24.dp)) }
    }
    editingQuick?.let { QuickEditDialog(it) { editingQuick = null } }
}

/** A database answer that may legitimately be null (so "still loading" can be told apart from "none"). */
class Loaded<T>(val value: T)

/** The day's check-in: a prompt when it's missing, a one-line summary (tap to edit) when it's done. */
@Composable
fun CheckInCard(ci: com.baastiklabs.pickless.data.CheckInEntity?, day: Long, evening: Boolean) {
    val nav = LocalNav.current
    val isToday = day == LocalContainer.current.repo.today()
    val route = if (isToday) "checkin" else "checkin/$day"
    if (ci == null) {
        InfoCard(onClick = { nav.navigate(route) }, container = MaterialTheme.colorScheme.primaryContainer) {
            Text(if (!isToday) "Check-in" else if (evening) "Evening check-in" else "Daily check-in", style = MaterialTheme.typography.titleMedium)
            Text(
                if (isToday) "Sleep, stress, nicotine and anything unusual. About 20 seconds." else "Not filled in for that day. Tap to add it.",
                style = MaterialTheme.typography.bodyMedium,
            )
        }
    } else {
        InfoCard(onClick = { nav.navigate(route) }, container = MaterialTheme.colorScheme.surfaceContainerLow) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Filled.CheckCircle, null, Modifier.size(20.dp), tint = Pal.signals.good)
                Spacer(Modifier.width(8.dp))
                Text("Check-in done", style = MaterialTheme.typography.titleSmall, modifier = Modifier.weight(1f))
                Text("Edit", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
            }
            val bits = listOfNotNull(
                ci.overall?.let { "gut ${listOf("", "awful", "bad", "OK", "good", "great").getOrElse(it) { "" }}" },
                ci.stress?.let { "stress ${listOf("none", "a little", "some", "high", "very high").getOrElse(it) { "" }}" },
                ci.sleepHours?.let { "${it.toInt()} h sleep" },
                ci.nicotine?.takeIf { it != "usual" }?.let { "nicotine $it" },
                if (ci.sick) "sick" else null, if (ci.travel) "traveling" else null,
            )
            if (bits.isNotEmpty()) Hint(bits.joinToString(" · "))
        }
    }
}

@Composable
fun BigAction(label: String, icon: ImageVector, modifier: Modifier = Modifier, onClick: () -> Unit) {
    FilledTonalButton(onClick = onClick, modifier = modifier.height(64.dp), shape = RoundedCornerShape(18.dp)) {
        Icon(icon, null)
        Spacer(Modifier.width(10.dp))
        Text(label, style = MaterialTheme.typography.titleMedium)
    }
}

@Composable
fun TimelineRow(time: String, title: String, detail: String, verdict: Verdict?, onClick: () -> Unit) {
    InfoCard(onClick = onClick, container = MaterialTheme.colorScheme.surfaceContainerLow) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(time, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.width(64.dp))
            Column(Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.bodyLarge)
                if (detail.isNotBlank()) Hint(detail)
            }
            verdict?.let { VerdictPill(it) }
        }
    }
}

@Suppress("unused")
private fun fillWidth() = Modifier.fillMaxWidth()
