#!/usr/bin/env bun
import { parseArgs } from "node:util"
import { CliError, login } from "./auth.ts"
import { type ImageOptions, edit, generate } from "./images.ts"

const HELP = `gpt-image — generate or edit images with gpt-image-2

Usage:
  gpt-image login                              Sign in with a ChatGPT subscription (OAuth)
  gpt-image generate "<prompt>" -o out.png     Generate images from a text prompt
  gpt-image edit "<prompt>" -i in.png -o out.png
                                               Edit or combine existing images

Options (generate & edit):
  -o, --output <path>       Output file path (required)
      --size <WxH|auto>     Multiples of 16, ratio <= 3:1 (default: auto)
      --quality <q>         low | medium | high | auto (default: auto)
  -n <count>                Number of images, 1-10 (default: 1)
      --format <fmt>        png | jpeg | webp (default: png; API-key mode only for jpeg/webp)
      --compression <0-100> For jpeg/webp (API-key mode only)
      --provider <name>     openai | atlas (default: openai)
      --oauth               Force ChatGPT OAuth even if OPENAI_API_KEY is set

Options (edit only):
  -i, --image <path>        Input image; repeat for multiple references (first is the base)
      --mask <path>         PNG mask with alpha channel; transparent areas are edited
                            (API-key mode only)

Auth: the openai provider uses OPENAI_API_KEY if set (env var or .env in the
working directory; OPENAI_BASE_URL overrides the API endpoint), otherwise a
ChatGPT subscription via \`gpt-image login\` or an existing Codex CLI login
(~/.codex/auth.json). The atlas provider uses ATLASCLOUD_API_KEY.`

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

function parseImageArgs(argv: string[], isEdit: boolean): { prompt: string; images: string[]; mask?: string; opts: ImageOptions } {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      output: { type: "string", short: "o" },
      size: { type: "string", default: "auto" },
      quality: { type: "string", default: "auto" },
      n: { type: "string", short: "n", default: "1" },
      format: { type: "string", default: "png" },
      compression: { type: "string" },
      provider: { type: "string", default: "openai" },
      oauth: { type: "boolean", default: false },
      image: { type: "string", short: "i", multiple: true },
      mask: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  })
  if (values.help) {
    console.log(HELP)
    process.exit(0)
  }
  const prompt = positionals[0]
  if (!prompt) fail("Error: a prompt is required.")
  if (!values.output) fail("Error: -o/--output is required.")
  if (!["low", "medium", "high", "auto"].includes(values.quality!)) fail("Error: --quality must be low, medium, high, or auto.")
  if (!["png", "jpeg", "webp"].includes(values.format!)) fail("Error: --format must be png, jpeg, or webp.")
  if (!["openai", "atlas"].includes(values.provider!)) fail("Error: --provider must be openai or atlas.")
  const n = Number(values.n)
  if (!Number.isInteger(n) || n < 1 || n > 10) fail("Error: -n must be an integer from 1 to 10.")
  const compression = values.compression === undefined ? undefined : Number(values.compression)
  if (compression !== undefined && (!Number.isInteger(compression) || compression < 0 || compression > 100)) {
    fail("Error: --compression must be an integer from 0 to 100.")
  }
  const images = values.image ?? []
  if (isEdit && images.length === 0) fail("Error: edit requires at least one -i/--image.")
  return {
    prompt,
    images,
    mask: values.mask,
    opts: {
      output: values.output,
      size: values.size!,
      quality: values.quality!,
      n,
      format: values.format as ImageOptions["format"],
      compression,
      provider: values.provider as ImageOptions["provider"],
      oauth: values.oauth!,
    },
  }
}

async function main() {
  const [command, ...rest] = process.argv.slice(2)
  switch (command) {
    case "login":
      await login()
      break
    case "generate": {
      const { prompt, opts } = parseImageArgs(rest, false)
      await generate(prompt, opts)
      break
    }
    case "edit": {
      const { prompt, images, mask, opts } = parseImageArgs(rest, true)
      await edit(prompt, images, mask, opts)
      break
    }
    case undefined:
    case "-h":
    case "--help":
    case "help":
      console.log(HELP)
      break
    default:
      fail(`Unknown command: ${command}\n\n${HELP}`)
  }
}

main().then(
  () => process.exit(0),
  (e) => fail(e instanceof CliError ? e.message : `Unexpected error: ${e?.stack ?? e}`),
)
