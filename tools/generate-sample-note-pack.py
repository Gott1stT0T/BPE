#!/usr/bin/env python3
"""Generate the original BPE Neon sample Phira/prpr note pack.

Requires Pillow. Run from the repository root:
    python tools/generate-sample-note-pack.py
"""
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "note-packs" / "bpe-neon-sample"
ZIP_PATH = ROOT / "assets" / "note-packs" / "bpe-neon-sample.zip"
OUT.mkdir(parents=True, exist_ok=True)

SCALE = 3
CYAN = (68, 232, 255)
MINT = (105, 255, 212)
PINK = (255, 112, 219)
WHITE = (255, 255, 255)


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def gradient_image(width, height, left, mid, right):
    image = Image.new("RGB", (width, height))
    pixels = image.load()
    for x in range(width):
        t = x / max(1, width - 1)
        color = lerp(left, mid, t * 2) if t < 0.5 else lerp(mid, right, (t - 0.5) * 2)
        for y in range(height):
            pixels[x, y] = color
    return image


def neon_bar(width, height, radius, left, mid, right, glow=16, chevron=False):
    w, h = width * SCALE, height * SCALE
    canvas = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    gradient = gradient_image(w, h, left, mid, right).convert("RGBA")
    mask = Image.new("L", (w, h), 0)
    ImageDraw.Draw(mask).rounded_rectangle((5 * SCALE, 5 * SCALE, w - 5 * SCALE, h - 5 * SCALE), radius=radius * SCALE, fill=255)
    core = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    core.paste(gradient, (0, 0), mask)
    glow_alpha = core.getchannel("A").filter(ImageFilter.GaussianBlur(glow * SCALE))
    glow_layer = Image.new("RGBA", (w, h), (93, 232, 255, 0))
    glow_layer.putalpha(glow_alpha.point(lambda value: int(value * 0.52)))
    canvas.alpha_composite(glow_layer)
    canvas.alpha_composite(core)
    line_mask = Image.new("L", (w, h), 0)
    ImageDraw.Draw(line_mask).rounded_rectangle(
        (58 * SCALE, h // 2 - 3 * SCALE, w - 58 * SCALE, h // 2 + 3 * SCALE),
        radius=3 * SCALE, fill=255,
    )
    line = Image.new("RGBA", (w, h), (255, 255, 255, 0))
    line.putalpha(line_mask.point(lambda value: int(value * 0.82)))
    canvas.alpha_composite(line)
    if chevron:
        draw = ImageDraw.Draw(canvas)
        for direction in (-1, 1):
            cx = w // 2 + direction * (w // 2 - 40 * SCALE)
            cy = h // 2 - 26 * SCALE
            points = [
                (cx, cy),
                (cx + direction * 28 * SCALE, cy + 26 * SCALE),
                (cx + direction * 10 * SCALE, cy + 26 * SCALE),
            ]
            draw.polygon(points, fill=(255, 255, 255, 220))
    return canvas.resize((width, height), Image.Resampling.LANCZOS)


click = neon_bar(300, 80, 32, CYAN, WHITE, PINK)
click.save(OUT / "click.png")
click_mh = click.copy()
draw = ImageDraw.Draw(click_mh)
draw.rounded_rectangle((66, 26, 234, 32), radius=3, fill=(255, 255, 255, 105))
draw.rounded_rectangle((66, 48, 234, 54), radius=3, fill=(255, 255, 255, 105))
click_mh.save(OUT / "click_mh.png")

drag = neon_bar(300, 52, 22, MINT, WHITE, CYAN, glow=12)
drag.save(OUT / "drag.png")
drag_mh = drag.copy()
ImageDraw.Draw(drag_mh).rounded_rectangle((90, 23, 210, 29), radius=3, fill=(255, 255, 255, 150))
drag_mh.save(OUT / "drag_mh.png")

flick = neon_bar(300, 110, 34, PINK, WHITE, CYAN, glow=14, chevron=True)
flick.save(OUT / "flick.png")
flick_mh = flick.copy()
ImageDraw.Draw(flick_mh).rounded_rectangle((80, 52, 220, 58), radius=3, fill=(255, 255, 255, 125))
flick_mh.save(OUT / "flick_mh.png")


def hold_atlas(accent, mh=False):
    width, height = 300, 900
    w, h = width * SCALE, height * SCALE
    mask = Image.new("L", (w, h), 0)
    ImageDraw.Draw(mask).rounded_rectangle((30 * SCALE, 0, w - 30 * SCALE, h), radius=28 * SCALE, fill=255)
    # The tail is the square-cut far end; the head keeps the rounded end.
    ImageDraw.Draw(mask).rectangle((30 * SCALE, 0, w - 30 * SCALE, h // 2), fill=255)
    body = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    pixels = body.load()
    for y in range(h):
        t = y / max(1, h - 1)
        center = lerp(accent, (255, 255, 255), 0.56)
        color = lerp(accent, center, 0.35 + 0.42 * (1 - abs(t - 0.5) * 2))
        for x in range(w):
            edge = abs(x / (w - 1) - 0.5) * 2
            falloff = max(0.0, 1.0 - edge ** 1.7)
            pixels[x, y] = (*color, int(255 * min(1.0, 0.2 + falloff)))
    image = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    image.paste(body, (0, 0), mask)
    if mh:
        overlay = ImageDraw.Draw(image)
        for offset in (26, 40):
            overlay.line((offset * SCALE, 0, offset * SCALE, h), fill=(255, 255, 255, 70), width=2 * SCALE)
            overlay.line((w - offset * SCALE, 0, w - offset * SCALE, h), fill=(255, 255, 255, 70), width=2 * SCALE)
    return image.resize((width, height), Image.Resampling.LANCZOS)


hold = hold_atlas((79, 231, 255))
hold.save(OUT / "hold.png")
hold_mh = hold_atlas((255, 122, 222), True)
hold_mh.save(OUT / "hold_mh.png")


def hit_effect_atlas():
    size = 128
    canvas = Image.new("RGBA", (size * 4, size * 4), (0, 0, 0, 0))
    for frame in range(16):
        progress = frame / 15
        radius = 20 + 32 * progress
        alpha = int(235 * (1 - progress) ** 1.4)
        cell = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        draw = ImageDraw.Draw(cell)
        draw.ellipse(
            (size / 2 - radius, size / 2 - radius, size / 2 + radius, size / 2 + radius),
            outline=(*CYAN, alpha), width=max(1, int(4 * (1 - progress * 0.7))),
        )
        draw.ellipse(
            (size / 2 - radius * 0.58, size / 2 - radius * 0.58, size / 2 + radius * 0.58, size / 2 + radius * 0.58),
            outline=(*PINK, int(alpha * 0.8)), width=2,
        )
        spark = max(1, 9 * (1 - progress))
        draw.line((size / 2 - spark, size / 2, size / 2 + spark, size / 2), fill=(*WHITE, alpha), width=2)
        draw.line((size / 2, size / 2 - spark, size / 2, size / 2 + spark), fill=(*WHITE, alpha), width=2)
        canvas.alpha_composite(cell, ((frame % 4) * size, (frame // 4) * size))
    return canvas


hit_effect_atlas().save(OUT / "hit_fx.png")

(OUT / "info.yml").write_text(
    "\n".join([
        "name: BPE Neon Sample",
        "author: \"BPE contributors\"",
        "description: \"Original neon sample pack for BPE (Phira / prpr compatible).\"",
        "holdAtlas: [80, 80]",
        "holdAtlasMH: [80, 80]",
        "holdRepeat: true",
        "holdKeepHead: true",
        "hitFx: [4, 4]",
        "hitFxDuration: 0.45",
        "hitFxScale: 1.0",
        "hitFxRotate: false",
        "hitFxTinted: false",
        "hideParticles: true",
        "",
    ]),
    encoding="utf-8",
)

with ZipFile(ZIP_PATH, "w", ZIP_DEFLATED) as archive:
    for path in sorted(OUT.iterdir()):
        if path.is_file():
            archive.write(path, path.name)
print(f"Wrote {ZIP_PATH}")
