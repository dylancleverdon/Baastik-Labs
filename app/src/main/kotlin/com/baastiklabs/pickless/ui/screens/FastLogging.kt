package com.baastiklabs.pickless.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.baastiklabs.pickless.core.analysis.Analysis
import com.baastiklabs.pickless.core.fodmap.FodmapScore
import com.baastiklabs.pickless.core.habits.UsualFood
import com.baastiklabs.pickless.core.habits.Usuals
import com.baastiklabs.pickless.data.FoodLogEntity
import com.baastiklabs.pickless.data.RecentRef
import com.baastiklabs.pickless.ui.components.ChoiceRow
import com.baastiklabs.pickless.ui.components.Hint
import com.baastiklabs.pickless.ui.components.InfoCard
import com.baastiklabs.pickless.ui.components.SectionTitle
import com.baastiklabs.pickless.ui.components.TimeField
import com.baastiklabs.pickless.ui.components.VerdictPill
import com.baastiklabs.pickless.ui.theme.Pal
import com.baastiklabs.pickless.work.Jobs
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.format.DateTimeFormatter

fun mealPlural(meal: String) = if (meal == "lunch") "lunches" else "${meal}s"

/** A food to put on the plate builder: what it is and how much. */
data class PlateFood(val ref: String, val name: String, val grams: Double, val portionLabel: String)

/** Plate contents as text (one food per line: ref, grams, portion, name; tab-separated), for a route or saved state. */
fun plateText(foods: List<PlateFood>): String = foods.joinToString("\n") { f ->
    listOf(f.ref, f.grams.toString(), f.portionLabel, f.name).joinToString("\t") { it.replace('\t', ' ').replace('\n', ' ') }
}

fun parsePlate(text: String): List<PlateFood> = text.lines().mapNotNull { line ->
    val f = line.split('\t')
    if (f.size < 4 || f[0].isBlank()) null else PlateFood(f[0], f[3], f[1].toDoubleOrNull() ?: -1.0, f[2])
}

fun plateRoute(foods: List<PlateFood>, at: Long? = null): String =
    "plate?items=${enc(plateText(foods))}" + (at?.let { "&at=$it" } ?: "")

private fun UsualFood.toPlate() = PlateFood(ref, name, grams, portionLabel)

/**
 * On Today: "Your usual breakfast?" with one tap to log it all, and the foods you have most often
 * (at your usual amount). Everything it logs can be undone from the message that follows.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun UsualCard(u: Usuals) {
    val c = LocalContainer.current
    val nav = LocalNav.current
    val msg = LocalMessages.current
    val ctx = LocalContext.current
    val scope = rememberUiScope()
    var busy by remember { mutableStateOf(false) }
    fun log(foods: List<UsualFood>, what: String) {
        if (busy) return
        busy = true
        scope.launch {
            val now = System.currentTimeMillis()
            val logged = foods.mapNotNull { runCatching { c.repo.logAgain(it, now, u.meal) }.getOrNull() }
            busy = false
            if (logged.isEmpty()) { msg.show("Couldn't log that here. Find it on Check instead."); return@launch }
            c.insights.refreshSoon()
            val p = c.settings.current()
            if (p.nudges) Jobs.nudgeAfterMeal(ctx, u.meal, p.nudgeHours)
            msg.undo("Logged $what") { logged.forEach { c.db.food().delete(it) }; c.insights.refreshSoon() }
        }
    }
    InfoCard(container = MaterialTheme.colorScheme.secondaryContainer) {
        u.usualMeal?.let { m ->
            Text("Your usual ${m.meal}?", style = MaterialTheme.typography.titleMedium)
            Text(m.foods.joinToString(" · ") { "${it.name} (${it.portionLabel})" }, style = MaterialTheme.typography.bodyMedium)
            Hint("You had this at ${m.times} of your last ${m.outOf} ${mealPlural(m.meal)}.")
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = { log(m.foods, "your usual ${m.meal}") }, enabled = !busy, modifier = Modifier.weight(1f)) { Text("Log it") }
                OutlinedButton(onClick = { nav.navigate(plateRoute(m.foods.map { it.toPlate() })) }, enabled = !busy, modifier = Modifier.weight(1f)) { Text("Change") }
            }
        }
        if (u.foods.isNotEmpty()) {
            if (u.usualMeal != null) Spacer(Modifier.height(10.dp))
            Text(if (u.usualMeal == null) "Quick add" else "Or just one", style = MaterialTheme.typography.titleSmall)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                u.foods.take(6).forEach { f ->
                    AssistChip(
                        onClick = { log(listOf(f), "${f.name} (${f.portionLabel})") }, enabled = !busy,
                        label = { Text("+ ${f.name}", maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 180.dp)) },
                    )
                }
            }
            Hint("One tap logs your usual amount, now. Undo is in the message that follows.")
        }
    }
}

/** One food on the plate. Its amount starts at the food's own serving unless the plate was prefilled. */
private class PlateItem(val id: Int, val ref: String, val name: String, grams: Double, label: String) {
    var grams by mutableStateOf(grams)
    var label by mutableStateOf(label)
    var analysis by mutableStateOf<Analysis?>(null)
    var failed by mutableStateOf(false)
}

/**
 * Log several foods as one meal: one time, one meal name, and the plate's FODMAPs added up (they
 * stack). [preset] prefills it (from "Change" on the usual-meal card or "Had more with it?").
 */
@Composable
fun PlateScreen(at: Long?, preset: String?) {
    val c = LocalContainer.current
    val nav = LocalNav.current
    val msg = LocalMessages.current
    val ctx = LocalContext.current
    val scope = rememberUiScope()
    val prefs = LocalPrefs.current
    // What's on the plate survives rotation and the app being closed in the background, as text;
    // the ratings are redone from it.
    var saved by rememberSaveable { mutableStateOf(preset ?: "") }
    val plate = remember { mutableStateListOf<PlateItem>() }
    var nextId by remember { mutableStateOf(0) }
    var query by rememberSaveable { mutableStateOf("") }
    var usdaAll by rememberSaveable(query) { mutableStateOf(false) }
    var time by rememberSaveable { mutableStateOf(at ?: System.currentTimeMillis()) }
    var meal by rememberSaveable { mutableStateOf(mealFor(Instant.ofEpochMilli(at ?: System.currentTimeMillis()).atZone(c.repo.zone).hour)) }
    var recent by remember { mutableStateOf<List<RecentRef>>(emptyList()) }
    var logging by remember { mutableStateOf(false) }
    val custom by c.db.custom().all().collectAsState(initial = emptyList())
    val search = rememberFoodSearch(query, custom)

    fun save() { saved = plateText(plate.map { PlateFood(it.ref, it.name, it.grams, it.label) }) }
    fun add(f: PlateFood) {
        val item = PlateItem(nextId++, f.ref, f.name, f.grams, f.portionLabel)
        plate += item
        save()
        scope.launch {
            val a = runCatching { c.repo.analyze(f.ref) }.getOrNull()
            item.analysis = a
            item.failed = a == null
            if (a != null && item.grams <= 0) { item.grams = a.portion.grams; item.label = portionName(a.portion) }
            save()
        }
    }
    LaunchedEffect(Unit) {
        if (plate.isEmpty()) parsePlate(saved).forEach { add(it) }
        recent = c.db.food().recentRefs(12)
    }

    val ready = plate.filter { it.analysis != null && it.grams > 0 }
    val waiting = plate.any { it.analysis == null && !it.failed }
    val stack = if (ready.size < 2) null else c.repo.analyzer.meal(ready.map { it.analysis!!.profile to it.grams }, prefs.tolerance)
    val count = "${ready.size} food${if (ready.size == 1) "" else "s"}"

    Page("Log a plate", bottom = {
        Surface(tonalElevation = 3.dp) {
            Button(
                enabled = ready.isNotEmpty() && !waiting && !logging,
                onClick = {
                    logging = true
                    scope.launch {
                        val logged: List<FoodLogEntity> = ready.mapNotNull { item ->
                            runCatching {
                                c.db.food().byId(c.repo.logFood(item.ref, item.analysis!!, item.grams, item.label.ifBlank { fmtG(item.grams) }, time, meal))
                            }.getOrNull()
                        }
                        if (logged.isEmpty()) { logging = false; msg.show("Couldn't log those. Try again, or log them one at a time from Check."); return@launch }
                        c.insights.refreshSoon()
                        if (prefs.nudges && System.currentTimeMillis() - time < 60 * 60_000L) Jobs.nudgeAfterMeal(ctx, meal, prefs.nudgeHours)
                        msg.undo("Logged ${logged.size} food${if (logged.size == 1) "" else "s"} as $meal") { logged.forEach { c.db.food().delete(it) }; c.insights.refreshSoon() }
                        // Back to where logging started: the day being filled in, or Today.
                        val home = nav.popBackStack("add/{at}", inclusive = true)
                        if (!home) nav.popBackStack("today", inclusive = false).let { ok -> if (!ok) nav.navigate("today") }
                    }
                },
                modifier = Modifier.fillMaxWidth().navigationBarsPadding().padding(12.dp).height(52.dp),
            ) { Text(if (ready.isEmpty()) "Add foods to log" else "Log $count as $meal") }
        }
    }) {
        item {
            val day = Instant.ofEpochMilli(time).atZone(c.repo.zone).toLocalDate()
            val text = if (day.toEpochDay() != c.repo.today()) "Adding to ${day.format(DateTimeFormatter.ofPattern("EEEE, MMM d"))}. " else ""
            Hint("${text}Everything you had, in one go: one time, one meal. FODMAPs add up across a plate, so the plate's total is the one to watch.", Modifier.padding(bottom = 8.dp))
        }
        if (plate.isEmpty()) item { Hint("Nothing on the plate yet. Search below to add foods.", Modifier.padding(vertical = 8.dp)) }
        items(plate.toList(), key = { "i${it.id}" }) { item -> PlateRow(item, onChange = { save() }) { plate.remove(item); save() } }
        stack?.let { s ->
            item {
                val lvl = FodmapScore.level(s.score)
                InfoCard(container = Pal.fodmap(lvl).second, modifier = Modifier.padding(top = 8.dp)) {
                    Text("This plate: FODMAP ${"%.1f".format(s.score)} (${lvl.label.lowercase()})", style = MaterialTheme.typography.titleSmall)
                    if (s.stacked) Text("Each food is fine alone, but together they stack up${s.loads.maxByOrNull { it.score }?.let { " in ${it.group.label.lowercase()}" } ?: ""}.", style = MaterialTheme.typography.bodyMedium)
                }
            }
        }
        item {
            SectionTitle("When")
            TimeField(time, { time = it; meal = mealFor(Instant.ofEpochMilli(it).atZone(c.repo.zone).hour) })
            Spacer(Modifier.height(8.dp))
            ChoiceRow(listOf("breakfast", "lunch", "dinner", "snack", "drink").map { it to it.replaceFirstChar { ch -> ch.uppercase() } }, meal, { meal = it })
            SectionTitle("Add a food")
            OutlinedTextField(
                value = query, onValueChange = { query = it }, modifier = Modifier.fillMaxWidth(), singleLine = true,
                placeholder = { Text("Type a food, dish or product") }, leadingIcon = { Icon(Icons.Filled.Search, null) },
                shape = RoundedCornerShape(16.dp),
            )
        }
        if (query.isBlank()) {
            val onPlate = plate.map { it.ref }.toSet()
            val options = recent.filter { it.ref !in onPlate }
            if (options.isNotEmpty()) item { SectionTitle("Recent") }
            items(options, key = { "r${it.ref}" }) { r -> Row1(r.name, refKind(r.ref)) { add(PlateFood(r.ref, r.name, -1.0, "")) } }
        } else {
            foodSearchResults(search, usdaAll, { usdaAll = true }, { ref, name -> add(PlateFood(ref, name, -1.0, "")); query = "" }) { p ->
                scope.launch { add(PlateFood(c.saveFound(p), p.name ?: "Product", -1.0, "")); query = "" }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PlateRow(item: PlateItem, onChange: () -> Unit, onRemove: () -> Unit) {
    val a = item.analysis
    InfoCard(container = MaterialTheme.colorScheme.surfaceContainerLow, modifier = Modifier.padding(vertical = 4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(a?.title ?: item.name, style = MaterialTheme.typography.bodyLarge, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Hint(
                    when {
                        item.failed -> "Pickless couldn't read this one, so it won't be logged."
                        item.grams > 0 -> if (item.label.isBlank() || item.label == fmtG(item.grams)) fmtG(item.grams) else "${item.label} · ${fmtG(item.grams)}"
                        else -> "Rating it…"
                    },
                )
            }
            when {
                a != null -> VerdictPill(a.verdict)
                !item.failed -> CircularProgressIndicator(Modifier.padding(4.dp).size(18.dp), strokeWidth = 2.dp)
            }
            IconButton(onClick = onRemove) { Icon(Icons.Filled.Close, "Remove ${item.name}") }
        }
        if (a != null) {
            var gramsText by remember(item) { mutableStateOf(fmtG(item.grams).removeSuffix(" g")) }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.Center) {
                val p = a.portion
                val unit = portionName(p).removePrefix("1 ")
                for (mult in listOf(0.5, 1.0, 1.5, 2.0)) {
                    if (p.name == "100 g" && mult != 1.0) continue
                    val g = p.grams * mult
                    val plural = if (mult > 1.0 && !unit.endsWith("s") && unit != "whole") unit + "s" else unit
                    val label = if (mult == 1.0) portionName(p) else "${if (mult == 0.5) "½" else if (mult == 1.5) "1½" else "2"} $plural"
                    FilterChip(
                        selected = kotlin.math.abs(g - item.grams) < 0.5,
                        onClick = { item.grams = g; item.label = label; gramsText = fmtG(g).removeSuffix(" g"); onChange() },
                        label = { Text(label) },
                    )
                }
                OutlinedTextField(
                    gramsText,
                    { t ->
                        gramsText = t.filter { ch -> ch.isDigit() || ch == '.' }
                        gramsText.toDoubleOrNull()?.takeIf { it > 0 }?.let { item.grams = it; item.label = fmtG(it); onChange() }
                    },
                    label = { Text("Grams") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    modifier = Modifier.widthIn(max = 110.dp),
                )
            }
        }
    }
}
