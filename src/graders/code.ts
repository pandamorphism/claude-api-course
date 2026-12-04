import { Effect } from "effect"
import { TestCase } from "../model.js"
import { Grader } from "../eval.js"
/*
- reply in the wrong language (compared with testCase.question, detected by kana) → score 1
- right language but not 2-3 sentences → 5
- both OK → 10
- each failed check goes into weaknesses, and reasoning explains the score
*/
export class CodeGrader {
  static readonly makeCodeGrader: Effect.Effect<Grader["Service"]> = Effect.gen(
    function* () {
      const grade = Effect.fn("codeGrader.grade")(function* (
        testCase: TestCase,
        output: string
      ) {
        const sentencesOk = sentencesRule(
          output,
          testCase.language === "ja" ? "。" : ". "
        )
        const responseKanaOk =
          testCase.language === "ja"
            ? responseKanaRule(output)
            : responseEnglishRule(output)

        if (!responseKanaOk) {
          return {
            score: 1,
            reasoning: "output must be in the same language as the question",
            strengths: [],
            weaknesses: ["output must be in the same language as the question"]
          }
        }

        if (!sentencesOk) {
          return {
            score: 5,
            reasoning: "output must be 2-3 sentences",
            strengths: [],
            weaknesses: ["output must be 2-3 sentences"]
          }
        }

        return {
          score: 10,
          reasoning: "code checked successfully",
          strengths: [],
          weaknesses: []
        }
      })
      return {
        grade
      }
    }
  )
}
/*
   output must be 2-3 sentences

   Known limitation: sentences are split only on ". " (English) or "。"
   (Japanese). English sentences ending in "?" or "!", and Japanese ones ending
   in "！" or "？", are not counted as separate sentences. Neither is an English
   sentence followed by a newline instead of a space. The split on ". " (not ".")
   is deliberate: it keeps dots inside emails and URLs (dummy-shop@test.com)
   from counting as sentence ends.
*/
const sentencesRule = (output: string, separator: ". " | "。") => {
  const sentences = output.split(separator).filter((s) => s.trim().length > 0)
  return sentences.length >= 2 && sentences.length <= 3
}

const responseKanaRule = (output: string) => {
  const kana = output.split("").filter((c) => c.match(/[\u3040-\u30ff]/))
  return kana.length > 0
}

const responseEnglishRule = (output: string) => {
  return !responseKanaRule(output)
}
