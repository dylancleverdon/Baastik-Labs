package com.baastiklabs.pickless.core.generic

import com.baastiklabs.pickless.core.kb.FoodEntry
import com.baastiklabs.pickless.core.kb.KnowledgeBase
import com.baastiklabs.pickless.core.text.TextNorm
import java.util.concurrent.ConcurrentHashMap

/**
 * Matches a USDA ingredient ("Flour, wheat, all-purpose, enriched, bleached") to what Pickless knows
 * about it (wheat flour), so a USDA recipe can borrow the knowledge base's FODMAP thresholds and
 * avoid-list tags. Hand-checked matches for the most-used ingredients live in usda-map.txt; the rest
 * are matched by name.
 */
class IngredientMapper(
    private val kb: KnowledgeBase,
    private val overrides: Map<String, List<Pair<String, Double>>>,
    private val labels: Map<String, String> = emptyMap(),
) {
    enum class How(val certainty: Double) {
        /** Checked by hand (usda-map.txt). */
        CHECKED(1.0),
        /** The name is exactly something Pickless knows ("Onions, raw" is onion). */
        NAME(0.9),
        /** Part of the name matched; a fair guess. */
        PARTIAL(0.6),
        /** Only the kind of food is known (a cut of beef is beef). */
        CATEGORY(0.8),
        NONE(0.0),
    }

    /**
     * What the ingredient is made of in knowledge-base terms; shares add up to 1. Empty for [How.NONE].
     * [label] is a clearer name to show than USDA's, when usda-map.txt gives one.
     */
    class Match(val parts: List<Pair<FoodEntry, Double>>, val how: How, val label: String? = null) {
        val known: Boolean get() = how != How.NONE
        val main: FoodEntry? get() = parts.maxByOrNull { it.second }?.first
    }

    private val cache = ConcurrentHashMap<String, Match>()

    /**
     * What [ing] is in knowledge-base terms. [inRecipe] is true when it is one ingredient of a USDA
     * recipe: some USDA ingredients stand for a whole family there (any "vegetable oil" is recorded as
     * soybean oil), so usda-map.txt can treat them differently from the food itself.
     */
    fun map(ing: UsdaIngredient, inRecipe: Boolean = false): Match {
        val key = if (inRecipe && "~${ing.code}" in overrides) "~${ing.code}" else ing.code
        return cache.getOrPut(key) { compute(ing, key) }
    }

    private fun compute(ing: UsdaIngredient, key: String): Match {
        overrides[key]?.let { list ->
            val parts = list.mapNotNull { (id, w) -> kb[id]?.let { it to w } }
            return if (parts.isEmpty()) NONE else Match(parts, How.CHECKED, labels[key])
        }
        byName(ing.description)?.let { return it }
        byCategory(ing)?.let { return it }
        return NONE
    }

    private fun byName(description: String): Match? {
        val segs = description.replace(Regex("\\(.*?\\)"), " ").split(',').map { it.trim() }.filter { it.isNotEmpty() }
        if (segs.isEmpty()) return null
        val first = TextNorm.normalize(segs[0])
        val container = containers[first]
        val group = first in groupWords || container != null
        // The main noun: the first part after a group word ("Sauce, ready-to-serve, pepper" -> pepper).
        val head = if (group) (1 until segs.size).firstOrNull { meaningful(segs[it]) } ?: 0 else 0
        fun named(e: FoodEntry) = Match(listOf(e to 1.0), How.NAME)
        // USDA puts the noun first ("Flour, wheat"), so "wheat flour" is tried before the pieces.
        if (head > 0) whole("${segs[head]} ${segs[0]}")?.let { return named(it) }
        for (k in head + 1 until minOf(segs.size, head + 4)) {
            if (meaningful(segs[k])) whole("${segs[k]} ${segs[head]}")?.let { return named(it) }
        }
        whole(segs[head])?.let { e -> if (container == null || e.category in container.second) return named(e) }
        // "Gravy, chicken" is gravy and "Rolls, hamburger" is a bun: the group word is the food.
        container?.first?.let { id -> kb[id]?.let { return named(it) } }
        // Otherwise the longest name found inside the description, preferring the main noun's part.
        // Outside the main noun only a whole part or a name of two or more words counts, so
        // "Tortillas, ready-to-bake or -fry" isn't taken for fries.
        val ordered = (listOf(segs[head]) + segs.filterIndexed { i, _ -> i != head }).take(4)
        var best: Pair<FoodEntry, Int>? = null
        for ((i, seg) in ordered.withIndex()) {
            val stems = TextNorm.stems(seg)
            val core = stems.count { it !in filler }
            for (m in kb.matchAliases(stems)) {
                if (m.alias.length < 3 || TextNorm.normalize(m.alias) in weakAliases) continue
                val words = m.end - m.start
                if (i > 0 && words < 2 && words < core) continue
                val score = words * 10 - i * 4
                if (best == null || score > best.second) best = m.entry to score
            }
            if (i == 0 && best != null) break
        }
        return best?.let { Match(listOf(it.first to 1.0), How.PARTIAL) }
    }

    /** False for parts that only say how a food was prepared ("raw", "ready-to-serve"). */
    private fun meaningful(seg: String): Boolean = TextNorm.stems(seg).any { it !in filler }

    /** The knowledge-base entry whose name or alias is exactly [phrase] (ignoring words like "raw"). */
    private fun whole(phrase: String): FoodEntry? {
        val stems = TextNorm.stems(phrase).filter { it !in filler }
        if (stems.isEmpty()) return null
        val m = kb.matchAliases(stems)
        return m.singleOrNull()?.takeIf { it.start == 0 && it.end == stems.size }?.entry
    }

    private fun byCategory(ing: UsdaIngredient): Match? {
        val d = TextNorm.normalize(ing.description)
        val id = when (ing.category) {
            "Beef Products" -> "beef"
            "Pork Products" -> "pork"
            "Lamb, Veal, and Game Products" -> if (d.startsWith("veal")) "beef" else "lamb"
            "Poultry Products" -> if (d.contains("turkey")) "turkey" else "chicken"
            "Finfish and Shellfish Products" -> if (shellfishWords.any { d.contains(it) }) "shellfish" else "fish"
            else -> return null
        }
        val main = kb[id] ?: return null
        // Breaded or battered meat carries wheat.
        val coated = listOf("breaded", "batter", "flour").any { d.contains(it) }
        val flour = kb["wheat-flour"]
        return if (coated && flour != null) Match(listOf(main to 0.88, flour to 0.12), How.CATEGORY) else Match(listOf(main to 1.0), How.CATEGORY)
    }

    companion object {
        private const val RESOURCE = "/pickless/usda-map.txt"
        private val NONE = Match(emptyList(), How.NONE)

        /** First words that name a group rather than the food ("Spices, garlic powder"). */
        private val groupWords = setOf(
            "spices", "beverages", "beverage", "snacks", "snack", "crustaceans", "mollusks", "cereals", "cereals ready to eat",
            "candies", "fast foods", "fast food", "restaurant", "alcoholic beverage", "alcoholic beverages", "leavening agents",
            "frozen novelties", "toppings", "syrups", "sweeteners", "desserts", "dessert", "seeds", "nuts", "vegetables", "fruit",
            "formulated bar", "pie fillings", "babyfood", "infant formula", "game meat", "seasoning mix", "fat", "margarine like spread",
            "sauce", "soup", "dressing", "school lunch", "juice",
        )
        /**
         * Group words that are a food themselves: the fallback when the rest of the name doesn't say
         * more, and which kinds of food the rest of the name may name instead ("Salad dressing,
         * mayonnaise" is mayonnaise; "Gravy, chicken" is gravy, not chicken).
         */
        private val containers: Map<String, Pair<String?, Set<String>>> = mapOf(
            "bread" to ("bread-white" to setOf("grain")),
            "rolls" to ("bread-white" to setOf("grain")),
            "cookies" to ("cookies" to emptySet()),
            "cake" to ("cake" to emptySet()),
            "pie" to ("pie" to emptySet()),
            "puddings" to ("custard" to emptySet()),
            "gravy" to ("gravy" to emptySet()),
            "doughnuts" to ("donut" to emptySet()),
            "crackers" to ("crackers" to emptySet()),
            "egg" to ("eggs" to emptySet()),
            "oil" to ("oils" to setOf("fat")),
            "shortening" to ("vegetable-oil" to setOf("fat")),
            "salad dressing" to ("italian-dressing" to setOf("condiment")),
            "fish" to ("fish" to setOf("protein")),
            "sauce" to (null to setOf("condiment")),
            "soup" to (null to setOf("condiment", "dish")),
        )
        /** Words that don't change what an ingredient is. */
        private val filler = setOf(
            "raw", "cooked", "boiled", "baked", "roasted", "broiled", "grilled", "steamed", "drained", "canned", "frozen", "fresh",
            "dried", "dry", "plain", "salted", "unsalted", "enriched", "unenriched", "bleached", "unbleached", "commercially",
            "prepared", "unprepared", "regular", "fluid", "stick", "table", "solid", "solids", "liquid", "ready", "serve", "to", "heat",
            "eat", "drink", "commercial", "mature", "ripe", "whole", "kernel", "kernels", "pieces", "piece", "sliced", "chopped",
            "shredded", "grated", "ground", "mixed", "species", "all", "purpose", "type", "varieties", "variety", "nfs",
        ).map(TextNorm::stem).toSet()
        /** Alias matches too vague to trust on their own inside a longer name. */
        private val weakAliases = setOf("oil", "oils", "spices", "spice", "sauce", "seasoning", "flavor", "flavors", "natural flavors", "powder", "extract", "sugar free")
        private val shellfishWords = listOf("crustacean", "mollusk", "shrimp", "crab", "lobster", "clam", "oyster", "mussel", "scallop", "squid", "octopus", "crayfish", "conch", "whelk", "abalone")

        fun load(kb: KnowledgeBase): IngredientMapper {
            val text = IngredientMapper::class.java.getResourceAsStream(RESOURCE)?.bufferedReader()?.use { it.readText() } ?: ""
            return IngredientMapper(kb, parseOverrides(text), parseLabels(text))
        }

        /** The optional third field of usda-map.txt lines: what to call the ingredient. */
        fun parseLabels(text: String): Map<String, String> = text.lines().mapNotNull { raw ->
            val f = raw.substringBefore('#').split('|').map { it.trim() }
            if (f.size >= 3 && f[0].isNotEmpty() && f[2].isNotEmpty()) f[0] to f[2] else null
        }.toMap()

        /**
         * usda-map.txt lines: `code|kb-id` or `code|kb-id:0.7,kb-id:0.3`, an optional `|name to show`,
         * then an optional `# note`. A code written `~code` applies only inside a USDA recipe.
         */
        fun parseOverrides(text: String): Map<String, List<Pair<String, Double>>> {
            val out = LinkedHashMap<String, List<Pair<String, Double>>>()
            for (raw in text.lines()) {
                val line = raw.substringBefore('#').trim()
                if (line.isEmpty()) continue
                val (code, target) = line.split('|').map { it.trim() }.let { it[0] to it.getOrElse(1) { "" } }
                if (code.isEmpty() || target.isEmpty()) continue
                out[code] = target.split(',').map { t ->
                    val p = t.trim().split(':')
                    p[0].trim() to (p.getOrNull(1)?.trim()?.toDoubleOrNull() ?: 1.0)
                }.let { parts -> val sum = parts.sumOf { it.second }; parts.map { it.first to it.second / sum } }
            }
            return out
        }
    }
}
