import { existsSync, writeFileSync } from "node:fs"
import { basename, extname } from "node:path"
import { API_BASE, CliError, MODEL, loadOauthTokens, oauthRequest, post } from "./auth.ts"
import { atlasEdit, atlasGenerate } from "./atlas.ts"

export type ImageOptions = {
  output: string
  size: string
  quality: string
  n: number
  format: "png" | "jpeg" | "webp"
  compression?: number
  provider: "openai" | "atlas"
  oauth: boolean
}

function useOauth(opts: ImageOptions): boolean {
  if (opts.oauth) return true
  if (process.env.OPENAI_API_KEY) return false
  if (loadOauthTokens()) return true
  throw new CliError(
    "No credentials found. Either:\n" +
      "  - set OPENAI_API_KEY (env var or .env in the working directory), or\n" +
      "  - sign in with your ChatGPT subscription: gpt-image login",
  )
}

function checkOauthSupported(opts: ImageOptions, mask?: string): void {
  const problems: string[] = []
  if (mask) problems.push("--mask")
  if (opts.format !== "png") problems.push("--format (only png output)")
  if (opts.compression !== undefined) problems.push("--compression")
  if (problems.length) {
    throw new CliError(
      `Not supported in ChatGPT OAuth mode: ${problems.join(", ")}\n` +
        "Use an API key (OPENAI_API_KEY) for these features.",
    )
  }
}

function commonPayload(prompt: string, opts: ImageOptions): Record<string, unknown> {
  const payload: Record<string, unknown> = { model: MODEL, prompt, n: opts.n }
  if (opts.size !== "auto") payload.size = opts.size
  if (opts.quality !== "auto") payload.quality = opts.quality
  return payload
}

async function apiRequest(path: string, body: BodyInit, contentType?: string): Promise<any> {
  const headers: Record<string, string> = { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` }
  if (contentType) headers["Content-Type"] = contentType
  return post(`${API_BASE}${path}`, body, headers)
}

async function fileToDataUrl(path: string): Promise<string> {
  const file = Bun.file(path)
  const bytes = Buffer.from(await file.arrayBuffer())
  return `data:${file.type || "image/png"};base64,${bytes.toString("base64")}`
}

function saveImages(result: any, output: string, format: string): void {
  const ext = { png: ".png", jpeg: ".jpg", webp: ".webp" }[format] ?? ".png"
  const outExt = extname(output) || ext
  const root = output.slice(0, output.length - extname(output).length)
  const images: any[] = result?.data ?? []
  if (!images.length) throw new CliError(`No images in response: ${JSON.stringify(result).slice(0, 500)}`)
  images.forEach((item, i) => {
    const path = images.length === 1 ? `${root}${outExt}` : `${root}-${i + 1}${outExt}`
    writeFileSync(path, Buffer.from(item.b64_json, "base64"))
    console.log(`Saved: ${path}`)
    if (item.revised_prompt) console.log(`Revised prompt: ${item.revised_prompt}`)
  })
  if (result.usage) console.log(`Usage: ${JSON.stringify(result.usage)}`)
}

export async function generate(prompt: string, opts: ImageOptions): Promise<void> {
  if (opts.provider === "atlas") {
    await atlasGenerate(prompt, opts)
    return
  }
  let result: any
  if (useOauth(opts)) {
    checkOauthSupported(opts)
    result = await oauthRequest("/images/generations", commonPayload(prompt, opts))
  } else {
    const payload = commonPayload(prompt, opts)
    if (opts.format !== "png") payload.output_format = opts.format
    if (opts.compression !== undefined) payload.output_compression = opts.compression
    result = await apiRequest("/images/generations", JSON.stringify(payload), "application/json")
  }
  saveImages(result, opts.output, opts.format)
}

export async function edit(prompt: string, images: string[], mask: string | undefined, opts: ImageOptions): Promise<void> {
  for (const path of [...images, ...(mask ? [mask] : [])]) {
    if (!existsSync(path)) throw new CliError(`File not found: ${path}`)
  }
  if (opts.provider === "atlas") {
    await atlasEdit(prompt, images, mask, opts)
    return
  }
  let result: any
  if (useOauth(opts)) {
    checkOauthSupported(opts, mask)
    if (images.length > 5) throw new CliError("ChatGPT OAuth mode supports at most 5 reference images.")
    const payload = commonPayload(prompt, opts)
    payload.images = await Promise.all(images.map(async (p) => ({ image_url: await fileToDataUrl(p) })))
    result = await oauthRequest("/images/edits", payload)
  } else {
    const form = new FormData()
    for (const [key, value] of Object.entries(commonPayload(prompt, opts))) form.append(key, String(value))
    if (opts.format !== "png") form.append("output_format", opts.format)
    if (opts.compression !== undefined) form.append("output_compression", String(opts.compression))
    for (const p of images) form.append("image[]", Bun.file(p), basename(p))
    if (mask) form.append("mask", Bun.file(mask), basename(mask))
    result = await apiRequest("/images/edits", form)
  }
  saveImages(result, opts.output, opts.format)
}
