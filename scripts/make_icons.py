#!/usr/bin/env python3
"""Draws the app icons (needs Pillow and a Windows font with Hebrew and Greek, e.g. Times New Roman)."""
import os
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "web", "icons")
os.makedirs(OUT, exist_ok=True)
FONT = r"C:\Windows\Fonts\times.ttf"
BLUE, GOLD, PAPER = (43, 76, 126), (232, 190, 80), (246, 244, 239)


def font(size):
    return ImageFont.truetype(FONT, size)


def icon(size, pad=0.0, rounded=True):
    """Blue tile with a Hebrew alef and a Greek alpha. `pad` shrinks the art for maskable icons."""
    img = Image.new("RGBA", (size, size), BLUE)
    d = ImageDraw.Draw(img)
    s = size * (1 - 2 * pad)
    off = size * pad
    # Two letters side by side, centred
    f = font(int(s * 0.58))
    for ch, cx, col in (("\u05d0", 0.30, GOLD), ("\u03b1", 0.72, PAPER)):
        d.text((off + s * cx, off + s * 0.52), ch, font=f, fill=col, anchor="mm")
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
d.text((300, 250), "\u05d0", font=font(300), fill=GOLD, anchor="mm")
d.text((900, 250), "\u03b1", font=font(300), fill=PAPER, anchor="mm")
d.text((600, 470), "Bible Vocab", font=font(96), fill=PAPER, anchor="mm")
d.text((600, 555), "Free Hebrew and Greek flashcards", font=font(44), fill=(200, 212, 232), anchor="mm")
og.save(os.path.join(OUT, "og.png"))
print("icons written to", OUT)
