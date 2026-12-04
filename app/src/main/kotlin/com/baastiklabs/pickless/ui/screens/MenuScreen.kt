package com.baastiklabs.pickless.ui.screens

import androidx.camera.core.ImageCapture
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.baastiklabs.pickless.camera.CameraView
import com.baastiklabs.pickless.camera.captureText
import com.baastiklabs.pickless.camera.rememberCameraPermission
import com.baastiklabs.pickless.core.analysis.Verdict
import com.baastiklabs.pickless.core.menu.MenuRating
import com.baastiklabs.pickless.core.menu.MenuReader
import com.baastiklabs.pickless.log.AppLog
import com.baastiklabs.pickless.ui.components.Hint
import com.baastiklabs.pickless.ui.components.InfoCard
import com.baastiklabs.pickless.ui.components.SectionTitle
import com.baastiklabs.pickless.ui.components.VerdictPill
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private enum class MenuMode { CAMERA, TYPING, RESULTS }

/**
 * Point the camera at a restaurant menu: each dish is rated from its name and description (and a
 * typical recipe when the words alone don't say), so the ones likely to hold avoid-list foods or a
 * lot of FODMAPs stand out. Several pages add up. Nothing leaves the phone.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun MenuScreen() {
    val c = LocalContainer.current
    val nav = LocalNav.current
    val ctx = LocalContext.current
    val scope = rememberUiScope()
    val (granted, ask) = rememberCameraPermission()
    val capture = remember { ImageCapture.Builder().setCaptureMode(ImageCapture.CAPTURE_MODE_MAXIMIZE_QUALITY).build() }
    var text by rememberSaveable { mutableStateOf("") }
    var mode by rememberSaveable { mutableStateOf(MenuMode.CAMERA) }
    var reading by remember { mutableStateOf(false) }
    var misread by remember { mutableStateOf(false) }
    var ratings by remember { mutableStateOf<List<MenuRating>?>(null) }
    var filter by rememberSaveable { mutableStateOf<Verdict?>(null) }
    var showUnplaced by rememberSaveable { mutableStateOf(false) }

    LaunchedEffect(text, mode) {
        if (mode != MenuMode.RESULTS) return@LaunchedEffect
        ratings = null
        ratings = runCatching {
            val dishes = withContext(Dispatchers.Default) { MenuReader.dishes(text) }
            c.repo.rateMenu(dishes)
        }.onFailure { AppLog.e("menu", "rating failed", it) }.getOrDefault(emptyList())
    }

    Page("Check a menu") {
        when (mode) {
            MenuMode.CAMERA -> item {
                if (!granted) {
                    Hint("Pickless reads the menu from a photo on your phone. Nothing is uploaded.", Modifier.padding(bottom = 8.dp))
                    Button(onClick = ask) { Text("Allow camera") }
                    TextButton(onClick = { mode = MenuMode.TYPING }) { Text("Type or paste the menu instead") }
                } else {
                    Box(Modifier.fillMaxWidth().aspectRatio(0.75f).clip(RoundedCornerShape(20.dp))) {
                        CameraView(Modifier.fillMaxSize(), null, capture)
                        if (reading) CircularProgressIndicator(Modifier.align(Alignment.Center))
                    }
                    Spacer(Modifier.height(10.dp))
                    Button(onClick = {
                        reading = true
                        misread = false
                        scope.launch {
                            val ocr = captureText(ctx, capture)
                            reading = false
                            if (ocr.isNullOrBlank()) { misread = true; return@launch }
                            text = if (text.isBlank()) ocr else text + "\n\n" + ocr
                            mode = MenuMode.RESULTS
                        }
                    }, modifier = Modifier.fillMaxWidth().height(52.dp), enabled = !reading) {
                        Icon(Icons.Filled.CameraAlt, null); Spacer(Modifier.width(8.dp)); Text(if (text.isBlank()) "Read the menu" else "Add this page")
                    }
                    if (misread) Hint("Couldn't read any text. Try closer, with more light, and hold still.", Modifier.padding(top = 8.dp))
                    Hint("One page or section at a time, flat and in good light. Nothing leaves your phone.", Modifier.padding(top = 8.dp))
                    Row {
                        TextButton(onClick = { mode = MenuMode.TYPING }) { Text("Type or paste it instead") }
                        if (text.isNotBlank()) TextButton(onClick = { mode = MenuMode.RESULTS }) { Text("Back to the dishes") }
                    }
                }
            }
            MenuMode.TYPING -> item {
                Hint("One dish per line. A description under a dish's name is fine; prices are ignored.", Modifier.padding(bottom = 8.dp))
                OutlinedTextField(text, { text = it }, label = { Text("Menu") }, modifier = Modifier.fillMaxWidth().height(300.dp))
                Spacer(Modifier.height(10.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = { mode = MenuMode.CAMERA }, modifier = Modifier.weight(1f)) { Text("Use the camera") }
                    Button(onClick = { mode = MenuMode.RESULTS }, enabled = text.isNotBlank(), modifier = Modifier.weight(1f)) { Text("Check the dishes") }
                }
            }
            MenuMode.RESULTS -> {
                val all = ratings
                if (all == null) {
                    item {
                        Row(Modifier.padding(vertical = 24.dp), verticalAlignment = Alignment.CenterVertically) {
                            CircularProgressIndicator(Modifier.padding(end = 12.dp))
                            Text("Reading the dishes…")
                        }
                    }
                } else {
                    val placed = all.filter { it.verdict != Verdict.UNKNOWN }
                    val unplaced = all.filter { it.verdict == Verdict.UNKNOWN }
                    item {
                        if (all.isEmpty()) {
                            Hint("No dishes found in that. Try a closer photo of one section, or fix the text.", Modifier.padding(vertical = 8.dp))
                        } else {
                            Text("${all.size} dish${if (all.size == 1) "" else "es"} read", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(bottom = 6.dp))
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                FilterChip(selected = filter == null, onClick = { filter = null }, label = { Text("All ${placed.size}") })
                                for ((v, label) in listOf(Verdict.GOOD to "Looks fine", Verdict.CAUTION to "Caution", Verdict.AVOID to "Avoid")) {
                                    val n = placed.count { it.verdict == v }
                                    FilterChip(selected = filter == v, onClick = { filter = if (filter == v) null else v }, label = { Text("$label $n") }, enabled = n > 0 || filter == v)
                                }
                            }
                            Hint(
                                "These go by the menu's words and typical recipes. Kitchens differ: ask about butter, cream, cheese, frying and spice, " +
                                    "or show your card.",
                                Modifier.padding(top = 6.dp),
                            )
                        }
                    }
                    items(placed.filter { filter == null || it.verdict == filter }, key = { "d${it.dish.name}" }) { r ->
                        DishRow(r) { r.ref?.let { nav.navigate("result/${enc(it)}") } }
                    }
                    if (unplaced.isNotEmpty() && filter == null) {
                        item {
                            SectionTitle("Couldn't place (${unplaced.size})") {
                                TextButton(onClick = { showUnplaced = !showUnplaced }) { Text(if (showUnplaced) "Hide" else "Show") }
                            }
                            if (!showUnplaced) Hint("Dishes (or misread lines) with no food Pickless knows in their name. Ask what's in them.")
                        }
                        if (showUnplaced) items(unplaced, key = { "u${it.dish.name}" }) { r -> DishRow(r) { r.ref?.let { nav.navigate("result/${enc(it)}") } } }
                    }
                    item {
                        Spacer(Modifier.height(12.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedButton(onClick = { mode = MenuMode.CAMERA }, modifier = Modifier.weight(1f)) { Text("Add a page") }
                            OutlinedButton(onClick = { mode = MenuMode.TYPING }, modifier = Modifier.weight(1f)) { Text("Fix the text") }
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedButton(onClick = { text = ""; filter = null; showUnplaced = false; mode = MenuMode.CAMERA }, modifier = Modifier.weight(1f)) { Text("New menu") }
                            Button(onClick = { nav.navigate("card") }, modifier = Modifier.weight(1f)) { Text("Show my card") }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun DishRow(r: MenuRating, onClick: () -> Unit) {
    InfoCard(onClick = if (r.ref != null) onClick else null, container = MaterialTheme.colorScheme.surfaceContainerLow, modifier = Modifier.padding(vertical = 4.dp)) {
        Row(verticalAlignment = Alignment.Top) {
            Column(Modifier.weight(1f)) {
                Text(r.dish.name, style = MaterialTheme.typography.titleSmall)
                if (r.dish.description.isNotBlank()) {
                    Text(r.dish.description, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
            }
            Spacer(Modifier.width(8.dp))
            VerdictPill(r.verdict)
        }
        if (r.reasons.isNotEmpty()) Text(r.reasons.take(2).joinToString(" · "), style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(top = 6.dp))
        r.basis?.let { Hint("Going by $it.", Modifier.padding(top = 4.dp)) }
    }
}
