package com.baastiklabs.pickless.core.menu

import com.baastiklabs.pickless.core.analysis.Analysis
import com.baastiklabs.pickless.core.analysis.Analyzer
import com.baastiklabs.pickless.core.analysis.HitLevel
import com.baastiklabs.pickless.core.analysis.Verdict
import com.baastiklabs.pickless.core.generic.GenericFoods
import com.baastiklabs.pickless.core.generic.IngredientMapper
import com.baastiklabs.pickless.core.kb.FoodEntry
import com.baastiklabs.pickless.core.kb.KnowledgeBase
import com.baastiklabs.pickless.core.text.TextNorm

/** A dish off a menu, rated. [ref] opens its details; [basis] says what the rating rests on when it isn't the dish's own words. */
data class MenuRating(val dish: MenuDish, val verdict: Verdict, val reasons: List<String>, val ref: String?, val basis: String?)

/**
 * Rates dishes off a menu. A dish Pickless knows by name (one of its foods or dishes is the whole
 * name) goes by its typical recipe plus what the description adds ("with fries"). Otherwise USDA's
 * recipe for a dish of that name fills in what menus leave unsaid ("shrimp scampi" means butter and
 * garlic), plus anything the words add that the recipe doesn't ("fried", "creamy"). Failing both,
 * the words alone.
 *
 * Rate a dish in two steps: guess from [textFor] (the app's guess adds what it has looked up
 * online), then [rate] with that guess.
 */
class MenuRater(
    private val kb: KnowledgeBase,
    private val analyzer: Analyzer,
    private val foods: GenericFoods,
    private val mapper: IngredientMapper,
) {
    /**
     * What to guess [dish] from: its title and description, less the description's items that its
     * known recipe already has ("Chicken marsala: mushrooms, marsala wine" holds its mushrooms once, not twice).
     */
    fun textFor(dish: MenuDish): String {
        val entry = known(dish.title) ?: return dish.text
        if (dish.description.isBlank()) return dish.title
        val recipe = kb.componentIds(entry) + entry.id
        val kept = dish.description.split(Regex(",|;|\\bwith\\b", RegexOption.IGNORE_CASE)).map { it.trim() }.filter { it.isNotEmpty() }
            .filterNot { item -> inRecipe(item, recipe) }
        return if (kept.isEmpty()) dish.title else dish.title + ", " + kept.joinToString(", ")
    }

    /** [guess] is the guess from [textFor]. */
    fun rate(dish: MenuDish, guess: Analysis?, ctx: Analyzer.Context): MenuRating {
        val usda = if (known(dish.title) != null) null else foods.dish(dish.title)
        if (usda != null) {
            val a = analyzer.analyzeGeneric(usda, mapper, ctx)
            val covered = a.findings.map { it.item.key }.toSet()
            val extra = guess?.findings.orEmpty().filter { it.item.key !in covered }
            val verdict = (listOf(a.verdict) + extra.map { if (it.level == HitLevel.AVOID) Verdict.AVOID else Verdict.CAUTION }).maxBy(::severity)
            return MenuRating(dish, verdict, a.verdictReasons + extra.map(Analyzer::reason), usda.ref, "USDA's recipe for ${usda.name.lowercase()}")
        }
        if (guess == null) return MenuRating(dish, Verdict.UNKNOWN, emptyList(), null, null)
        return MenuRating(dish, guess.verdict, guess.verdictReasons, "guess:${textFor(dish)}", null)
    }

    /** The food or dish that is the whole of [title] (menu words like "house" aside): "Fried calamari" is one, "Shrimp scampi" isn't. */
    fun known(title: String): FoodEntry? {
        val stems = TextNorm.words(title).filter { it !in GenericFoods.menuWords }.map(TextNorm::stem)
        if (stems.isEmpty()) return null
        return kb.matchAliases(stems).firstOrNull { it.start == 0 && it.end == stems.size }?.entry
    }

    /** Every word of [item] is a filler word or names something in [recipe]. */
    private fun inRecipe(item: String, recipe: Set<String>): Boolean {
        val words = TextNorm.words(item).filter { it !in GenericFoods.menuWords && it !in filler }
        if (words.isEmpty()) return true
        val stems = words.map(TextNorm::stem)
        val covered = BooleanArray(stems.size)
        for (m in kb.matchAliases(stems)) {
            if (recipe.any { kb.isRelated(m.entry.id, it) }) for (i in m.start until m.end) covered[i] = true
        }
        return covered.all { it }
    }

    private fun severity(v: Verdict) = when (v) { Verdict.AVOID -> 3; Verdict.CAUTION -> 2; Verdict.GOOD -> 1; Verdict.UNKNOWN -> 0 }

    private companion object {
        /** Words in a dish's description that aren't food and don't change it. */
        val filler = setOf("and", "or", "of", "a", "an", "in", "on", "side", "served", "topped", "choice", "your", "over", "bed", "sliced", "diced", "chopped", "fresh")
    }
}
