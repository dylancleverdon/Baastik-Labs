package com.baastiklabs.pickless.core

import com.baastiklabs.pickless.core.analysis.Analysis
import com.baastiklabs.pickless.core.analysis.Analyzer
import com.baastiklabs.pickless.core.analysis.Analyzer.Companion.EXCESS_FRUCTOSE_CUTOFF_G
import com.baastiklabs.pickless.core.analysis.Analyzer.Companion.LACTOSE_CUTOFF_G
import com.baastiklabs.pickless.core.analysis.FodmapSource
import com.baastiklabs.pickless.core.analysis.HitLevel
import com.baastiklabs.pickless.core.analysis.Verdict
import com.baastiklabs.pickless.core.fodmap.FodmapGroup
import com.baastiklabs.pickless.core.fodmap.FodmapLevel
import com.baastiklabs.pickless.core.generic.GenericFood
import com.baastiklabs.pickless.core.generic.GenericFoods
import com.baastiklabs.pickless.core.generic.IngredientMapper
import com.baastiklabs.pickless.core.generic.UsdaIngredient
import com.baastiklabs.pickless.core.kb.AvoidItem
import com.baastiklabs.pickless.core.kb.Categories
import com.baastiklabs.pickless.core.kb.KnowledgeBase
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class GenericFoodsTest {
    private companion object {
        // Loading 10,000 foods takes a moment: share them across the tests.
        val kb = KnowledgeBase.load()
        val foods = GenericFoods.load()
        val mapper = IngredientMapper.load(kb)
    }

    private val analyzer = Analyzer(kb)
    private val ctx = Analyzer.Context(Categories.defaultAvoidList.map { AvoidItem.ofCategory(it) })

    private fun named(name: String): GenericFood = foods.foods.firstOrNull { it.name == name } ?: error("no USDA food named \"$name\"")
    private fun analyze(name: String): Analysis = analyzer.analyzeGeneric(named(name), mapper, ctx)
    private fun level(a: Analysis, cat: String) = a.findings.firstOrNull { it.item.categoryId == cat }?.level

    @Test fun loadsTheWholeList() {
        assertTrue(foods.foods.size > 10_000, "${foods.foods.size} foods")
        assertTrue(foods.foods.count { it.isRecipe } > 5_000)
        assertEquals(foods.foods.size, foods.foods.map { it.id }.toSet().size, "ids are unique")
        assertTrue(foods.foods.all { it.recipe.isNotEmpty() && it.name.isNotBlank() })
        for (f in foods.foods.filter { it.isRecipe }) {
            val total = f.recipe.sumOf { it.grams }
            assertTrue(total in 95.0..101.0, "${f.name}: recipe adds up to $total g per 100 g")
        }
        assertEquals("usda:f63101000", named("Apple, raw").ref)
    }

    @Test fun mostOfEveryRecipeIsRecognized() {
        var known = 0.0
        var byName = 0.0
        var total = 0.0
        for (f in foods.foods.filter { it.isRecipe }) for (p in f.recipe) {
            if (p.ingredient.description.startsWith("Water")) continue
            val m = mapper.map(p.ingredient, inRecipe = true)
            total += p.grams
            if (m.known) known += p.grams
            if (m.how == IngredientMapper.How.NAME || m.how == IngredientMapper.How.CHECKED) byName += p.grams
        }
        assertTrue(known / total > 0.96, "recognized ${known / total}")
        assertTrue(byName / total > 0.88, "matched by name or checked ${byName / total}")
    }

    @Test fun checkedMatchesPointAtRealFoods() {
        val text = javaClass.getResourceAsStream("/pickless/usda-map.txt")!!.bufferedReader().readText()
        val overrides = IngredientMapper.parseOverrides(text)
        assertTrue(overrides.size > 50)
        for ((code, parts) in overrides) {
            assertNotNull(foods.ingredients[code.removePrefix("~")], "usda-map.txt: no USDA ingredient $code")
            for ((id, w) in parts) assertNotNull(kb[id], "usda-map.txt: $code points at unknown food $id")
            assertEquals(1.0, parts.sumOf { it.second }, 1e-9)
        }
    }

    @Test fun nameMatcher() {
        val plain = IngredientMapper(kb, emptyMap())
        fun id(description: String, category: String = "") = plain.map(UsdaIngredient("t" + description.hashCode(), description, category, null, null, null)).main?.id
        assertEquals("onion", id("Onions, raw"))
        assertEquals("wheat-flour", id("Wheat flour, white, all-purpose, enriched, bleached"))
        assertEquals("bread-white", id("Rolls, hamburger or hotdog, plain"))
        assertEquals("tortilla-flour", id("Tortillas, ready-to-bake or -fry, flour, refrigerated"))
        assertEquals("gravy", id("Gravy, chicken, canned or bottled, ready-to-serve"))
        assertEquals("hot-sauce", id("Sauce, ready-to-serve, pepper, TABASCO"))
        assertEquals("oyster-sauce", id("Sauce, oyster, ready-to-serve"))
        assertEquals("mayonnaise", id("Salad dressing, mayonnaise, regular"))
        assertEquals("custard", id("Puddings, chocolate, ready-to-eat"))
        assertEquals("eggs", id("Egg, white, raw, fresh"))
        assertEquals("beef", id("Beef, chuck, blade roast, separable lean only, cooked, braised", "Beef Products"))
        assertNull(id("Zzyzx, raw"))
    }

    @Test fun recipeOnlyOverrides() {
        val m = IngredientMapper(kb, IngredientMapper.parseOverrides("~4044|oils  # the recipe stand-in\n"))
        val soybeanOil = UsdaIngredient("4044", "Oil, soybean, salad or cooking", "Fats and Oils", null, null, null)
        assertEquals("oils", m.map(soybeanOil, inRecipe = true).main?.id)
        assertEquals("soybean-oil", m.map(soybeanOil).main?.id)
        val mix = IngredientMapper.parseOverrides("1|bread-white:3,butter:1")["1"]!!
        assertEquals(listOf("bread-white" to 0.75, "butter" to 0.25), mix)
    }

    @Test fun verdictsForEverydayFoods() {
        val pizza = analyze("Pizza, cheese, from restaurant or fast food")
        assertEquals(HitLevel.AVOID, level(pizza, "dairy"))
        assertNotEquals(FodmapLevel.LOW, pizza.fodmapAt().level)
        assertTrue(FodmapGroup.FRUCTANS in pizza.profile.rates)
        assertEquals(FodmapSource.ESTIMATED, pizza.fodmapSource)

        val rice = analyze("Rice, white, cooked, no added fat")
        assertEquals(Verdict.GOOD, rice.verdict)
        assertEquals(FodmapLevel.LOW, rice.fodmapAt().level)

        val milk = analyze("Milk, whole")
        assertEquals(HitLevel.AVOID, level(milk, "dairy"))
        assertEquals(FodmapLevel.HIGH, milk.fodmapAt(240.0).level)

        assertEquals(FodmapLevel.HIGH, analyze("Apple, raw").fodmapAt(180.0).level)
        assertEquals(FodmapLevel.LOW, analyze("Almond milk, unsweetened").fodmapAt(240.0).level)
        assertEquals(HitLevel.AVOID, level(analyze("Potato, french fries, fast food"), "fried"))
        assertEquals(HitLevel.AVOID, level(analyze("Chicken wing, fried, coated, from restaurant"), "fried"))
        assertEquals(HitLevel.AVOID, level(analyze("Soy milk, unsweetened"), "soy"))
        assertEquals(HitLevel.AVOID, level(analyze("Oatmeal, regular or quick, made with water, no added fat"), "oat"))
        assertEquals(HitLevel.AVOID, level(analyze("Brussels sprouts, fresh, cooked, no added fat"), "brussels-sprouts"))
        assertEquals(HitLevel.AVOID, level(analyze("Chicken \"wings\" with hot sauce, from fast food / restaurant"), "spicy"))
    }

    @Test fun unnamedFatIsOnlyAMaybe() {
        // USDA's "cooked, fat not specified" recipes use a mix of butter, margarine and oil.
        val spinach = analyze("Spinach, cooked")
        assertEquals(HitLevel.CAUTION, level(spinach, "dairy"))
        assertNull(level(spinach, "soy"))
        val why = spinach.findings.first { it.item.categoryId == "dairy" }.evidence.first().reason
        assertTrue(why.contains("butter, margarine or oil"), why)
        assertEquals(HitLevel.AVOID, level(analyze("Rice, white, cooked, made with butter"), "dairy"))
        val withOil = analyze("Rice, white, cooked, made with oil")
        assertNull(level(withOil, "soy"), "USDA's stand-in vegetable oil isn't flagged as soy")
        assertTrue(withOil.ingredients.any { it.labelText.startsWith("Vegetable oil (") }, withOil.ingredients.map { it.labelText }.toString())
    }

    @Test fun namesDontMisleadTheFriedCheck() {
        assertNull(level(analyze("Croissant, chocolate"), "fried"), "a pastry's food group mentions doughnuts")
        val cookie = foods.foods.first { it.isRecipe && it.name.startsWith("Cookie, chocolate chip") }
        assertNull(level(analyzer.analyzeGeneric(cookie, mapper, ctx), "fried"), "chocolate chips aren't fried")
        assertEquals(HitLevel.CAUTION, level(analyze("Tortilla chips, cool ranch flavor (Doritos)"), "dairy"), "ranch flavoring may have milk")
    }

    @Test fun singleFoodsBorrowTheKnowledgeBase() {
        val banana = foods.foods.first { !it.isRecipe && it.name == "Bananas, raw" }
        val a = analyzer.analyzeGeneric(banana, mapper, ctx)
        assertEquals(FodmapSource.KNOWN, a.fodmapSource)
        assertTrue(a.notes.any { it.contains("banana", ignoreCase = true) }, a.notes.toString())
    }

    @Test fun unknownIngredientsAreEstimatedFromTheirSugars() {
        val fruit = UsdaIngredient("99999", "Zzyzx fruit, raw", "Fruits and Fruit Juices", fructose = 6.0, glucose = 1.0, lactose = 0.0)
        val food = GenericFood("s99999", fruit.description, fruit.category, emptyList(), listOf(GenericFood.Part(fruit, 100.0)))
        val a = analyzer.analyzeGeneric(food, mapper, ctx)
        assertEquals(FodmapSource.ESTIMATED, a.fodmapSource)
        // 5 g excess fructose per 100 g: the low edge is EXCESS_FRUCTOSE_CUTOFF_G / 5 % of the food.
        val lowEdge = 100.0 * EXCESS_FRUCTOSE_CUTOFF_G / 5.0
        assertEquals(FodmapLevel.LOW, a.fodmapAt(lowEdge * 0.9).level)
        assertEquals(FodmapLevel.HIGH, a.fodmapAt(lowEdge * 4).level)
        assertTrue(a.notes.any { it.startsWith("Partly estimated") }, a.notes.toString())

        val mystery = UsdaIngredient("99998", "Zzyzx paste", "Spices and Herbs", null, null, null)
        val b = analyzer.analyzeGeneric(GenericFood("s99998", mystery.description, mystery.category, emptyList(), listOf(GenericFood.Part(mystery, 100.0))), mapper, ctx)
        assertTrue(b.notes.any { it.startsWith("Couldn't rate") }, b.notes.toString())
    }

    /** The sugar cutoffs the estimator uses should agree with the knowledge base's own fruit and dairy limits. */
    @Test fun estimatorAgreesWithTheKnowledgeBase() {
        val fructose = ArrayList<Double>()
        val lactose = ArrayList<Double>()
        for (ing in foods.ingredients.values) {
            val m = mapper.map(ing)
            if (m.how != IngredientMapper.How.NAME && m.how != IngredientMapper.How.CHECKED) continue
            val e = m.main ?: continue
            val fr = e.limits.firstOrNull { it.group == FodmapGroup.FRUCTOSE }
            if (fr != null && e.category == "fruit" && ing.fructose != null && ing.glucose != null && ing.fructose!! - ing.glucose!! >= 0.3) {
                fructose += fr.lowGrams * (ing.fructose!! - ing.glucose!!) / 100.0
            }
            val la = e.limits.firstOrNull { it.group == FodmapGroup.LACTOSE }
            if (la != null && (ing.lactose ?: 0.0) >= 1.0) lactose += la.lowGrams * ing.lactose!! / 100.0
        }
        fun median(xs: List<Double>) = xs.sorted()[xs.size / 2]
        assertTrue(fructose.size >= 15 && lactose.size >= 15, "${fructose.size} fruit, ${lactose.size} dairy")
        assertEquals(EXCESS_FRUCTOSE_CUTOFF_G, median(fructose), 0.25, "fruit: $fructose")
        assertEquals(LACTOSE_CUTOFF_G, median(lactose), 0.4, "dairy: $lactose")
    }

    @Test fun searchPrefersWholeWords() {
        val hits = foods.search("fried egg", 5).map { it.name }
        assertTrue(hits.first().startsWith("Egg"), hits.toString())
    }

    @Test fun search() {
        assertTrue(foods.search("cheese pizza").take(5).any { it.name.startsWith("Pizza, cheese") })
        assertTrue(foods.search("brussels").first().name.startsWith("Brussels sprouts"))
        assertTrue(foods.search("almond milk").first().name.startsWith("Almond milk"))
        assertTrue(foods.search("brusels sprouts").isNotEmpty(), "one typo is forgiven")
        assertTrue(foods.search("chick").isNotEmpty(), "words match as you type")
        assertTrue(foods.search("").isEmpty())
        assertTrue(foods.search("zzyzx").isEmpty())
    }

    @Test fun dishesByName() {
        assertEquals("Tiramisu", foods.dish("Tiramisu")?.name)
        assertEquals("Shrimp scampi", foods.dish("House Shrimp Scampi")?.name)
        assertEquals("Pot pie, chicken", foods.dish("Chicken pot pie")?.name)
        assertEquals(null, foods.dish("Chef's Special"))
        // A sandwich or a cheese version is another dish.
        assertTrue(foods.dish("Meatloaf")?.name?.contains("sandwich") != true, foods.dish("Meatloaf")?.name)
        assertTrue(foods.dish("Gnocchi")?.name?.contains("cheese") != true, foods.dish("Gnocchi")?.name)
        assertTrue(foods.dish("Caesar")?.name?.contains("dressing") != true, foods.dish("Caesar")?.name)
        assertEquals(null, foods.dish("zzzz"))
    }
}
