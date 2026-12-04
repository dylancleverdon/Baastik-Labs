package com.baastiklabs.pickless.core.generic

import com.baastiklabs.pickless.core.kb.KnowledgeBase
import com.baastiklabs.pickless.core.kb.Portion
import com.baastiklabs.pickless.core.text.TextNorm
import java.io.BufferedReader
import java.util.zip.GZIPInputStream

/** A USDA ingredient (SR Legacy or Foundation code). Sugars are grams per 100 g; null when not measured. */
class UsdaIngredient(
    val code: String,
    val description: String,
    val category: String,
    val fructose: Double?,
    val glucose: Double?,
    val lactose: Double?,
) {
    /** "Cheese, cheddar, sharp, sliced" -> "Cheese, cheddar": enough to recognize it in a list. */
    val shortName: String get() = description.split(", ").take(2).joinToString(", ")

    override fun toString(): String = "UsdaIngredient($code $description)"
}

/**
 * A food from USDA FoodData Central: an FNDDS food as Americans eat it (with its typical recipe) or
 * an SR Legacy single food. [recipe] is grams of each ingredient per 100 g of the food; an SR food is
 * its own single ingredient.
 */
class GenericFood(
    val id: String,
    val name: String,
    val category: String,
    val portions: List<Portion>,
    val recipe: List<Part>,
) {
    class Part(val ingredient: UsdaIngredient, val grams: Double)

    /** FNDDS foods are mixtures made from a recipe; SR foods are single foods. */
    val isRecipe: Boolean get() = id.startsWith("f")
    val ref: String get() = "usda:$id"

    internal var words: List<String> = emptyList()
    internal var stems: List<String> = emptyList()
    /** How many words the first comma-separated part of the name has (USDA puts the main noun there). */
    internal var headWords = 0
    /** How many words the first two parts have ("Pizza, cheese"): what the food is, before how it's made. */
    internal var coreWords = 0
    /** Names with a brand in capitals ("PIZZA HUT 14\" Cheese Pizza") rank below plain ones. */
    internal var branded = false

    override fun toString(): String = "GenericFood($id $name)"
}

/** The USDA food list bundled with Pickless (usda.txt.gz, built by tools/generic-foods). */
class GenericFoods(val foods: List<GenericFood>, val ingredients: Map<String, UsdaIngredient>) {
    private val byId = foods.associateBy { it.id }

    init {
        for (f in foods) {
            f.words = TextNorm.words(f.name)
            f.stems = f.words.map(TextNorm::stem)
            val parts = f.name.split(',')
            f.headWords = TextNorm.words(parts[0]).size
            f.coreWords = TextNorm.words(parts.take(2).joinToString(" ")).size
            f.branded = brand.findAll(f.name).any { it.value !in notBrands }
        }
    }

    operator fun get(id: String): GenericFood? = byId[id]

    /**
     * Foods whose name has every query word (whole words, or the start of one so typing works as you
     * go). Names that are just the query ("Pizza, cheese" for "cheese pizza") rank first, then words in
     * the main noun, whole-word matches and short names; recipes ("as eaten") rank a little above
     * single foods and plain names above branded ones. Same-named foods show once.
     */
    fun search(query: String, limit: Int = 20): List<GenericFood> {
        val q = TextNorm.words(query)
        if (q.isEmpty()) return emptyList()
        val qs = q.map(TextNorm::stem)
        val scored = ArrayList<Pair<GenericFood, Double>>()
        for (f in foods) score(f, q, qs)?.let { scored += f to it }
        return scored.sortedWith(compareByDescending<Pair<GenericFood, Double>> { it.second }.thenBy { it.first.name.length })
            .asSequence().map { it.first }.distinctBy { it.name.lowercase() }.take(limit).toList()
    }

    /**
     * The "as eaten" recipe that is this dish ("Tiramisu", "Chicken pot pie" is "Pot pie, chicken"):
     * every word of [name] besides menu words ("house", "classic") is in the food's name, which says
     * at most one thing more before its details, and not a thing that makes it another dish
     * ("Meatloaf sandwich" isn't meatloaf, "Gnocchi, cheese" isn't plain gnocchi). Null when nothing is that close.
     */
    fun dish(name: String): GenericFood? {
        val q = TextNorm.words(name).filter { it !in menuWords }
        if (q.isEmpty()) return null
        val qs = q.map(TextNorm::stem).toSet()
        return search(q.joinToString(" "), 10).firstOrNull { f ->
            if (!f.isRecipe || f.branded || !qs.all { it in f.stems }) return@firstOrNull false
            val extra = (0 until f.coreWords).filter { f.stems[it] !in qs && f.words[it] !in plainWords }
            extra.size <= 1 && extra.none { f.stems[it] in otherDish }
        }
    }

    private fun score(f: GenericFood, q: List<String>, qs: List<String>): Double? {
        var score = 0.0
        val hit = BooleanArray(f.words.size)
        for (i in q.indices) {
            val exact = f.stems.indexOf(qs[i])
            val at: Int
            val base: Double
            if (exact >= 0) { at = exact; base = 3.0 } else {
                // Only the last word can be half typed.
                val pre = if (i == q.lastIndex) f.words.indexOfFirst { it.startsWith(q[i]) } else -1
                if (pre >= 0) { at = pre; base = 1.4 } else {
                    val w = q[i]
                    val near = if (w.length >= 5) f.words.indexOfFirst { it.length >= 5 && KnowledgeBase.editDistance(it, w) <= 1 } else -1
                    if (near < 0) return null
                    at = near; base = 0.6
                }
            }
            hit[at] = true
            score += base * when {
                at < f.headWords -> 1.0
                at < f.coreWords -> 0.9
                else -> 0.65
            }
        }
        if (f.headWords == q.size && f.stems.take(f.headWords) == qs) score += 2.0
        val extraCore = (0 until f.coreWords).count { !hit[it] && f.words[it] !in plainWords }
        if (extraCore == 0 && (f.headWords until f.coreWords).any { hit[it] }) score += 2.0
        score -= extraCore * 0.4
        score -= (f.words.size - q.size).coerceAtLeast(0) * 0.12
        if (f.isRecipe) score += 0.4
        if (f.branded) score -= 1.2
        return score
    }

    companion object {
        private const val RESOURCE = "/pickless/usda.txt.gz"
        private val brand = Regex("\\b[A-Z][A-Z'&.-]{2,}\\b")
        private val notBrands = setOf("NFS", "BBQ", "USDA", "NS")
        /** How a food was prepared, which doesn't make a name less of a match. */
        private val plainWords = setOf("raw", "cooked", "plain", "fresh", "frozen", "canned", "dried", "nfs", "regular", "prepared", "unprepared", "whole")
        /** Words that make a food something else than the dish it's named after. */
        private val otherDish = setOf(
            "sandwich", "sub", "wrap", "burger", "pizza", "salad", "dressing", "sauce", "gravy", "dip", "spread", "filling", "topping",
            "mix", "baby", "cereal", "bar", "chip", "juice", "drink", "beverage", "flavored", "stick", "nugget", "cheese", "cream", "creamed",
            "chocolate", "sweetened",
        ).map(TextNorm::stem).toSet()
        /** Words menus add to a dish's name that don't say what it is. */
        internal val menuWords = setOf("house", "our", "classic", "signature", "homemade", "famous", "chef", "chefs", "special", "the", "with", "and", "traditional", "original", "fresh", "style")

        fun load(): GenericFoods {
            val stream = GenericFoods::class.java.getResourceAsStream(RESOURCE) ?: error("missing $RESOURCE")
            return GZIPInputStream(stream, 64 * 1024).bufferedReader().use(::parse)
        }

        fun parse(reader: BufferedReader): GenericFoods {
            val categories = HashMap<String, String>()
            val ingredients = LinkedHashMap<String, UsdaIngredient>()
            val foods = ArrayList<GenericFood>(11_000)
            reader.forEachLine { line ->
                if (line.isEmpty() || line.startsWith("#")) return@forEachLine
                val f = line.split('|')
                when (f[0]) {
                    "C" -> categories[f[1]] = f[2]
                    "L" -> ingredients[f[1]] = UsdaIngredient(f[1], f[2], categories[f[3]] ?: "", f[4].toDoubleOrNull(), f[5].toDoubleOrNull(), f[6].toDoubleOrNull())
                    "F" -> {
                        val id = f[1]
                        val recipe = if (f[5].isEmpty()) {
                            listOfNotNull(ingredients[id.drop(1)]?.let { GenericFood.Part(it, 100.0) })
                        } else f[5].split(';').mapNotNull { p ->
                            val c = p.indexOf(':')
                            val ing = ingredients[p.substring(0, c)] ?: return@mapNotNull null
                            GenericFood.Part(ing, p.substring(c + 1).toDouble())
                        }
                        if (recipe.isEmpty()) return@forEachLine
                        val name = f[2].ifEmpty { recipe.first().ingredient.description }
                        foods += GenericFood(id, name, categories[f[3]] ?: "", portions(f[4]), recipe)
                    }
                }
            }
            return GenericFoods(foods, ingredients)
        }

        /** "1 cup=244;2 tbsp=30;1 piece, NFS=97" -> cup 244, tbsp 15, piece 97 (always per one unit). */
        fun portions(field: String): List<Portion> {
            if (field.isEmpty()) return emptyList()
            val out = ArrayList<Portion>()
            for (p in field.split(';')) {
                val eq = p.lastIndexOf('=')
                if (eq <= 0) continue
                val grams = p.substring(eq + 1).toDoubleOrNull() ?: continue
                var label = p.substring(0, eq).trim().removeSuffix(", NFS").trim()
                if (label.startsWith("Guideline amount", ignoreCase = true) || label.contains("surface inch")) continue
                var amount = 1.0
                Regex("^(\\d+(?:\\.\\d+)?|\\d+/\\d+)\\s+(.+)$").find(label)?.let { m ->
                    val a = m.groupValues[1]
                    amount = if ('/' in a) a.substringBefore('/').toDouble() / a.substringAfter('/').toDouble() else a.toDouble()
                    label = m.groupValues[2]
                }
                if (amount <= 0 || label.isBlank()) continue
                out += Portion(label, grams / amount)
            }
            return out.distinctBy { it.name.lowercase() }
        }
    }
}
