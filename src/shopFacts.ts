import { Context, Effect, FileSystem, Layer } from "effect"

export class ShopFacts extends Context.Service<ShopFacts, string>()(
  "ShopFacts"
) {
  static readonly layer = Layer.effect(
    ShopFacts,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const content = yield* fs.readFileString("data/shop-facts.md")
      return content
    })
  )
}
