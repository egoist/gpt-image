# gpt-image

CLI for OpenAI's `gpt-image-2`: generate and edit images using either an API key or a ChatGPT subscription (OAuth, the same route Codex CLI uses).

```bash
# with an API key
export OPENAI_API_KEY=sk-...
bunx gpt-image generate "a watercolor red fox" -o fox.png

# or with a ChatGPT subscription (no API key needed)
bunx gpt-image login
bunx gpt-image generate "a watercolor red fox" -o fox.png

# edit / combine images
bunx gpt-image edit "make the sky a sunset" -i photo.jpg -o edited.png
```

Run `bunx gpt-image --help` for all options (size, quality, formats, masks, multiple reference images).

## Auth

- **API key**: `OPENAI_API_KEY` env var (Bun also auto-loads a `.env` from the working directory). `OPENAI_BASE_URL` points at proxies/compatible providers. Takes precedence when set; `--oauth` forces OAuth.
- **ChatGPT subscription**: `gpt-image login` stores tokens in `~/.config/gpt-image/auth.json`; an existing Codex CLI login (`~/.codex/auth.json`) is reused automatically. Uses your plan's quota instead of API billing. Unofficial route — masks, jpeg/webp output, and compression are unavailable in this mode, and OpenAI could change it at any time.

Requires [Bun](https://bun.sh) ≥ 1.0.
