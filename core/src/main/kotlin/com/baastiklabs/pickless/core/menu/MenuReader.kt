package com.baastiklabs.pickless.core.menu

import com.baastiklabs.pickless.core.text.TextNorm

/**
 * A dish read off a menu. [section] is the kind of dish its heading names ("salad" under "SALADS"),
 * which says what a bare name like "Caesar" is.
 */
data class MenuDish(val name: String, val description: String = "", val section: String? = null) {
    /** What the dish is: its name, plus the kind of dish when the name leaves it out. */
    val title: String get() = if (section != null && TextNorm.stems(name).none { it == TextNorm.stem(section) }) "$name $section" else name

    /** What to rate: the title, then the description. */
    val text: String get() = if (description.isBlank()) title else "$title, $description"
}

/**
 * Turns the text read from a photo of a menu into dishes: drops prices, calories and dot leaders,
 * notices section headings, and joins each dish name to the description under it.
 */
object MenuReader {
    fun dishes(text: String, limit: Int = 80): List<MenuDish> {
        val out = mutableListOf<MenuDish>()
        var section: String? = null
        var name: String? = null
        var description = StringBuilder()
        fun flush() {
            val n = name ?: return
            out += MenuDish(n, description.toString().trim().trimEnd(',', ';'), section)
            name = null
            description = StringBuilder()
        }
        for (raw in text.lines()) {
            val line = clean(raw)
            if (line.count { it.isLetter() } < 3 || isNoise(line)) continue
            when {
                isHeading(line) -> { flush(); section = kindOf(line) }
                isDescription(line) && name != null && description.length < 240 -> {
                    if (description.isNotEmpty()) description.append(if (description.endsWith(",")) " " else ", ")
                    description.append(line)
                }
                else -> { flush(); name = line }
            }
        }
        flush()
        return out.filter { it.name.length <= 90 }.distinctBy { TextNorm.normalize(it.name) }.take(limit)
    }

    /** Without prices, calories, dot leaders, diet markers and bullets. */
    fun clean(line: String): String {
        var s = line.replace('\t', ' ')
        s = s.replace(Regex("(?i)\\(?\\b\\d{2,4}\\s*-?\\s*(k?cal|calories)\\b\\)?"), " ")
        s = s.replace(Regex("\\$\\s?\\d+(?:[.,]\\d{1,2})?"), " ")
        s = s.replace(Regex("[.…·_]{2,}"), " ")
        s = s.replace(Regex("(?i)\\((?:v|vg|gf|df|n|veg|vegan|vegetarian|gluten[- ]free|spicy)\\)"), " ")
        s = s.replace(Regex("[*†‡•|]"), " ")
        // Prices at the end: "14", "12.95", "9 / 14".
        while (true) {
            val t = s.replace(Regex("(?:^|\\s)\\d{1,3}(?:[.,]\\d{1,2})?(?:\\s*/\\s*\\d{1,3}(?:[.,]\\d{1,2})?)?\\s*$"), "")
            if (t == s) break
            s = t
        }
        return s.replace(Regex("\\s+"), " ").trim().trimStart('-', '–', '—', '+', ' ').trim()
    }

    private fun isNoise(line: String): Boolean {
        val n = TextNorm.normalize(line)
        if (n.startsWith("add ") || n.startsWith("sub ") || n.startsWith("substitute") || n.startsWith("upgrade")) return true
        return noise.any { n.contains(it) } || Regex("\\d{3}[-. ]\\d{3}[-. ]\\d{4}").containsMatchIn(line) || line.contains("www.") || line.contains('@')
    }

    /** "SALADS", "Soups & Salads", "Small plates": a known heading word, nothing else but filler, and a plural or a menu-only word. */
    private fun isHeading(line: String): Boolean {
        val words = TextNorm.words(line)
        if (words.isEmpty() || words.size > 4) return false
        val core = words.filter { TextNorm.stem(it) in headingWords }
        if (core.isEmpty() || words.any { TextNorm.stem(it) !in headingWords && it !in headingFiller }) return false
        return core.any { (it.endsWith("s") && TextNorm.stem(it) != it) || it in alwaysHeadings } || words.size >= 3
    }

    /** The kind of dish a heading names, if it names one ("Burgers" -> burger). */
    private fun kindOf(heading: String): String? = TextNorm.words(heading).map(TextNorm::stem).lastOrNull { it in dishKinds }

    /** "romaine, parmesan, croutons" or "Served with fries": a list, a lowercase start, or mostly lowercase words. Dish names are capitalized. */
    private fun isDescription(line: String): Boolean {
        val n = TextNorm.normalize(line)
        if (line.first().isLowerCase() || line.count { it == ',' } >= 2 || descriptionStarts.any { n.startsWith(it) }) return true
        val words = line.split(' ').filter { w -> w.any { it.isLetter() } }
        val lower = words.drop(1).count { w -> w.first { it.isLetter() }.isLowerCase() }
        return words.size >= 4 && lower >= 0.6 * (words.size - 1)
    }

    private val headingWords = setOf(
        "appetizer", "starter", "salad", "soup", "sandwich", "burger", "entree", "main", "side", "dessert", "drink", "beverage", "cocktail",
        "beer", "wine", "breakfast", "brunch", "lunch", "dinner", "special", "kid", "pasta", "pizza", "taco", "bowl", "wrap", "wing", "sushi",
        "roll", "curry", "noodle", "burrito", "omelet", "omelette", "pancake", "waffle", "steak", "seafood", "grill", "handheld", "platter",
        "plate", "shareable", "snack", "bite", "favorite", "classic", "specialty", "combo", "extra", "sweet", "sip",
    ).map(TextNorm::stem).toSet()
    private val headingFiller = setOf("small", "the", "from", "our", "house", "and", "of", "a", "la", "carte", "menu", "s", "for", "to", "share", "more", "signature", "chef", "fresh", "hot", "cold", "light", "featured", "famous")
    private val alwaysHeadings = setOf("pasta", "pizza", "sushi", "seafood", "dessert", "breakfast", "brunch", "lunch", "dinner")
    private val dishKinds = setOf("salad", "soup", "sandwich", "burger", "pasta", "pizza", "taco", "bowl", "wrap", "wing", "sushi", "curry", "noodle", "burrito", "omelet", "pancake", "waffle", "steak").map(TextNorm::stem).toSet()
    private val descriptionStarts = listOf("with ", "served", "topped", "choice of", "comes with", "made with", "tossed", "drizzled", "finished with", "on a ", "in a ", "over ")
    private val noise = listOf(
        "consuming raw", "undercooked", "gratuity", "sales tax", "please inform", "allergies", "food allergy", "parties of", "split plate",
        "we are not responsible", "cash only", "credit card", "follow us", "hours", "open daily", "gift card",
    )
}
