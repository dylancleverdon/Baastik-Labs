package com.baastiklabs.pickless.core

import com.baastiklabs.pickless.core.analysis.Analyzer
import com.baastiklabs.pickless.core.analysis.FodmapSource
import com.baastiklabs.pickless.core.analysis.HitLevel
import com.baastiklabs.pickless.core.analysis.Verdict
import com.baastiklabs.pickless.core.fodmap.FodmapLevel
import com.baastiklabs.pickless.core.kb.AvoidItem
import com.baastiklabs.pickless.core.kb.Categories
import com.baastiklabs.pickless.core.kb.KnowledgeBase
import com.baastiklabs.pickless.core.generic.GenericFoods
import com.baastiklabs.pickless.core.generic.IngredientMapper
import com.baastiklabs.pickless.core.menu.MenuDish
import com.baastiklabs.pickless.core.menu.MenuRater
import com.baastiklabs.pickless.core.menu.MenuRating
import com.baastiklabs.pickless.core.menu.MenuReader
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class MenuTest {
    private val kb = KnowledgeBase.load()
    private val analyzer = Analyzer(kb)
    private val ctx = Analyzer.Context(Categories.defaultAvoidList.map { AvoidItem.ofCategory(it) })

    /** Roughly what text recognition returns for a photo of a bistro menu. */
    private val menu = """
        STARTERS
        Fried Calamari ............ 14
        lightly breaded, marinara, lemon
        Buffalo Wings 12
        celery, blue cheese
        Hummus Plate  ${'$'}11
        house hummus, warm pita, cucumber
        SALADS
        Caesar 12
        Romaine, parmesan, croutons
        Garden Salad 10
        mixed greens, tomato, cucumber, balsamic (GF) (V)
        ENTREES
        Grilled Salmon  26
        Served with rice and green beans
        Fettuccine Alfredo 19
        Crispy Chicken Sandwich (980 cal) 16
        Pan Seared Chilean Sea Bass With Lemon And Herbs 32
        Add chicken +6
        Consuming raw or undercooked meats may increase your risk of foodborne illness.
        DESSERTS
        Lemon Sorbet 8
    """.trimIndent()

    @Test fun readsDishesAndDescriptions() {
        val dishes = MenuReader.dishes(menu)
        assertEquals(
            listOf("Fried Calamari", "Buffalo Wings", "Hummus Plate", "Caesar", "Garden Salad", "Grilled Salmon", "Fettuccine Alfredo",
                "Crispy Chicken Sandwich", "Pan Seared Chilean Sea Bass With Lemon And Herbs", "Lemon Sorbet"),
            dishes.map { it.name },
        )
        val byName = dishes.associateBy { it.name }
        assertEquals("lightly breaded, marinara, lemon", byName.getValue("Fried Calamari").description)
        assertEquals("mixed greens, tomato, cucumber, balsamic", byName.getValue("Garden Salad").description)
        assertEquals("Served with rice and green beans", byName.getValue("Grilled Salmon").description)
        // "Caesar" under SALADS is a Caesar salad; "Garden Salad" already says so.
        assertEquals("Caesar salad, Romaine, parmesan, croutons", byName.getValue("Caesar").text)
        assertEquals("Garden Salad, mixed greens, tomato, cucumber, balsamic", byName.getValue("Garden Salad").text)
        assertEquals(null, byName.getValue("Grilled Salmon").section)
    }

    @Test fun cleansLines() {
        assertEquals("Fried Calamari", MenuReader.clean("Fried Calamari ............ 14"))
        assertEquals("Burger", MenuReader.clean("• Burger  ${'$'}12.50"))
        assertEquals("Wings", MenuReader.clean("Wings 9 / 16"))
        assertEquals("Chicken Sandwich", MenuReader.clean("Chicken Sandwich (980 cal) 16"))
        assertEquals("7 Layer Dip", MenuReader.clean("7 Layer Dip 11"))
    }

    private fun rate(name: String) = analyzer.guess(MenuReader.dishes(menu).first { it.name == name }.text, ctx)!!
    private fun level(name: String, cat: String) = rate(name).findings.firstOrNull { it.item.categoryId == cat }?.level

    @Test fun flagsDishes() {
        assertEquals(HitLevel.AVOID, level("Fried Calamari", "fried"))
        assertEquals(HitLevel.AVOID, level("Buffalo Wings", "spicy"))
        assertEquals(HitLevel.AVOID, level("Buffalo Wings", "dairy")) // blue cheese
        assertEquals(HitLevel.AVOID, level("Caesar", "dairy"))
        assertEquals(HitLevel.AVOID, level("Fettuccine Alfredo", "dairy"))
        assertEquals(HitLevel.AVOID, level("Crispy Chicken Sandwich", "fried")) // crispy chicken is fried chicken
        assertEquals(Verdict.AVOID, rate("Caesar").verdict)
        // Hummus is chickpeas and garlic: no avoid-list food, but plenty of FODMAPs.
        val hummus = rate("Hummus Plate")
        assertTrue(hummus.avoidHits.isEmpty())
        assertTrue(hummus.fodmapAt().level >= FodmapLevel.MODERATE, hummus.fodmapAt().toString())
        val salmon = rate("Grilled Salmon")
        assertTrue(salmon.avoidHits.isEmpty(), salmon.findings.toString())
    }

    @Test fun guessesWeighFoodsByTheirUsualPortion() {
        // A clove of garlic on a pizza is a clove, not half the plate.
        val g = analyzer.guess("margherita pizza with garlic", ctx)!!
        assertTrue(g.portion.grams in 100.0..300.0, g.portion.toString())
        assertTrue("garlic" in g.features.ingredients)
        // Only words, no foods: flagged, but no FODMAP estimate.
        val crispy = analyzer.guess("crispy tenders", ctx)!!
        assertEquals(FodmapSource.NONE, crispy.fodmapSource)
        assertEquals(HitLevel.CAUTION, crispy.findings.first { it.item.categoryId == "fried" }.level)
        // A food that's fried already isn't flagged twice for the word.
        val fries = analyzer.guess("crispy fries", ctx)!!
        assertEquals(1, fries.findings.first { it.item.categoryId == "fried" }.evidence.size)
        // Creamy is only a maybe.
        assertEquals(HitLevel.CAUTION, analyzer.guess("creamy garlic shrimp", ctx)!!.findings.first { it.item.categoryId == "dairy" }.level)
    }

    @Test fun sectionKinds() {
        val d = MenuReader.dishes("BURGERS\nClassic 12\nlettuce, tomato, onion\nSOUPS & SALADS\nHouse Salad 8\n")
        assertEquals(listOf(MenuDish("Classic", "lettuce, tomato, onion", "burger"), MenuDish("House Salad", "", "salad")), d)
        assertEquals("Classic burger, lettuce, tomato, onion", d[0].text)
        assertEquals("Classic burger", d[0].title)
    }

    private val rater by lazy { MenuRater(kb, analyzer, GenericFoods.load(), IngredientMapper.load(kb)) }

    private fun rateMenu(text: String): Map<String, MenuRating> =
        MenuReader.dishes(text).map { rater.rate(it, analyzer.guess(rater.textFor(it), ctx), ctx) }.associateBy { it.dish.name }

    @Test fun knowsDishesByTheirWholeName() {
        assertEquals("fish-and-chips", rater.known("Fried Calamari")?.id)
        assertEquals("caesar-salad", rater.known("Caesar salad")?.id)
        assertEquals("burger", rater.known("House Burger")?.id)
        assertEquals("steak-frites", rater.known("Steak Frites")?.id)
        assertEquals(null, rater.known("Shrimp Scampi")) // shrimp, but not scampi
        assertEquals(null, rater.known("Garlic Chicken"))
    }

    @Test fun ratesDishesByTheirRecipe() {
        val r = rateMenu(
            """
            MAINS
            Chicken Marsala 22
            mushrooms, marsala wine sauce
            Shrimp Scampi 22
            linguine, garlic butter
            Eggplant Parmesan 18
            crispy breaded eggplant, marinara
            Steak Frites 28
            Grilled Salmon 24
            rice, green beans
            Beef Stroganoff 21
            Blackened Salmon 25
            Zorblax Special 18
            """.trimIndent(),
        )
        // A known dish goes by its recipe, and its description doesn't count the mushrooms twice.
        val marsala = r.getValue("Chicken Marsala")
        assertEquals("Chicken Marsala, marsala wine sauce", rater.textFor(marsala.dish))
        assertEquals("guess:Chicken Marsala, marsala wine sauce", marsala.ref)
        assertEquals(null, marsala.basis)
        // USDA's recipe says what the menu doesn't: scampi is made with butter.
        val scampi = r.getValue("Shrimp Scampi")
        assertEquals(Verdict.AVOID, scampi.verdict)
        assertEquals("USDA's recipe for shrimp scampi", scampi.basis)
        assertTrue(scampi.ref!!.startsWith("usda:"))
        assertTrue("Contains dairy" in scampi.reasons, scampi.reasons.toString())
        // ...plus what the menu's words add to it: "crispy breaded" is likely fried.
        val parm = r.getValue("Eggplant Parmesan")
        assertTrue(parm.basis!!.startsWith("USDA's recipe for eggplant parmesan"))
        assertTrue("Contains dairy" in parm.reasons && "Possibly fried foods" in parm.reasons, parm.reasons.toString())
        assertTrue("Contains fried foods" in r.getValue("Steak Frites").reasons)
        assertEquals(Verdict.GOOD, r.getValue("Grilled Salmon").verdict)
        assertEquals(Verdict.AVOID, r.getValue("Beef Stroganoff").verdict) // sour cream
        assertEquals(listOf("Possibly spicy foods"), r.getValue("Blackened Salmon").reasons)
        assertEquals(Verdict.UNKNOWN, r.getValue("Zorblax Special").verdict)
        assertEquals(null, r.getValue("Zorblax Special").ref)
    }

    @Test fun spicyMenuWords() {
        fun spicy(dish: String) = analyzer.guess(dish, ctx)!!.findings.firstOrNull { it.item.categoryId == "spicy" }?.level
        assertEquals(HitLevel.AVOID, spicy("Jerk Chicken"))
        assertEquals(HitLevel.AVOID, spicy("Penne Arrabbiata"))
        assertEquals(HitLevel.CAUTION, spicy("Blackened Salmon"))
        assertEquals(null, spicy("Grilled Salmon"))
    }
}
