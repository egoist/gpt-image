#!/usr/bin/env python3
"""Generate or edit images with OpenAI's gpt-image-2 model.

Zero-dependency (stdlib only). Requires the OPENAI_API_KEY environment variable.

Usage:
  gpt_image.py generate "a red fox in the snow" -o fox.png
  gpt_image.py generate "product banner" -o banner.png --size 1536x1024 --quality high
  gpt_image.py edit "make the sky a sunset" -i photo.png -o edited.png
  gpt_image.py edit "add a flamingo to the pool" -i photo.png --mask mask.png -o out.png
"""

import argparse
import base64
import json
import mimetypes
import os
import sys
import urllib.error
import urllib.request
import uuid

def load_dotenv():
    """Load KEY=VALUE pairs from a .env file in the skill root (parent of scripts/).

    Real environment variables take precedence over .env values.
    """
    skill_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    path = os.path.join(skill_root, ".env")
    if not os.path.isfile(path):
        return
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, _, value = line.partition("=")
            key, value = key.strip(), value.strip().strip("'\"")
            if key and key not in os.environ:
                os.environ[key] = value


load_dotenv()

API_BASE = os.environ.get("OPENAI_BASE_URL", "https://api.openai.com/v1").rstrip("/")
MODEL = "gpt-image-2"


def api_key():
    key = os.environ.get("OPENAI_API_KEY")
    if not key:
        sys.exit(
            "Error: OPENAI_API_KEY is not set. Export it, or put it in a .env file\n"
            "in the skill directory:\n"
            "  OPENAI_API_KEY=sk-..."
        )
    return key


def request(url, data, content_type):
    req = urllib.request.Request(
        url,
        data=data,
        headers={
            "Authorization": f"Bearer {api_key()}",
            "Content-Type": content_type,
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=600) as resp:
            return json.load(resp)
    except urllib.error.HTTPError as e:
        try:
            detail = json.load(e)["error"]["message"]
        except Exception:
            detail = e.read().decode("utf-8", "replace")[:500]
        sys.exit(f"API error (HTTP {e.code}): {detail}")
    except urllib.error.URLError as e:
        sys.exit(f"Network error: {e.reason}")


def multipart(fields, files):
    """Encode fields (name -> str) and files (name -> path) as multipart/form-data."""
    boundary = uuid.uuid4().hex
    body = bytearray()
    for name, value in fields.items():
        body += (
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="{name}"\r\n\r\n'
            f"{value}\r\n"
        ).encode()
    for name, path in files:
        ctype = mimetypes.guess_type(path)[0] or "application/octet-stream"
        with open(path, "rb") as f:
            content = f.read()
        body += (
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="{name}"; '
            f'filename="{os.path.basename(path)}"\r\n'
            f"Content-Type: {ctype}\r\n\r\n"
        ).encode()
        body += content + b"\r\n"
    body += f"--{boundary}--\r\n".encode()
    return bytes(body), f"multipart/form-data; boundary={boundary}"


def save_images(result, output, fmt):
    ext = {"png": ".png", "jpeg": ".jpg", "webp": ".webp"}[fmt]
    root, out_ext = os.path.splitext(output)
    if not out_ext:
        out_ext = ext
    images = result.get("data", [])
    if not images:
        sys.exit(f"No images in response: {json.dumps(result)[:500]}")
    saved = []
    for i, item in enumerate(images):
        path = f"{root}{out_ext}" if len(images) == 1 else f"{root}-{i + 1}{out_ext}"
        with open(path, "wb") as f:
            f.write(base64.b64decode(item["b64_json"]))
        saved.append(path)
        print(f"Saved: {path}")
        if item.get("revised_prompt"):
            print(f"Revised prompt: {item['revised_prompt']}")
    usage = result.get("usage")
    if usage:
        print(f"Usage: {json.dumps(usage)}")
    return saved


def common_fields(args):
    fields = {"model": MODEL, "prompt": args.prompt, "n": str(args.n)}
    if args.size != "auto":
        fields["size"] = args.size
    if args.quality != "auto":
        fields["quality"] = args.quality
    if args.format != "png":
        fields["output_format"] = args.format
    if args.compression is not None:
        fields["output_compression"] = str(args.compression)
    return fields


def cmd_generate(args):
    payload = common_fields(args)
    if payload.get("n"):
        payload["n"] = int(payload["n"])
    if "output_compression" in payload:
        payload["output_compression"] = int(payload["output_compression"])
    result = request(
        f"{API_BASE}/images/generations",
        json.dumps(payload).encode(),
        "application/json",
    )
    save_images(result, args.output, args.format)


def cmd_edit(args):
    for path in args.image + ([args.mask] if args.mask else []):
        if not os.path.isfile(path):
            sys.exit(f"Error: file not found: {path}")
    files = [("image[]", p) for p in args.image]
    if args.mask:
        files.append(("mask", args.mask))
    body, ctype = multipart(common_fields(args), files)
    result = request(f"{API_BASE}/images/edits", body, ctype)
    save_images(result, args.output, args.format)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)

    def add_common(p):
        p.add_argument("prompt", help="Text prompt")
        p.add_argument("-o", "--output", required=True, help="Output file path")
        p.add_argument(
            "--size",
            default="auto",
            help="WIDTHxHEIGHT (multiples of 16, ratio <= 3:1) or 'auto'",
        )
        p.add_argument(
            "--quality",
            default="auto",
            choices=["low", "medium", "high", "auto"],
        )
        p.add_argument("-n", type=int, default=1, help="Number of images (1-10)")
        p.add_argument(
            "--format",
            default="png",
            choices=["png", "jpeg", "webp"],
            help="Output image format",
        )
        p.add_argument(
            "--compression",
            type=int,
            help="0-100, for jpeg/webp only",
        )

    gen = sub.add_parser("generate", help="Generate images from a text prompt")
    add_common(gen)
    gen.set_defaults(func=cmd_generate)

    edit = sub.add_parser("edit", help="Edit or combine existing images")
    add_common(edit)
    edit.add_argument(
        "-i",
        "--image",
        action="append",
        required=True,
        help="Input image (repeat for multiple reference images; first is the base)",
    )
    edit.add_argument(
        "--mask",
        help="PNG mask with alpha channel; transparent areas are edited (applies to first image)",
    )
    edit.set_defaults(func=cmd_edit)

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
