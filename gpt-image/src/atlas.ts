import { writeFileSync } from "node:fs"
import { basename, extname } from "node:path"
import { CliError } from "./auth.ts"
import type { ImageOptions } from "./images.ts"

const ATLAS_BASE = (process.env.ATLASCLOUD_BASE_URL ?? "https://api.atlascloud.ai").replace(/\/+$/, "")
const GENERATE_MODEL = "openai/gpt-image-2/text-to-image"
const EDIT_MODEL = "openai/gpt-image-2/edit"
const POLL_INTERVAL_MS = 3_000
const MAX_POLL_ATTEMPTS = 200
const ATLAS_SIZES = new Set([
  "1024x1024",
  "1024x768",
  "768x1024",
  "1024x1536",
  "1536x1024",
  "2048x2048",
  "2048x1152",
  "1152x2048",
  "2560x1088",
  "1088x2560",
  "2880x2160",
  "2160x2880",
  "3840x2160",
  "2160x3840",
])

type AtlasPrediction = {
  id?: string
  status?: string
  outputs?: string[]
  error?: unknown
}

function atlasKey(): string {
  const key = process.env.ATLASCLOUD_API_KEY
  if (!key) throw new CliError("ATLASCLOUD_API_KEY is required when --provider atlas is selected.")
  return key
}

async function atlasJson(path: string, init?: RequestInit): Promise<any> {
  const key = atlasKey()
  let response: Response
  try {
    const headers = new Headers(init?.headers)
    headers.set("Authorization", `Bearer ${key}`)
    response = await fetch(`${ATLAS_BASE}${path}`, {
      ...init,
      headers,
      signal: AbortSignal.timeout(600_000),
    })
  } catch (error: any) {
    throw new CliError(`Atlas Cloud network error: ${error?.message ?? error}`)
  }
  const text = await response.text().catch(() => "")
  let result: any = {}
  try {
    result = text ? JSON.parse(text) : {}
  } catch {
    result = { message: text.slice(0, 500) }
  }
  if (!response.ok || (typeof result.code === "number" && result.code >= 400)) {
    const detail = result?.message ?? result?.msg ?? result?.error?.message ?? result?.error ?? text.slice(0, 500)
    throw new CliError(`Atlas Cloud HTTP ${response.status}: ${String(detail)}`)
  }
  return result
}

export function validateAtlasOptions(opts: ImageOptions, mask?: string): void {
  const unsupported: string[] = []
  if (opts.n !== 1) unsupported.push("-n (Atlas Cloud returns one image per request)")
  if (opts.format === "webp") unsupported.push("--format webp")
  if (opts.compression !== undefined) unsupported.push("--compression")
  if (opts.oauth) unsupported.push("--oauth")
  if (mask) unsupported.push("--mask")
  if (opts.size !== "auto" && !ATLAS_SIZES.has(opts.size)) unsupported.push(`--size ${opts.size}`)
  if (unsupported.length) {
    throw new CliError(`Not supported by the Atlas Cloud provider: ${unsupported.join(", ")}`)
  }
}

export function buildAtlasPayload(model: string, prompt: string, opts: ImageOptions): Record<string, unknown> {
  const payload: Record<string, unknown> = { model, prompt, output_format: opts.format }
  if (opts.size !== "auto") payload.size = opts.size
  if (opts.quality !== "auto") payload.quality = opts.quality
  return payload
}

async function uploadImage(path: string): Promise<string> {
  const form = new FormData()
  form.append("file", Bun.file(path), basename(path))
  const result = await atlasJson("/api/v1/model/uploadMedia", { method: "POST", body: form })
  const url = result?.data?.download_url
  if (typeof url !== "string" || !url) throw new CliError("Atlas Cloud upload returned no download_url.")
  return url
}

async function submit(payload: Record<string, unknown>): Promise<string> {
  const result = await atlasJson("/api/v1/model/generateImage", {
    method: "POST",
    body: JSON.stringify(payload),
    headers: { "Content-Type": "application/json" },
  })
  const id = result?.data?.id
  if (typeof id !== "string" || !id) throw new CliError("Atlas Cloud generation returned no prediction id.")
  return id
}

export function predictionOutputs(prediction: AtlasPrediction): string[] | null {
  if (prediction.status !== "completed") return null
  if (!Array.isArray(prediction.outputs) || !prediction.outputs.length || prediction.outputs.some((url) => typeof url !== "string" || !url)) {
    throw new CliError("Atlas Cloud prediction completed without valid output URLs.")
  }
  return prediction.outputs
}

async function waitForPrediction(id: string): Promise<string[]> {
  for (let attempt = 0; attempt < MAX_POLL_ATTEMPTS; attempt++) {
    const result = await atlasJson(`/api/v1/model/prediction/${encodeURIComponent(id)}`)
    const prediction: AtlasPrediction = result?.data ?? {}
    const outputs = predictionOutputs(prediction)
    if (outputs) return outputs
    if (prediction.status === "failed") {
      throw new CliError(`Atlas Cloud generation failed: ${JSON.stringify(prediction.error ?? prediction).slice(0, 500)}`)
    }
    await Bun.sleep(POLL_INTERVAL_MS)
  }
  throw new CliError("Atlas Cloud generation timed out after 10 minutes.")
}

async function saveOutputs(urls: string[], output: string, format: string): Promise<void> {
  const defaultExt = format === "jpeg" ? ".jpg" : ".png"
  const requestedExt = extname(output)
  const root = requestedExt ? output.slice(0, -requestedExt.length) : output
  const outExt = requestedExt || defaultExt
  for (const [index, url] of urls.entries()) {
    const response = await fetch(url, { signal: AbortSignal.timeout(120_000) })
    if (!response.ok) throw new CliError(`Failed to download Atlas Cloud output: HTTP ${response.status}`)
    const path = urls.length === 1 ? `${root}${outExt}` : `${root}-${index + 1}${outExt}`
    writeFileSync(path, Buffer.from(await response.arrayBuffer()))
    console.log(`Saved: ${path}`)
  }
}

export async function atlasGenerate(prompt: string, opts: ImageOptions): Promise<void> {
  validateAtlasOptions(opts)
  const id = await submit(buildAtlasPayload(GENERATE_MODEL, prompt, opts))
  await saveOutputs(await waitForPrediction(id), opts.output, opts.format)
}

export async function atlasEdit(prompt: string, images: string[], mask: string | undefined, opts: ImageOptions): Promise<void> {
  validateAtlasOptions(opts, mask)
  if (images.length > 10) throw new CliError("Atlas Cloud edit supports at most 10 reference images.")
  const uploaded: string[] = []
  for (const image of images) uploaded.push(await uploadImage(image))
  const payload = buildAtlasPayload(EDIT_MODEL, prompt, opts)
  payload.images = uploaded
  const id = await submit(payload)
  await saveOutputs(await waitForPrediction(id), opts.output, opts.format)
}
