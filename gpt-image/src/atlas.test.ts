import { describe, expect, test } from "bun:test"
import { CliError } from "./auth.ts"
import { buildAtlasPayload, predictionOutputs, validateAtlasOptions } from "./atlas.ts"
import type { ImageOptions } from "./images.ts"

const options = (overrides: Partial<ImageOptions> = {}): ImageOptions => ({
  output: "out.png",
  size: "auto",
  quality: "auto",
  n: 1,
  format: "png",
  provider: "atlas",
  oauth: false,
  ...overrides,
})

describe("Atlas Cloud provider", () => {
  test("builds a schema-compatible payload", () => {
    expect(buildAtlasPayload("openai/gpt-image-2/text-to-image", "a red fox", options())).toEqual({
      model: "openai/gpt-image-2/text-to-image",
      prompt: "a red fox",
      output_format: "png",
    })
    expect(buildAtlasPayload("model", "prompt", options({ size: "1536x1024", quality: "high" }))).toEqual({
      model: "model",
      prompt: "prompt",
      output_format: "png",
      size: "1536x1024",
      quality: "high",
    })
  })

  test("rejects unsupported Atlas Cloud options", () => {
    expect(() => validateAtlasOptions(options({ n: 2 }))).toThrow(CliError)
    expect(() => validateAtlasOptions(options({ format: "webp" }))).toThrow("--format webp")
    expect(() => validateAtlasOptions(options({ size: "1536x864" }))).toThrow("--size 1536x864")
    expect(() => validateAtlasOptions(options(), "mask.png")).toThrow("--mask")
  })

  test("extracts only completed prediction outputs", () => {
    expect(predictionOutputs({ status: "processing" })).toBeNull()
    expect(predictionOutputs({ status: "completed", outputs: ["https://example.com/image.png"] })).toEqual([
      "https://example.com/image.png",
    ])
    expect(() => predictionOutputs({ status: "completed", outputs: [] })).toThrow("without valid output URLs")
  })
})
