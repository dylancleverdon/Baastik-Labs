package com.baastiklabs.pickless.core

import com.baastiklabs.pickless.core.analysis.Analyzer
import com.baastiklabs.pickless.core.analysis.Analyzer.Companion.EXCESS_FRUCTOSE_CUTOFF_G
import com.baastiklabs.pickless.core.fodmap.FodmapGroup
import com.baastiklabs.pickless.core.fodmap.FodmapScore
import com.baastiklabs.pickless.core.generic.GenericFoods
import com.baastiklabs.pickless.core.generic.IngredientMapper
import com.baastiklabs.pickless.core.kb.Categories
import com.baastiklabs.pickless.core.kb.AvoidItem
import com.baastiklabs.pickless.core.kb.KnowledgeBase
import org.junit.Test
import java.io.File

/**
 * Not a check: writes build/generic-report.txt (how USDA ingredients map to the knowledge base, by how
 * much of all recipes they make up) for reviewing usda-map.txt. Run with PICKLESS_REPORT=1 in the environment.
 */
class GenericReport {
    @Test fun report() {
        if (System.getenv("PICKLESS_REPORT") != "1") return
        val kb = KnowledgeBase.load()
        val g = GenericFoods.load()
        val mapper = IngredientMapper.load(kb)
        val use = HashMap<String, Double>()
        val count = HashMap<String, Int>()
        for (f in g.foods.filter { it.isRecipe }) for (p in f.recipe) {
            use[p.ingredient.code] = (use[p.ingredient.code] ?: 0.0) + p.grams / 100.0
            count[p.ingredient.code] = (count[p.ingredient.code] ?: 0) + 1
        }
        val out = StringBuilder()
        val byHow = HashMap<IngredientMapper.How, Double>()
        var totalUse = 0.0
        for ((code, u) in use) {
            val ing = g.ingredients.getValue(code)
            if (ing.description.startsWith("Water")) continue
            val m = mapper.map(ing, inRecipe = true)
            byHow[m.how] = (byHow[m.how] ?: 0.0) + u
            totalUse += u
        }
        out.appendLine("coverage of recipe weight (no water): " + byHow.entries.sortedByDescending { it.value }.joinToString { "${it.key} ${"%.1f".format(100 * it.value / totalUse)}%" })
        out.appendLine("foods: ${g.foods.size} (${g.foods.count { it.isRecipe }} recipes), ingredients: ${g.ingredients.size}")
        // single SR foods
        val srHow = g.foods.filter { !it.isRecipe }.groupingBy { mapper.map(it.recipe.first().ingredient).how }.eachCount()
        out.appendLine("SR single foods by match: $srHow")
        // calibration: excess fructose implied by KB fruit thresholds
        val implied = mutableListOf<String>()
        val values = mutableListOf<Double>()
        for (ing in g.ingredients.values) {
            val m = mapper.map(ing)
            val e = m.main ?: continue
            if (m.how != IngredientMapper.How.CHECKED && m.how != IngredientMapper.How.NAME) continue
            if (e.category != "fruit") continue
            val lim = e.limits.firstOrNull { it.group == FodmapGroup.FRUCTOSE } ?: continue
            val fr = ing.fructose ?: continue
            val gl = ing.glucose ?: continue
            if (fr - gl < 0.3) continue
            val cut = lim.lowGrams * (fr - gl) / 100.0
            values += cut
            implied += "  ${e.id} low=${lim.lowGrams}g  ${ing.description}: excess ${"%.2f".format(fr - gl)} g/100g -> cutoff ${"%.2f".format(cut)} g"
        }
        values.sort()
        out.appendLine("excess-fructose cutoff implied by KB fruit limits: n=${values.size} median=${values.getOrNull(values.size / 2)} (constant $EXCESS_FRUCTOSE_CUTOFF_G)")
        implied.sorted().forEach { out.appendLine(it) }
        // lactose calibration
        out.appendLine("lactose implied:")
        for (ing in g.ingredients.values) {
            val m = mapper.map(ing)
            val e = m.main ?: continue
            if (m.how != IngredientMapper.How.CHECKED && m.how != IngredientMapper.How.NAME) continue
            val lim = e.limits.firstOrNull { it.group == FodmapGroup.LACTOSE } ?: continue
            val la = ing.lactose ?: continue
            if (la < 0.2) continue
            out.appendLine("  ${e.id} low=${lim.lowGrams}g  ${ing.description}: lactose ${"%.2f".format(la)} -> ${"%.2f".format(lim.lowGrams * la / 100)} g")
        }
        // ingredient table by use
        out.appendLine()
        out.appendLine("use%  n  code  how  -> kb   | description | category | sugars f/g/l")
        for ((code, u) in use.entries.sortedByDescending { it.value }) {
            val ing = g.ingredients.getValue(code)
            val m = mapper.map(ing, inRecipe = true)
            out.appendLine("${"%.2f".format(100 * u / totalUse)} ${count[code]} $code ${m.how} -> ${m.parts.joinToString(",") { "${it.first.id}${if (it.second < 1) ":" + "%.2f".format(it.second) else ""}" }} | ${ing.description} | ${ing.category} | ${ing.fructose}/${ing.glucose}/${ing.lactose}")
        }
        // level distribution and samples
        val an = Analyzer(kb)
        val ctx = Analyzer.Context(Categories.defaultAvoidList.map { AvoidItem.ofCategory(it) })
        val levels = HashMap<String, Int>()
        val samples = StringBuilder()
        for ((i, f) in g.foods.withIndex()) {
            val a = an.analyzeGeneric(f, mapper, ctx)
            val lvl = FodmapScore.level(a.fodmapAt().score)
            levels["${if (f.isRecipe) "recipe" else "single"}-$lvl-${a.confidence}"] = (levels["${if (f.isRecipe) "recipe" else "single"}-$lvl-${a.confidence}"] ?: 0) + 1
            if (i % 37 == 0) samples.appendLine("${f.id} ${f.name} | ${a.portion.name} ${a.portion.grams}g | ${a.verdict} ${"%.1f".format(a.fodmapAt().score)} ${a.confidence} | ${a.verdictReasons.joinToString("; ")} | ${a.profile.drivers.values.flatten().sortedByDescending { it.unitsPerGram }.map { it.name }.distinct().take(3).joinToString()}")
        }
        out.appendLine()
        out.appendLine("levels: " + levels.entries.sortedBy { it.key }.joinToString { "${it.key}=${it.value}" })
        out.appendLine(samples)
        File("build").mkdirs()
        File("build/generic-report.txt").writeText(out.toString())
    }
}
