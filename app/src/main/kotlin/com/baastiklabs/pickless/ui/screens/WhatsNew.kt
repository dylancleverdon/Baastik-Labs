package com.baastiklabs.pickless.ui.screens

import android.content.Context
import androidx.compose.foundation.layout.Row
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import com.baastiklabs.pickless.BuildConfig
import com.baastiklabs.pickless.ui.components.InfoCard
import kotlinx.coroutines.launch

/** Release notes bundled with the app (assets/whatsnew.txt), newest first. */
object WhatsNew {
    data class Notes(val id: String, val items: List<String>)

    fun parse(text: String): List<Notes> {
        val out = mutableListOf<Notes>()
        var id: String? = null
        val items = mutableListOf<String>()
        fun flush() { id?.let { if (items.isNotEmpty()) out += Notes(it, items.toList()) }; items.clear() }
        for (raw in text.lines()) {
            val line = raw.trim()
            when {
                line.startsWith("## ") -> { flush(); id = line.removePrefix("## ").trim() }
                line.isEmpty() || line.startsWith("#") -> {}
                id != null -> items += line.removePrefix("- ").trim()
            }
        }
        flush()
        return out
    }

    fun load(context: Context): List<Notes> = runCatching { context.assets.open("whatsnew.txt").bufferedReader().use { parse(it.readText()) } }.getOrDefault(emptyList())

    /** Notes newer than [seen]; only the newest when [seen] is unknown (e.g. it predates the notes). */
    fun unseen(all: List<Notes>, seen: String): List<Notes> {
        if (all.isEmpty() || all.first().id == seen) return emptyList()
        val i = all.indexOfFirst { it.id == seen }
        return if (i < 0) all.take(1) else all.take(i)
    }
}

/** "Updated to 0.1.N: what's new", shown once on Today after an update. */
@Composable
fun WhatsNewCard() {
    val c = LocalContainer.current
    val prefs = LocalPrefs.current
    val ctx = LocalContext.current
    val all = remember { WhatsNew.load(ctx) }
    val fresh = WhatsNew.unseen(all, prefs.notesSeen).take(3)
    if (fresh.isEmpty()) return
    InfoCard(container = MaterialTheme.colorScheme.secondaryContainer) {
        Text("Updated to ${BuildConfig.VERSION_NAME}: what's new", style = MaterialTheme.typography.titleMedium)
        fresh.flatMap { it.items }.take(8).forEach { Text("• $it", style = MaterialTheme.typography.bodyMedium) }
        Row(Modifier, verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = { c.scope.launch { c.settings.setNotesSeen(all.first().id) } }) { Text("Got it") }
        }
    }
}
