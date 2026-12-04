package com.baastiklabs.pickless.ui.screens

import androidx.camera.core.ImageCapture
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.MenuBook
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.QrCodeScanner
import androidx.compose.material.icons.filled.Restaurant
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.ShoppingCart
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import com.baastiklabs.pickless.camera.Buzz
import com.baastiklabs.pickless.camera.CameraView
import com.baastiklabs.pickless.camera.barcodeAnalysis
import com.baastiklabs.pickless.camera.captureText
import com.baastiklabs.pickless.camera.ingredientsSection
import com.baastiklabs.pickless.camera.rememberCameraPermission
import com.baastiklabs.pickless.camera.vibrate
import com.baastiklabs.pickless.core.analysis.ProductInput
import com.baastiklabs.pickless.core.generic.GenericFood
import com.baastiklabs.pickless.core.analysis.Verdict
import com.baastiklabs.pickless.core.barcode.Gtin
import com.baastiklabs.pickless.core.kb.EntryKind
import com.baastiklabs.pickless.core.kb.SearchHit
import com.baastiklabs.pickless.data.CustomFoodEntity
import com.baastiklabs.pickless.data.RecentRef
import com.baastiklabs.pickless.net.Lookup
import com.baastiklabs.pickless.suggest.SuggestionBox
import com.baastiklabs.pickless.ui.components.Hint
import com.baastiklabs.pickless.ui.components.SectionTitle
import com.baastiklabs.pickless.ui.components.VerdictPill
import com.baastiklabs.pickless.ui.theme.Pal
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.UUID

/** What a search box finds: Pickless's foods and dishes, your meals, USDA's foods and (after a pause) products online. */
class FoodSearch(
    val query: String,
    val kbHits: List<SearchHit>,
    val mine: List<CustomFoodEntity>,
    val usda: List<GenericFood>,
    val online: List<ProductInput>,
    val searching: Boolean,
)

/** Searches as [query] changes: the knowledge base at once, USDA's list after a short pause, products online after a longer one. */
@Composable
fun rememberFoodSearch(query: String, custom: List<CustomFoodEntity>): FoodSearch {
    val c = LocalContainer.current
    var online by remember { mutableStateOf<List<ProductInput>>(emptyList()) }
    var searching by remember { mutableStateOf(false) }
    var usda by remember { mutableStateOf<List<GenericFood>>(emptyList()) }
    val q = query.trim()
    LaunchedEffect(q) {
        online = emptyList()
        if (q.length < 3) return@LaunchedEffect
        delay(650)
        searching = true
        online = runCatching { c.products.search(q) }.getOrDefault(emptyList())
        searching = false
    }
    val kbHits = remember(q) { if (q.isEmpty()) emptyList() else c.kb.search(q, 20) }
    LaunchedEffect(q) {
        if (q.length < 2) { usda = emptyList(); return@LaunchedEffect }
        delay(180)
        usda = runCatching { c.repo.searchGeneric(q, kbHits.map { it.entry.id }.toSet()) }.getOrDefault(emptyList())
    }
    LaunchedEffect(Unit) { runCatching { c.repo.generic() } } // read USDA's list while typing starts
    val mine = remember(q, custom) { if (q.isEmpty()) emptyList() else custom.filter { it.name.contains(q, ignoreCase = true) } }
    return FoodSearch(q, kbHits, mine, usda, online, searching)
}

/**
 * The search results, for a LazyColumn. [onPick] gets a ref ("food:…", "custom:…", "usda:…",
 * "guess:…") and a name; online products go to [onProduct] first (they're saved before use).
 */
fun LazyListScope.foodSearchResults(
    s: FoodSearch,
    usdaAll: Boolean,
    onShowAllUsda: () -> Unit,
    onPick: (ref: String, name: String) -> Unit,
    onProduct: (ProductInput) -> Unit,
) {
    if (s.kbHits.isNotEmpty()) item { SectionTitle("Foods & dishes") }
    items(s.kbHits, key = { "kb${it.entry.id}" }) { h ->
        Row1(h.entry.name, if (h.entry.kind == EntryKind.DISH) "Dish (typical recipe)" else h.entry.category.replace('-', ' ')) { onPick("food:${h.entry.id}", h.entry.name) }
    }
    if (s.mine.isNotEmpty()) item { SectionTitle("Your meals") }
    items(s.mine, key = { "m${it.id}" }) { cf -> Row1(cf.name, "Your meal") { onPick("custom:${cf.id}", cf.name) } }
    if (s.usda.isNotEmpty()) item { SectionTitle("More foods (USDA)") }
    items(if (usdaAll) s.usda else s.usda.take(6), key = { "u${it.id}" }) { f ->
        Row1(f.name, if (f.isRecipe) "As eaten · ${f.category.lowercase()}" else "USDA · ${f.category.lowercase()}") { onPick(f.ref, f.name) }
    }
    if (s.usda.size > 6 && !usdaAll) item {
        TextButton(onClick = onShowAllUsda) { Text("Show ${s.usda.size - 6} more") }
    }
    item {
        SectionTitle("Products") { if (s.searching) CircularProgressIndicator(Modifier.padding(4.dp).width(18.dp).height(18.dp), strokeWidth = 2.dp) }
        if (!s.searching && s.online.isEmpty() && s.query.length >= 3) Hint("No products found online (or you're offline).")
    }
    items(s.online, key = { "p${it.code ?: it.name}" }) { p -> Row1(p.name ?: "Product", listOfNotNull(p.brand, if (p.source == "usda") "US pack" else "Open Food Facts").joinToString(" · ")) { onProduct(p) } }
    item {
        SectionTitle("Not finding it?")
        OutlinedButton(onClick = { onPick("guess:${s.query}", s.query) }, modifier = Modifier.fillMaxWidth()) {
            Text("Use \"${s.query}\" as typed (educated guess)")
        }
    }
}

/** Saves a product found online so it can be checked and logged offline; returns its ref. */
suspend fun com.baastiklabs.pickless.Container.saveFound(p: ProductInput): String {
    val key = p.code?.let { Gtin.key(it) } ?: "name:${UUID.randomUUID()}"
    products.save(key, p.copy(code = key))
    return "product:$key"
}

/** The Check tab; with [at], "add a food to an earlier day" (results open with that time preset). */
@Composable
fun CheckScreen(at: Long? = null) {
    val c = LocalContainer.current
    val nav = LocalNav.current
    val scope = rememberUiScope()
    val atSuffix = at?.let { "?at=$it" } ?: ""
    fun open(ref: String) = nav.navigate("result/${enc(ref)}$atSuffix")
    var query by rememberSaveable { mutableStateOf("") }
    val prefs by c.settings.prefs.collectAsState(initial = null)
    val custom by c.db.custom().all().collectAsState(initial = emptyList())
    val favProducts by c.db.products().favorites().collectAsState(initial = emptyList())
    var recent by remember { mutableStateOf<List<RecentRef>>(emptyList()) }
    var usdaAll by rememberSaveable(query) { mutableStateOf(false) }
    var favNames by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    val search = rememberFoodSearch(query, custom)
    LaunchedEffect(Unit) { recent = c.db.food().recentRefs(12) }
    LaunchedEffect(prefs?.favorites) {
        favNames = (prefs?.favorites ?: emptySet()).filter { it.startsWith("usda:") }.associateWith { c.repo.genericName(it) ?: "A USDA food" }
    }

    LazyColumn(Modifier.statusBarsPadding().padding(horizontal = 16.dp)) {
        item {
            if (at == null) Text("Check a food", style = MaterialTheme.typography.headlineMedium, modifier = Modifier.padding(top = 18.dp, bottom = 10.dp))
            else Row(Modifier.padding(top = 8.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = { nav.popBackStack() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back") }
                Text("Add to ${java.time.Instant.ofEpochMilli(at).atZone(c.repo.zone).toLocalDate().format(java.time.format.DateTimeFormatter.ofPattern("EEE, MMM d"))}", style = MaterialTheme.typography.headlineSmall)
            }
            OutlinedTextField(
                value = query, onValueChange = { query = it }, modifier = Modifier.fillMaxWidth(), singleLine = true,
                placeholder = { Text("Type a food, dish or product") }, leadingIcon = { Icon(Icons.Filled.Search, null) },
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search), keyboardActions = KeyboardActions(onSearch = {}),
                shape = RoundedCornerShape(16.dp),
            )
            Spacer(Modifier.height(10.dp))
            if (at != null) Hint("Find what you had, then Log it. (Scanning works too: scan from Check and change the time when you log it.)")
            else {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilledTonalButton(onClick = { nav.navigate("scan?mode=product") }, modifier = Modifier.weight(1f)) { Icon(Icons.Filled.QrCodeScanner, null); Spacer(Modifier.width(6.dp)); Text("Scan") }
                    FilledTonalButton(onClick = { nav.navigate("label?code=&name=") }, modifier = Modifier.weight(1f)) { Icon(Icons.Filled.CameraAlt, null); Spacer(Modifier.width(6.dp)); Text("Label") }
                }
                Spacer(Modifier.height(6.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilledTonalButton(onClick = { nav.navigate("menu") }, modifier = Modifier.weight(1f)) { Icon(Icons.AutoMirrored.Filled.MenuBook, null); Spacer(Modifier.width(6.dp)); Text("Menu") }
                    FilledTonalButton(onClick = { nav.navigate("scan?mode=shopping") }, modifier = Modifier.weight(1f)) { Icon(Icons.Filled.ShoppingCart, null); Spacer(Modifier.width(6.dp)); Text("Shop") }
                }
            }
            TextButton(onClick = { nav.navigate("plate" + (at?.let { "?at=$it" } ?: "")) }) { Icon(Icons.Filled.Restaurant, null, Modifier.width(18.dp)); Spacer(Modifier.width(6.dp)); Text("Had several foods? Log them as one plate") }
        }
        if (query.isBlank()) {
            val favRefs = prefs?.favorites ?: emptySet()
            if (favRefs.isNotEmpty() || favProducts.isNotEmpty() || custom.isNotEmpty()) item { SectionTitle("Favorites & your meals") }
            items(custom.filter { it.favorite }, key = { "custom${it.id}" }) { cf -> Row1(cf.name, "Your meal") { open("custom:${cf.id}") } }
            items(favProducts, key = { "fp${it.key}" }) { p -> Row1(p.name, "Product", star = true) { open("product:${p.key}") } }
            items(favRefs.filter { it.startsWith("food:") }.toList(), key = { "ff$it" }) { ref -> Row1(c.kb[ref.removePrefix("food:")]?.name ?: ref, "Food", star = true) { open(ref) } }
            items(favRefs.filter { it.startsWith("usda:") }.toList(), key = { "fu$it" }) { ref -> Row1(favNames[ref] ?: "…", "Food (USDA)", star = true) { open(ref) } }
            if (recent.isNotEmpty()) item { SectionTitle("Recent") }
            items(recent, key = { "r${it.ref}" }) { r -> Row1(r.name, refKind(r.ref)) { open(r.ref) } }
            item { Hint("Tip: \"soy milk\" shows both kinds, because whole-bean and soy-protein soy milk score very differently.", Modifier.padding(top = 12.dp)) }
        } else {
            foodSearchResults(search, usdaAll, { usdaAll = true }, { ref, _ -> open(ref) }) { p -> scope.launch { open(c.saveFound(p)) } }
        }
        item { Spacer(Modifier.height(24.dp)) }
    }
}

fun refKind(ref: String) = when (ref.substringBefore(':')) { "product" -> "Product"; "custom" -> "Your meal"; "guess" -> "Typed"; "usda" -> "Food (USDA)"; else -> "Food" }

@Composable
fun Row1(title: String, subtitle: String, star: Boolean = false, onClick: () -> Unit) {
    ListItem(
        headlineContent = { Text(title) }, supportingContent = { Text(subtitle) },
        trailingContent = { if (star) Icon(Icons.Filled.Star, null, tint = MaterialTheme.colorScheme.secondary) },
        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
        modifier = Modifier.clip(RoundedCornerShape(12.dp)).clickable(onClick = onClick),
    )
}

/** Barcode scanning for one product, shopping mode, or the suggestion sheet's QR code. */
@Composable
fun ScanScreen(mode: String) {
    val c = LocalContainer.current
    val nav = LocalNav.current
    val msg = LocalMessages.current
    val ctx = LocalContext.current
    val scope = rememberUiScope()
    val (granted, ask) = rememberCameraPermission()
    var busy by remember { mutableStateOf(false) }
    var last by remember { mutableStateOf("") }
    var notFound by remember { mutableStateOf<String?>(null) }
    val shopping = remember { mutableStateListOf<Triple<String, String, Verdict>>() }
    val qr = mode == "qr"

    val analysis = remember {
        barcodeAnalysis(qr) { raw ->
            if (busy || raw == last) return@barcodeAnalysis
            last = raw
            busy = true
            scope.launch {
                try {
                    if (qr) {
                        if (SuggestionBox.validEndpoint(raw)) {
                            c.settings.setEndpoint(raw)
                            val ok = c.suggestions.test(raw)
                            vibrate(ctx, Buzz.GOOD)
                            msg.show(if (ok) "Connected to your suggestion sheet" else "Saved. The sheet didn't answer yet; suggestions will keep trying.")
                            com.baastiklabs.pickless.work.Jobs.sendSuggestions(ctx)
                            nav.popBackStack()
                        } else msg.show("That QR code isn't the suggestion sheet's link")
                        return@launch
                    }
                    when (val r = c.products.lookup(raw)) {
                        is Lookup.Found -> {
                            val a = c.repo.analyze("product:${r.product.key}")
                            val v = a?.verdict ?: Verdict.UNKNOWN
                            vibrate(ctx, when (v) { Verdict.AVOID -> Buzz.AVOID; Verdict.GOOD -> Buzz.GOOD; else -> Buzz.CAUTION })
                            if (mode == "shopping") shopping.add(0, Triple(r.product.key, r.product.name, v))
                            else nav.navigate("result/${enc("product:${r.product.key}")}") { popUpTo("scan?mode={mode}") { inclusive = true } }
                        }
                        is Lookup.NotFound -> { vibrate(ctx, Buzz.CAUTION); notFound = r.key }
                        Lookup.Invalid -> {}
                    }
                } finally {
                    delay(if (mode == "shopping") 1200 else 400)
                    busy = false
                    if (mode == "shopping") last = ""
                }
            }
        }
    }
    Page(when (mode) { "shopping" -> "Shopping mode"; "qr" -> "Scan the sheet's QR code"; else -> "Scan a barcode" }) {
        item {
            if (!granted) {
                Column(Modifier.fillMaxWidth().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("Pickless needs the camera to read barcodes.")
                    Button(onClick = ask) { Text("Allow camera") }
                }
            } else {
                Box(Modifier.fillMaxWidth().aspectRatio(if (mode == "shopping") 1.6f else 0.9f).clip(RoundedCornerShape(20.dp))) {
                    CameraView(Modifier.fillMaxSize(), analysis, null)
                    Box(Modifier.align(Alignment.Center).fillMaxWidth(0.75f).height(2.dp).background(MaterialTheme.colorScheme.primary.copy(alpha = 0.8f)))
                    if (busy && mode != "shopping") CircularProgressIndicator(Modifier.align(Alignment.Center))
                }
                Hint(
                    when (mode) {
                        "shopping" -> "Keep scanning: one buzz is fine, two buzzes is caution, one long buzz is avoid."
                        "qr" -> "Open the sheet's script link on your computer: it shows a QR code. Point the camera at it."
                        else -> "Hold the barcode inside the frame. Works offline for anything you've scanned before."
                    },
                    Modifier.padding(top = 10.dp),
                )
            }
        }
        if (mode == "shopping") {
            items(shopping, key = { it.first + it.second.hashCode() }) { (key, name, v) ->
                val (fg, bg) = Pal.verdict(v)
                Row(Modifier.fillMaxWidth().padding(top = 8.dp).clip(RoundedCornerShape(14.dp)).background(bg).padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(name, color = MaterialTheme.colorScheme.onSurface, modifier = Modifier.weight(1f))
                    VerdictPill(v)
                    TextButton(onClick = { nav.navigate("result/${enc("product:$key")}") }) { Text("Details", color = fg) }
                }
            }
        }
    }
    notFound?.let { key ->
        AlertDialog(
            onDismissRequest = { notFound = null; last = "" },
            title = { Text("Not in the databases yet") },
            text = { Text("Snap the ingredients label and Pickless will read it and remember this barcode.") },
            confirmButton = { TextButton(onClick = { notFound = null; nav.navigate("label?code=${enc(key)}&name=") }) { Text("Snap the label") } },
            dismissButton = { TextButton(onClick = { notFound = null; last = "" }) { Text("Keep scanning") } },
        )
    }
}

/** Photograph an ingredients list; Pickless reads it on the phone and checks it. */
@Composable
fun LabelScreen(code: String?, name: String?) {
    val c = LocalContainer.current
    val nav = LocalNav.current
    val ctx = LocalContext.current
    val scope = rememberUiScope()
    val (granted, ask) = rememberCameraPermission()
    val capture = remember { ImageCapture.Builder().setCaptureMode(ImageCapture.CAPTURE_MODE_MAXIMIZE_QUALITY).build() }
    var text by rememberSaveable { mutableStateOf("") }
    var productName by rememberSaveable { mutableStateOf(name ?: "") }
    var reading by remember { mutableStateOf(false) }
    var showCamera by rememberSaveable { mutableStateOf(true) }
    Page("Snap the label") {
        item {
            if (showCamera) {
                if (!granted) Button(onClick = ask) { Text("Allow camera") } else {
                    Box(Modifier.fillMaxWidth().aspectRatio(0.8f).clip(RoundedCornerShape(20.dp))) {
                        CameraView(Modifier.fillMaxSize(), null, capture)
                        if (reading) CircularProgressIndicator(Modifier.align(Alignment.Center))
                    }
                    Spacer(Modifier.height(10.dp))
                    Button(onClick = {
                        reading = true
                        scope.launch {
                            val ocr = captureText(ctx, capture)
                            reading = false
                            if (ocr != null) { text = ingredientsSection(ocr); showCamera = false }
                        }
                    }, modifier = Modifier.fillMaxWidth(), enabled = !reading) { Icon(Icons.Filled.CameraAlt, null); Spacer(Modifier.width(8.dp)); Text("Read the ingredients") }
                    Hint("Fill the frame with the ingredients list, in good light. Nothing leaves your phone.", Modifier.padding(top = 8.dp))
                    TextButton(onClick = { showCamera = false }) { Text("Type it instead") }
                }
            } else {
                OutlinedTextField(productName, { productName = it }, label = { Text("Product name") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
                Spacer(Modifier.height(8.dp))
                OutlinedTextField(text, { text = it }, label = { Text("Ingredients (fix any misread words)") }, modifier = Modifier.fillMaxWidth().height(260.dp))
                Spacer(Modifier.height(10.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = { showCamera = true }, modifier = Modifier.weight(1f)) { Text("Retake") }
                    Button(onClick = {
                        scope.launch {
                            val key = code?.let { Gtin.key(it) } ?: "label:${UUID.randomUUID()}"
                            c.products.save(key, ProductInput(code = key, name = productName.ifBlank { "Label photo" }, ingredientsText = text, source = "label"))
                            nav.navigate("result/${enc("product:$key")}") { popUpTo("label?code={code}&name={name}") { inclusive = true } }
                        }
                    }, modifier = Modifier.weight(1f), enabled = text.isNotBlank()) { Text("Check it") }
                }
            }
        }
    }
}
