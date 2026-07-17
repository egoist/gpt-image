---
name: gpt-image
description: Generate or edit images with OpenAI's gpt-image-2 model via the Images API. Use this skill whenever the user wants to create any kind of image — artwork, illustrations, logos, icons, photos, banners, diagrams-as-art, wallpapers, product mockups — or wants to edit, retouch, restyle, combine, or add/remove things from an existing image, even if they don't name the model. Trigger on phrases like "generate an image", "make a picture of", "draw", "create a logo", "edit this photo", "remove the background object", "change the style of this image".
---

# GPT Image (gpt-image-2)

Generate and edit images with OpenAI's `gpt-image-2` model using the bundled zero-dependency script `scripts/gpt_image.py` (Python 3 stdlib only). Run it with `python3`.

## Prerequisites

An OpenAI API key is required, provided either way:

- `OPENAI_API_KEY` environment variable, or
- a `.env` file in this skill's root directory (next to SKILL.md) with `OPENAI_API_KEY=sk-...` — the script loads it automatically; real env vars take precedence.

If neither is set the script exits with a clear error — relay it and ask the user to configure a key rather than guessing.

**Custom API endpoints** (proxies, gateways, OpenAI-compatible providers): set `OPENAI_BASE_URL` (env var or `.env`), e.g. `https://my-proxy.example.com/v1`. Defaults to `https://api.openai.com/v1`.

Each image costs real money (roughly $0.01–0.25 depending on quality and size), so default to a single image at `auto` quality unless the user asks for drafts (use `--quality low`) or final assets (use `--quality high`), and don't silently regenerate many variations.

## Generating images

```bash
python3 scripts/gpt_image.py generate "<prompt>" -o output.png [options]
```

Examples:

```bash
# Simple generation, model picks size/quality
python3 scripts/gpt_image.py generate "a watercolor red fox in snowy forest" -o fox.png

# High-quality landscape banner
python3 scripts/gpt_image.py generate "minimalist hero banner for a coffee brand" \
  -o banner.png --size 1536x1024 --quality high

# Three quick draft variations as jpeg
python3 scripts/gpt_image.py generate "flat vector cat logo" \
  -o logo.jpg -n 3 --quality low --format jpeg
```

## Editing images

```bash
python3 scripts/gpt_image.py edit "<prompt>" -i input.png -o output.png [options]
```

- Repeat `-i` to pass multiple reference images; the first is the base image, later ones serve as references the prompt can mention ("put the logo from the second image on the mug").
- `--mask mask.png` restricts edits: the mask must be a PNG with an alpha channel, same dimensions as the base image; **transparent** areas are the ones to be edited. Masking is guidance-based — the model may not follow the exact shape, so also describe the region in the prompt.
- gpt-image-2 always processes input images at high fidelity; there is no `input_fidelity` parameter to set.

Examples:

```bash
# Restyle a photo
python3 scripts/gpt_image.py edit "convert to Studio Ghibli anime style" -i photo.jpg -o ghibli.png

# Targeted edit with a mask
python3 scripts/gpt_image.py edit "add a pink flamingo floating in the pool" \
  -i backyard.png --mask pool-mask.png -o out.png

# Combine references
python3 scripts/gpt_image.py edit "gift basket containing all these items" \
  -i basket.png -i soap.png -i candle.png -o basket-full.png
```

## Options reference (both subcommands)

| Option | Values | Notes |
|---|---|---|
| `--size` | `WIDTHxHEIGHT` or `auto` (default) | Arbitrary sizes: both dimensions multiples of 16, max edge 3840px, aspect ratio at most 3:1, total pixels between 655,360 and 8,294,400. Common: 1024x1024, 1536x1024, 1024x1536, 2048x2048, 3840x2160. Outputs above 2560x1440 are experimental. |
| `--quality` | `low` / `medium` / `high` / `auto` (default) | low = fast drafts, high = final assets (slower, pricier) |
| `-n` | 1–10 | Number of images; multi-image outputs get `-1`, `-2`… suffixes |
| `--format` | `png` (default) / `jpeg` / `webp` | Use jpeg/webp for smaller files |
| `--compression` | 0–100 | jpeg/webp only |

## Model constraints to keep in mind

- **No transparent backgrounds** — gpt-image-2 does not support them. If the user needs transparency (e.g. a logo cutout), generate on a plain solid background and tell them the limitation, or offer to post-process.
- No streaming of partial images through this script; calls can take 30s–2min at high quality, which is normal — don't kill the process early (the script allows up to 10 minutes).
- The response may include a `revised_prompt` (the model's expanded interpretation), which the script prints — useful for iterating.

## Workflow tips

- Write prompts with concrete visual language: subject, style/medium, composition, lighting, color palette, and any text to render (put exact text in quotes; text rendering is improved but still imperfect).
- After generating, view the result yourself with the Read tool (it renders images) and confirm it matches the request before declaring success; offer one targeted revision pass if something is off.
- For edits of the user's own files, never overwrite the original — always write to a new output path.
