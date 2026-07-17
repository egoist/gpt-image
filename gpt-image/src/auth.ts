import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { createHash, randomBytes } from "node:crypto"

export const MODEL = "gpt-image-2"
// Bun auto-loads .env from the working directory, so OPENAI_* vars from either
// the environment or a local .env are visible here.
export const API_BASE = (process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/+$/, "")

const OAUTH_ISSUER = "https://auth.openai.com"
const OAUTH_CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann" // Codex CLI's public client
const OAUTH_PORT = 1455 // registered redirect URI port for this client
const OAUTH_REDIRECT = `http://localhost:${OAUTH_PORT}/auth/callback`

export const CODEX_BASE = "https://chatgpt.com/backend-api/codex"
// chatgpt.com sits behind Cloudflare, which rejects unknown clients (error 1010);
// identify as Codex CLI, whose OAuth client and backend routes we are reusing.
export const CODEX_HEADERS = {
  originator: "codex_cli_rs",
  "User-Agent": "codex_cli_rs/0.48.0 (Mac OS; arm64) Terminal",
}

const CONFIG_DIR = join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "gpt-image")
const AUTH_FILE = join(CONFIG_DIR, "auth.json")
const CODEX_AUTH_FILE = join(homedir(), ".codex", "auth.json")

export type OAuthTokens = {
  access_token: string
  refresh_token?: string
  id_token?: string
  account_id?: string
}

export class CliError extends Error {}

export async function post(url: string, body: BodyInit, headers: Record<string, string>): Promise<any> {
  let resp: Response
  try {
    resp = await fetch(url, { method: "POST", body, headers, signal: AbortSignal.timeout(600_000) })
  } catch (e: any) {
    throw new CliError(`Network error: ${e?.message ?? e}`)
  }
  if (!resp.ok) {
    const text = await resp.text().catch(() => "")
    let detail = text.slice(0, 500)
    try {
      const parsed = JSON.parse(text)
      const err = parsed.error ?? parsed
      detail = typeof err === "object" ? (err.message ?? JSON.stringify(err).slice(0, 500)) : String(err)
    } catch {}
    const e: any = new CliError(`HTTP ${resp.status}: ${detail}`)
    e.status = resp.status
    throw e
  }
  return resp.json()
}

const b64urlDecode = (s: string): string => Buffer.from(s, "base64url").toString("utf-8")

const jwtClaims = (token: string | undefined): Record<string, any> => {
  try {
    return JSON.parse(b64urlDecode(token!.split(".")[1]!))
  } catch {
    return {}
  }
}

const deriveAccountId = (...tokens: Array<string | undefined>): string | undefined => {
  for (const token of tokens) {
    if (!token) continue
    const claims = jwtClaims(token)
    const authClaim = claims["https://api.openai.com/auth"]
    if (authClaim && typeof authClaim.chatgpt_account_id === "string") return authClaim.chatgpt_account_id
    if (typeof claims.chatgpt_account_id === "string") return claims.chatgpt_account_id
  }
  return undefined
}

const tokenNearExpiry = (accessToken: string): boolean => {
  const exp = jwtClaims(accessToken).exp
  if (typeof exp !== "number") return false // can't tell; rely on 401-triggered refresh
  return Date.now() / 1000 > exp - 60
}

/** Prefers this CLI's own auth file, then Codex CLI's login. */
export function loadOauthTokens(): { tokens: OAuthTokens; source: string } | null {
  if (existsSync(AUTH_FILE)) {
    try {
      const data = JSON.parse(readFileSync(AUTH_FILE, "utf-8"))
      if (data.access_token) return { tokens: data, source: AUTH_FILE }
    } catch {}
  }
  if (existsSync(CODEX_AUTH_FILE)) {
    try {
      const t = JSON.parse(readFileSync(CODEX_AUTH_FILE, "utf-8")).tokens ?? {}
      if (t.access_token) {
        return {
          tokens: {
            access_token: t.access_token,
            refresh_token: t.refresh_token,
            id_token: t.id_token,
            account_id: t.account_id,
          },
          source: CODEX_AUTH_FILE,
        }
      }
    } catch {}
  }
  return null
}

function saveOauthTokens(tokens: OAuthTokens, source: string): void {
  const now = new Date().toISOString()
  let path = source
  let data: any
  if (source === CODEX_AUTH_FILE) {
    // Preserve Codex CLI's file structure so its own login keeps working.
    data = JSON.parse(readFileSync(CODEX_AUTH_FILE, "utf-8"))
    data.tokens = { ...data.tokens, ...Object.fromEntries(Object.entries(tokens).filter(([, v]) => v != null)) }
    data.last_refresh = now
  } else {
    mkdirSync(CONFIG_DIR, { recursive: true })
    path = AUTH_FILE
    data = { ...tokens, last_refresh: now }
  }
  writeFileSync(path, JSON.stringify(data, null, 2))
  chmodSync(path, 0o600)
}

async function refreshOauthTokens(tokens: OAuthTokens, source: string): Promise<OAuthTokens> {
  if (!tokens.refresh_token) {
    throw new CliError("OAuth session expired and no refresh token available; run: gpt-image login")
  }
  let result: any
  try {
    result = await post(
      `${OAUTH_ISSUER}/oauth/token`,
      JSON.stringify({
        grant_type: "refresh_token",
        refresh_token: tokens.refresh_token,
        client_id: OAUTH_CLIENT_ID,
      }),
      { "Content-Type": "application/json", ...CODEX_HEADERS },
    )
  } catch (e: any) {
    throw new CliError(`OAuth token refresh failed (${e.message}). Re-authenticate with: gpt-image login`)
  }
  const updated: OAuthTokens = {
    ...tokens,
    access_token: result.access_token,
    refresh_token: result.refresh_token ?? tokens.refresh_token,
    id_token: result.id_token ?? tokens.id_token,
  }
  updated.account_id = updated.account_id ?? deriveAccountId(updated.id_token, updated.access_token)
  saveOauthTokens(updated, source)
  return updated
}

export async function oauthRequest(path: string, payload: unknown): Promise<any> {
  const loaded = loadOauthTokens()
  if (!loaded) {
    throw new CliError(
      "No ChatGPT OAuth session found. Run: gpt-image login\n" +
        "(or log in to Codex CLI, or set OPENAI_API_KEY to use an API key)",
    )
  }
  let { tokens, source } = loaded
  if (tokenNearExpiry(tokens.access_token)) tokens = await refreshOauthTokens(tokens, source)
  const accountId = tokens.account_id ?? deriveAccountId(tokens.id_token, tokens.access_token)
  if (!accountId) {
    throw new CliError("Could not determine ChatGPT account id from OAuth tokens; run: gpt-image login")
  }

  const attempt = (accessToken: string) =>
    post(`${CODEX_BASE}${path}`, JSON.stringify(payload), {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
      "chatgpt-account-id": accountId,
      ...CODEX_HEADERS,
    })

  try {
    return await attempt(tokens.access_token)
  } catch (e: any) {
    if (e.status !== 401) throw e
    tokens = await refreshOauthTokens(tokens, source)
    return attempt(tokens.access_token)
  }
}

export async function login(): Promise<void> {
  const verifier = randomBytes(48).toString("base64url")
  const challenge = createHash("sha256").update(verifier).digest("base64url")
  const state = randomBytes(24).toString("base64url")
  const authUrl =
    `${OAUTH_ISSUER}/oauth/authorize?` +
    new URLSearchParams({
      response_type: "code",
      client_id: OAUTH_CLIENT_ID,
      redirect_uri: OAUTH_REDIRECT,
      scope: "openid profile email offline_access",
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
      id_token_add_organizations: "true",
      codex_cli_simplified_flow: "true",
    })

  let resolveResult!: (r: { code?: string; error?: string }) => void
  const resultPromise = new Promise<{ code?: string; error?: string }>((resolve) => {
    resolveResult = resolve
  })

  let server: ReturnType<typeof Bun.serve>
  try {
    server = Bun.serve({
      port: OAUTH_PORT,
      fetch(req) {
        const url = new URL(req.url)
        if (url.pathname !== "/auth/callback") return new Response("Not found", { status: 404 })
        const q = url.searchParams
        let message: string
        if (q.get("state") !== state) {
          message = "State mismatch; try again."
          resolveResult({ error: "state mismatch" })
        } else if (q.get("code")) {
          message = "Signed in. You can close this tab."
          resolveResult({ code: q.get("code")! })
        } else {
          message = "Sign-in failed or was denied."
          resolveResult({ error: q.get("error") ?? "unknown error" })
        }
        return new Response(`<h1>${message}</h1>`, { headers: { "Content-Type": "text/html" } })
      },
    })
  } catch (e: any) {
    throw new CliError(`Cannot listen on localhost:${OAUTH_PORT} (${e?.message ?? e}). Close whatever is using it and retry.`)
  }

  console.log("Opening browser to sign in with your ChatGPT account...")
  console.log(`If it doesn't open, visit:\n  ${authUrl}`)
  const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "start" : "xdg-open"
  Bun.spawn([opener, authUrl], { stdout: "ignore", stderr: "ignore" }).exited.catch(() => {})

  const timeout = setTimeout(() => resolveResult({ error: "timed out" }), 300_000)
  const result = await resultPromise
  clearTimeout(timeout)
  // Give the browser a moment to receive the response before stopping.
  setTimeout(() => server.stop(true), 500)
  if (!result.code) throw new CliError(`Login failed: ${result.error}`)

  const tokenResp = await post(
    `${OAUTH_ISSUER}/oauth/token`,
    new URLSearchParams({
      grant_type: "authorization_code",
      code: result.code,
      redirect_uri: OAUTH_REDIRECT,
      client_id: OAUTH_CLIENT_ID,
      code_verifier: verifier,
    }).toString(),
    { "Content-Type": "application/x-www-form-urlencoded", ...CODEX_HEADERS },
  )

  const tokens: OAuthTokens = {
    access_token: tokenResp.access_token,
    refresh_token: tokenResp.refresh_token,
    id_token: tokenResp.id_token,
  }
  tokens.account_id = deriveAccountId(tokens.id_token, tokens.access_token)
  if (!tokens.account_id) {
    throw new CliError("Signed in, but no ChatGPT account id found in tokens — does this account have a ChatGPT plan?")
  }
  saveOauthTokens(tokens, AUTH_FILE)
  console.log(`Logged in. Tokens saved to ${AUTH_FILE}`)
}
