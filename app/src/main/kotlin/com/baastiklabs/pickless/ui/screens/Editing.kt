package com.baastiklabs.pickless.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Restaurant
import androidx.compose.material.icons.filled.SentimentDissatisfied
import androidx.compose.material.icons.filled.Wc
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.baastiklabs.pickless.core.analysis.Verdict
import com.baastiklabs.pickless.data.BmEntity
import com.baastiklabs.pickless.data.FoodLogEntity
import com.baastiklabs.pickless.data.QuickEventEntity
import com.baastiklabs.pickless.data.Repository
import com.baastiklabs.pickless.data.SymptomEntity
import com.baastiklabs.pickless.ui.components.Hint
import com.baastiklabs.pickless.ui.components.TimeField
import com.baastiklabs.pickless.ui.components.bristolNames
import com.baastiklabs.pickless.ui.components.severityLabels
import com.baastiklabs.pickless.ui.components.timeText
import kotlinx.coroutines.launch

/** One thing logged on a day. Every kind opens its own edit screen (or dialog) when tapped. */
sealed class DayItem(val time: Long, val key: String) {
    class Food(val e: FoodLogEntity) : DayItem(e.time, "food-${e.id}")
    class Bm(val e: BmEntity) : DayItem(e.time, "bm-${e.id}")
    class Symptom(val e: SymptomEntity) : DayItem(e.time, "symptom-${e.id}")
    class Quick(val e: QuickEventEntity) : DayItem(e.time, "event-${e.id}")
}

/** A day's entries, newest first. Pass lists already limited to the day. */
fun dayItems(foods: List<FoodLogEntity>, bms: List<BmEntity>, symptoms: List<SymptomEntity>, events: List<QuickEventEntity>): List<DayItem> =
    (foods.map { DayItem.Food(it) } + bms.map { DayItem.Bm(it) } + symptoms.map { DayItem.Symptom(it) } + events.map { DayItem.Quick(it) })
        .sortedByDescending { it.time }

fun quickLabel(type: String): String = when (type) {
    "coffee" -> "Coffee"
    "alcohol" -> "Alcohol"
    "water" -> "Water"
    "nicotine" -> "Extra pouch"
    else -> type.replaceFirstChar { it.uppercase() }
}

/** Now's time of day, but on [day]; never in the future. Used when adding to an earlier day. */
fun Repository.timeOn(day: Long): Long {
    val now = System.currentTimeMillis()
    if (day >= today()) return now
    val sinceMidnight = now - startOf(today())
    return (startOf(day) + sinceMidnight).coerceAtMost(startOf(day + 1) - 60_000)
}

@Composable
fun DayItemRow(item: DayItem, onQuick: (QuickEventEntity) -> Unit) {
    val nav = LocalNav.current
    when (item) {
        is DayItem.Food -> TimelineRow(timeText(item.time), item.e.name, "${item.e.portionLabel} · ${item.e.meal}", runCatching { Verdict.valueOf(item.e.verdict) }.getOrNull()) {
            nav.navigate("entry/${item.e.id}")
        }
        is DayItem.Bm -> TimelineRow(timeText(item.time), "BM · type ${item.e.bristol}", bristolNames[item.e.bristol] ?: "", null) { nav.navigate("bm/${item.e.id}") }
        is DayItem.Symptom -> TimelineRow(timeText(item.time), item.e.type.replaceFirstChar { it.uppercase() }, severityLabels.getOrElse(item.e.severity) { "" }, null) {
            nav.navigate("symptom/${item.e.id}")
        }
        is DayItem.Quick -> TimelineRow(timeText(item.time), quickLabel(item.e.type), "quick log", null) { onQuick(item.e) }
    }
}

/** Buttons for adding something to an earlier day (the time starts on that day). */
@Composable
fun AddToDayRow(day: Long) {
    val c = LocalContainer.current
    val nav = LocalNav.current
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        @Composable
        fun Add(label: String, icon: androidx.compose.ui.graphics.vector.ImageVector, route: (Long) -> String, modifier: Modifier) {
            FilledTonalButton(onClick = { nav.navigate(route(c.repo.timeOn(day))) }, modifier = modifier, contentPadding = PaddingValues(horizontal = 10.dp, vertical = 8.dp)) {
                Icon(icon, null, Modifier.size(18.dp)); Spacer(Modifier.width(6.dp)); Text(label, maxLines = 1)
            }
        }
        Add("Food", Icons.Filled.Restaurant, { "add/$it" }, Modifier.weight(1f))
        Add("BM", Icons.Filled.Wc, { "bm?at=$it" }, Modifier.weight(1f))
        Add("Symptom", Icons.Filled.SentimentDissatisfied, { "symptom?at=$it" }, Modifier.weight(1f))
    }
}

/** Change the time of a quick log (coffee, alcohol, water, extra pouch) or delete it. */
@Composable
fun QuickEditDialog(e: QuickEventEntity, onDismiss: () -> Unit) {
    val c = LocalContainer.current
    val msg = LocalMessages.current
    var time by remember(e.id) { mutableStateOf(e.time) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(quickLabel(e.type)) },
        text = {
            Column {
                Hint("Logged with a quick button. Change when it was, or delete it.")
                Spacer(Modifier.height(10.dp))
                TimeField(time, { time = it })
            }
        },
        confirmButton = {
            TextButton(onClick = {
                c.scope.launch { c.db.events().update(e.copy(time = time)); c.insights.refreshSoon() }
                onDismiss()
            }) { Text("Save") }
        },
        dismissButton = {
            TextButton(onClick = {
                c.scope.launch { c.db.events().delete(e); c.insights.refreshSoon() }
                msg.undo("Deleted ${quickLabel(e.type).lowercase()}") { c.db.events().insert(e); c.insights.refreshSoon() }
                onDismiss()
            }) { Text("Delete") }
        },
    )
}
