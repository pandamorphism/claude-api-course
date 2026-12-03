import { Effect, Layer } from "effect"
import { Grader } from "../eval.js"
import { TestCase } from "../model.js"
import { CodeGrader } from "./code.js"
import { ModelGrader } from "./model.js"

export class CompositeGrader {
  static readonly layer = Layer.effect(
    Grader,
    Effect.gen(function* () {
      const [codeGrader, modelGrader] = yield* Effect.all(
        [CodeGrader.makeCodeGrader, ModelGrader.makeModelGrader],
        { concurrency: "unbounded" }
      )

      const grade = Effect.fn("compositeGrader")(function* (
        testCase: TestCase,
        output: string
      ) {
        const [codeGradeResult, modelGradeResult] = yield* Effect.all(
          [
            codeGrader.grade(testCase, output),
            modelGrader.grade(testCase, output)
          ],
          { concurrency: "unbounded" }
        )

        const compositeGradeScore = Math.min(
          codeGradeResult.score,
          modelGradeResult.score
        )
        return {
          score: compositeGradeScore,
          strengths: [
            ...codeGradeResult.strengths,
            ...modelGradeResult.strengths
          ],
          weaknesses: [
            ...codeGradeResult.weaknesses,
            ...modelGradeResult.weaknesses
          ],
          reasoning: `model: ${modelGradeResult.reasoning}\ncode: ${codeGradeResult.reasoning}`
        }
      })

      return { grade }
    })
  )
}
