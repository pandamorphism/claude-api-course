import { Context, Data, Effect } from "effect"
import { GradeResult, type TestCase } from "./model.js"

export class GraderError extends Data.TaggedError("GraderError")<{
  readonly cause: unknown
}> {}

export class Grader extends Context.Service<
  Grader,
  {
    readonly grade: (
      testCase: TestCase,
      output: string
    ) => Effect.Effect<GradeResult, GraderError>
  }
>()("Grader") {}
