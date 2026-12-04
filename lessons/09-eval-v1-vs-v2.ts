/*
 * Lesson 09: eval of prompt v1 vs v2
 *
 * v1: the base system prompt. v2: the same prompt plus data/shop-facts.md.
 * Same dataset, 3 runs per version, graded by CompositeGrader (code + model).
 *
 * Results (after fixing the sentence-split bug below):
 *
 *            run means            mean   range
 *   v1   5.53, 5.20, 5.13         5.29   0.40
 *   v2   8.33, 8.00, 7.67         8.00   0.67
 *
 *   by category   shipping  sizing  condition  returns  off_topic
 *   v1              2.89     5.67     6.44      5.22      6.22
 *   v2              8.33     8.22     8.89      6.78      7.78
 *
 * Is v2 better, or is it noise? Better. The run ranges do not overlap: v2's
 * worst run (7.67) beats v1's best run (5.53). The gap between the means
 * (~2.7) is several times the spread inside either version (0.40 and 0.67).
 * The largest gain is in shipping (2.89 -> 8.33), the part the facts cover
 * most. Category scores move by about ±0.5 between identical v1 reruns, so
 * smaller category differences (e.g. off_topic) are close to noise.
 *
 * A grader bug skewed the first comparison against v2. CodeGrader split English
 * sentences on ".", so the dot in "dummy-shop@test.com" counted as a sentence
 * end and a 3-sentence reply became 4 (score 5, which min() then kept). Only v2
 * knows the email (it comes from the facts), so only v2 was penalised. The
 * first run showed v2 = 7.29 and returns = 5.00. With the split on ". " these
 * became 8.00 and 6.78. Lesson: check a grader's verdicts on real outputs
 * before trusting its averages.
 *
 * Grader design, a deliberate departure from "0 or 10 per criterion":
 * GradeResult.score is an integer 1..10 and one GradeResult carries one score,
 * so 0 does not decode and two per-criterion scores do not fit. CodeGrader
 * collapses its two checks into one score: wrong language -> 1, right language
 * but not 2-3 sentences -> 5, both OK -> 10. CompositeGrader takes
 * min(code, model) instead of the average: a hard failure, such as a reply in
 * the wrong language, must not be hidden by a high model score. With the
 * average, a wrong-language reply with model score 9 would still get 5.
 */
import { NodeFileSystem, NodeRuntime } from "@effect/platform-node"
import {
  Array as Arr,
  Console,
  Context,
  Data,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Match,
  Option,
  Order
} from "effect"
import {
  CHEAP_MODEL,
  Claude,
  ClaudeError,
  describeError,
  textOf
} from "../src/claude.js"
import { Grader, GraderError } from "../src/eval.js"
import { CompositeGrader } from "../src/graders/composite.js"
import {
  Category,
  Dataset,
  decodeDataset,
  GradeResult,
  TestCase
} from "../src/model.js"
import { ShopFacts } from "../src/shopFacts.js"

const BASE_PROMPT =
  "You are an assistant at the vintage shop Lachako, you answer briefly (2-3 sentences), politely. Shop is located in Japan, delivery only in Japan and prices are in Japanese yen."

export class SystemPrompt extends Context.Service<SystemPrompt, string>()(
  "SystemPrompt"
) {
  static readonly layer_v1 = Layer.succeed(SystemPrompt, BASE_PROMPT)
  static readonly layer_v2 = Layer.effect(
    SystemPrompt,
    Effect.gen(function* () {
      const shopFacts = yield* ShopFacts
      return `${BASE_PROMPT}\n${shopFacts}`
    })
  )
}

type EvalResult = {
  testCase: TestCase
  output: string
  gradeResult: GradeResult
}
export class EvalCaseError extends Data.TaggedError("EvalCaseError")<{
  readonly testCase: TestCase
  readonly cause: ClaudeError | GraderError
}> {}

export const runPrompt = Effect.fn("runPrompt")(function* (testCase: TestCase) {
  const claude = yield* Claude
  const systemPrompt = yield* SystemPrompt
  const answer = yield* claude.create({
    model: CHEAP_MODEL,
    max_tokens: 4000,
    system: systemPrompt,
    messages: [
      {
        role: "user",
        content: `Customer question: ${testCase.question}.`
      }
    ]
  })
  return textOf(answer)
})

export const runTestCase = Effect.fn("runTestCase")(
  function* (
    testCase: TestCase
  ): Effect.fn.Return<
    EvalResult,
    ClaudeError | GraderError,
    Claude | Grader | SystemPrompt
  > {
    const grader = yield* Grader
    const output = yield* runPrompt(testCase)
    const gradeResult = yield* grader.grade(testCase, output)
    return { testCase, output, gradeResult }
  },
  (effect, testCase) =>
    effect.pipe(
      Effect.mapError((error) => new EvalCaseError({ testCase, cause: error }))
    )
)

export const runEval = Effect.fn("runEval")(function* (dataset: Dataset) {
  const results = yield* Effect.partition(dataset.cases, runTestCase, {
    concurrency: 5
  }).pipe(Effect.timed)
  return results
})

const avgScore = (evalResult: EvalResult[]) =>
  evalResult.length === 0
    ? Option.none()
    : Option.some(
        evalResult.reduce((acc, result) => acc + result.gradeResult.score, 0) /
          evalResult.length
      )

const lowest = (results: EvalResult[]) =>
  Arr.isReadonlyArrayNonEmpty(results)
    ? Option.some(
        Arr.min(
          results,
          Order.mapInput(Order.Number, (r: EvalResult) => r.gradeResult.score)
        )
      )
    : Option.none()

const report = (results: EvalResult[]) => {
  const averageScore = avgScore(results)
  const averageByCategory = Object.fromEntries(
    Category.literals.map((category) => [
      category,
      avgScore(results.filter((r) => r.testCase.category === category))
    ])
  )
  return { averageScore, averageByCategory }
}

const describeCaseError = (e: EvalCaseError) =>
  Match.valueTags(e.cause, {
    ClaudeError: describeError,
    GraderError: (e) => String(e.cause)
  })
const printEvaluationResults = Effect.fn("printEvaluationResults")(function* (
  results: EvalResult[],
  fails: EvalCaseError[],
  duration: Duration.Duration,
  version: string,
  tries: number
) {
  const fs = yield* FileSystem.FileSystem
  yield* fs.writeFileString(
    `data/results-${version}-${tries}.json`,
    JSON.stringify(results, null, 2)
  )
  yield* Console.log(`Duration: ${Duration.format(duration)}`)

  yield* Console.log(`Total Fails: ${fails.length}`)
  yield* Console.log(
    `Fails: ${fails.map((f) => `${f.testCase.question}\n${describeCaseError(f)}`).join("\n")}`
  )

  const reportResults = report(results)
  yield* Console.log(
    `Average score: ${Option.getOrElse(reportResults.averageScore, () => "N/A")}`
  )
  yield* Console.log(`Average by category:`)
  const byCategoryReport = Object.entries(reportResults.averageByCategory).map(
    ([category, score]) =>
      `${category}: ${Option.getOrElse(score, () => "N/A")}`
  )
  yield* Console.log(byCategoryReport.join("\n"))
  const lowestScore = lowest(results)
  yield* Console.log(
    `Lowest score: ${Option.match(lowestScore, {
      onNone: () => "N/A",
      onSome: (r) =>
        `question: ${r.testCase.question}\nanswer: ${r.output}\nscore: ${r.gradeResult.score}, reason: ${r.gradeResult.reasoning}, strengths: ${r.gradeResult.strengths}, weaknesses: ${r.gradeResult.weaknesses}`
    })}`
  )
})

const fmt = (n: number) => n.toFixed(2)
const fmtOption = (o: Option.Option<number>) =>
  Option.match(o, { onNone: () => "N/A", onSome: fmt })

const printVersionSummary = Effect.fn("printVersionSummary")(function* (
  version: string,
  runResults: ReadonlyArray<EvalResult[]>
) {
  yield* Console.log(`\n=== ${version}: ${runResults.length} runs ===`)

  // 1. Mean score of each run
  const runMeans = runResults.map(avgScore)
  yield* Console.log(`Run means: ${runMeans.map(fmtOption).join(", ")}`)

  // 2. Mean across runs and range (max - min) between runs
  const means = Arr.getSomes(runMeans)
  if (Arr.isReadonlyArrayNonEmpty(means)) {
    const mean = means.reduce((acc, m) => acc + m, 0) / means.length
    const range = Arr.max(means, Order.Number) - Arr.min(means, Order.Number)
    yield* Console.log(`Mean of runs: ${fmt(mean)}, range: ${fmt(range)}`)
  } else {
    yield* Console.log("Mean of runs: N/A, range: N/A")
  }

  // 3. Mean score per category over all runs together
  const { averageByCategory } = report(Arr.flatten(runResults))
  yield* Console.log("By category (all runs):")
  yield* Console.log(
    Object.entries(averageByCategory)
      .map(([category, score]) => `  ${category}: ${fmtOption(score)}`)
      .join("\n")
  )
})

const program = Effect.fn("program")(function* () {
  const fs = yield* FileSystem.FileSystem
  const fileContent = yield* fs.readFileString("data/dataset.json")
  const dataset = yield* decodeDataset(fileContent)

  const v1RunAttempt = runEval(dataset).pipe(
    Effect.provide(SystemPrompt.layer_v1)
  )
  const v1Runs = yield* Effect.replicateEffect(v1RunAttempt, 3)
  yield* Effect.forEach(
    v1Runs,
    ([duration, [results, fails]], i) =>
      printEvaluationResults(results, fails, duration, "v1", i + 1),
    { discard: true }
  )

  const v2RunAttempt = runEval(dataset).pipe(
    Effect.provide(SystemPrompt.layer_v2)
  )
  const v2Runs = yield* Effect.replicateEffect(v2RunAttempt, 3)
  yield* Effect.forEach(
    v2Runs,
    ([duration, [results, fails]], i) =>
      printEvaluationResults(results, fails, duration, "v2", i + 1),
    { discard: true }
  )

  yield* printVersionSummary(
    "v1",
    v1Runs.map(([, [results]]) => results)
  )
  yield* printVersionSummary(
    "v2",
    v2Runs.map(([, [results]]) => results)
  )
})

program().pipe(
  Effect.provide(
    CompositeGrader.layer.pipe(
      Layer.provideMerge(Claude.layer),
      Layer.provideMerge(ShopFacts.layer),
      Layer.provideMerge(NodeFileSystem.layer)
    )
  ),
  NodeRuntime.runMain
)
