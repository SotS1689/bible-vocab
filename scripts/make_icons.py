#!/usr/bin/env python3
"""Draws the app icons (needs Pillow and a Windows font with Hebrew and Greek, e.g. Times New Roman)."""
import os
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "web", "icons")
os.makedirs(OUT, exist_ok=True)
FONT = r"C:\Windows\Fonts\times.ttf"
BLUE, GOLD, PAPER = (110, 42, 28), (222, 183, 98), (246, 238, 216)  # oxblood tile, gold alef, vellum alpha


def font(size):
    return ImageFont.truetype(FONT, size)


def fit(ch, ink_h):
    """A font size at which `ch` is `ink_h` tall (ink, not text line); returns (font, bbox)."""
    size = ink_h
    for _ in range(3):
        l, t, r, b = font(max(8, int(size))).getbbox(ch, anchor="ls")
        size = size * ink_h / (b - t)
    f = font(max(8, int(size)))
    return f, f.getbbox(ch, anchor="ls")


def pair(d, cx, cy, ink_h, gap):
    """Alef and alpha: same ink height, vertically centred together, the pair centred on cx."""
    items = [(ch,) + fit(ch, ink_h) + (col,) for ch, col in (("\u05d0", GOLD), ("\u03b1", PAPER))]
    widths = [bb[2] - bb[0] for _, _, bb, _ in items]
    x = cx - (sum(widths) + gap) / 2
    for (ch, f, bb, col), w in zip(items, widths):
        d.text((x - bb[0], cy - (bb[1] + bb[3]) / 2), ch, font=f, fill=col, anchor="ls")
        x += w + gap


def icon(size, pad=0.0, rounded=True):
    """Blue tile with a Hebrew alef and a Greek alpha, same height, side by side, centred."""
    img = Image.new("RGBA", (size, size), BLUE)
    d = ImageDraw.Draw(img)
    s = size * (1 - 2 * pad)
    pair(d, size / 2, size / 2, s * 0.36, s * 0.10)
    if rounded:
        mask = Image.new("L", (size, size), 0)
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, size - 1, size - 1], radius=int(size * 0.2), fill=255)
        img.putalpha(mask)
    return img


icon(512).save(os.path.join(OUT, "icon-512.png"))
icon(192).save(os.path.join(OUT, "icon-192.png"))
icon(512, pad=0.12, rounded=False).save(os.path.join(OUT, "icon-maskable-512.png"))
icon(180, rounded=False).convert("RGB").save(os.path.join(OUT, "apple-touch-icon.png"))
icon(48).save(os.path.join(OUT, "favicon.png"))

# Link-preview card, 1200x630
og = Image.new("RGB", (1200, 630), BLUE)
d = ImageDraw.Draw(og)
pair(d, 600, 235, 230, 90)
d.text((600, 470), "Bible Vocab", font=font(96), fill=PAPER, anchor="mm")
d.text((600, 555), "Free Hebrew and Greek flashcards", font=font(44), fill=(226, 205, 160), anchor="mm")
og.save(os.path.join(OUT, "og.png"))
print("icons written to", OUT)
