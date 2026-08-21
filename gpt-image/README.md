# gpt-image

CLI for `gpt-image-2`: generate and edit images using an OpenAI API key, a ChatGPT subscription (OAuth, the same route Codex CLI uses), or the optional Atlas Cloud provider.

```bash
# with an API key
export OPENAI_API_KEY=sk-...
bunx gpt-image generate "a watercolor red fox" -o fox.png

# or with a ChatGPT subscription (no API key needed)
bunx gpt-image login
bunx gpt-image generate "a watercolor red fox" -o fox.png

# edit / combine images
bunx gpt-image edit "make the sky a sunset" -i photo.jpg -o edited.png

# use Atlas Cloud's asynchronous gpt-image-2 route
export ATLASCLOUD_API_KEY=your-key
bunx gpt-image generate "a watercolor red fox" -o fox.png --provider atlas
```

Run `bunx gpt-image --help` for all options (size, quality, formats, masks, multiple reference images).

## Auth

- **API key**: `OPENAI_API_KEY` env var (Bun also auto-loads a `.env` from the working directory). `OPENAI_BASE_URL` points at proxies/compatible providers. Takes precedence when set; `--oauth` forces OAuth.
- **ChatGPT subscription**: `gpt-image login` stores tokens in `~/.config/gpt-image/auth.json`; an existing Codex CLI login (`~/.codex/auth.json`) is reused automatically. Uses your plan's quota instead of API billing. Unofficial route — masks, jpeg/webp output, and compression are unavailable in this mode, and OpenAI could change it at any time.
- **Atlas Cloud**: `ATLASCLOUD_API_KEY` plus `--provider atlas`. Uses Atlas Cloud's `gpt-image-2` generation/edit routes and bounded prediction polling. Atlas mode supports one image per request, PNG/JPEG, and up to 10 edit inputs; masks, WebP, compression, and `--oauth` are rejected.

Requires [Bun](https://bun.sh) ≥ 1.0.
