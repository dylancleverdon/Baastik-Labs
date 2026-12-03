package com.baastiklabs.pickless

import com.baastiklabs.pickless.ui.screens.WhatsNew
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** The bundled release notes: readable, uniquely named, and shown once each. */
class WhatsNewTest {
    private val all = WhatsNew.parse(File("src/main/assets/whatsnew.txt").readText())

    @Test fun notesParseWithUniqueIds() {
        assertTrue(all.isNotEmpty())
        assertEquals(all.size, all.map { it.id }.toSet().size)
        all.forEach { n ->
            assertTrue("${n.id} has no items", n.items.isNotEmpty())
            n.items.forEach { assertTrue("too long for the card: $it", it.length <= 160) }
        }
    }

    @Test fun onlyNewerNotesAreShown() {
        assertTrue(WhatsNew.unseen(all, all.first().id).isEmpty())
        assertEquals(all.take(1), WhatsNew.unseen(all, "an-id-from-before-notes-existed"))
        val parsed = WhatsNew.parse("## b\nTwo\n# comment\n## a\nOne\n- Also one\n")
        assertEquals(listOf("b", "a"), parsed.map { it.id })
        assertEquals(listOf("One", "Also one"), parsed[1].items)
        assertEquals(parsed.take(1), WhatsNew.unseen(parsed, "a"))
    }
}
