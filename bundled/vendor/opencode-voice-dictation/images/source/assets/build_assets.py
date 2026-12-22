#!/usr/bin/env python3
"""Build Product Hunt thumbnail + gallery composites for OpenCode Voice Dictation."""
from PIL import Image, ImageDraw, ImageFilter, ImageFont
import os

BASE = "/home/evious/fran-personal/produchunt"
OUT = os.path.join(BASE, "assets")
os.makedirs(OUT, exist_ok=True)

BG = (11, 11, 15)
WHITE = (242, 243, 247)
MUTED = (156, 160, 171)
ACCENT = (139, 124, 246)
BORDER = (42, 42, 53)

LIB = "/usr/share/fonts/truetype/liberation/"
def font(name, size):
    return ImageFont.truetype(LIB + name, size)

BOLD = "LiberationSans-Bold.ttf"
REG = "LiberationSans-Regular.ttf"

W, H = 1270, 760


def rounded(im, radius):
    mask = Image.new("L", im.size, 0)
    d = ImageDraw.Draw(mask)
    d.rounded_rectangle((0, 0, im.size[0] - 1, im.size[1] - 1), radius=radius, fill=255)
    out = im.convert("RGBA")
    out.putalpha(mask)
    return out


def paste_card(canvas, shot, maxw, maxh, cy=492, radius=14, max_scale=1.0):
    sw, sh = shot.size
    scale = min(maxw / sw, maxh / sh, max_scale)
    nw, nh = int(sw * scale), int(sh * scale)
    img = rounded(shot.resize((nw, nh), Image.LANCZOS).convert("RGB"), radius)
    x = (W - nw) // 2
    y = cy - nh // 2

    sh_layer = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    sd = ImageDraw.Draw(sh_layer)
    sd.rounded_rectangle((x + 6, y + 10, x + nw + 6, y + nh + 10), radius=radius, fill=(0, 0, 0, 170))
    canvas.alpha_composite(sh_layer.filter(ImageFilter.GaussianBlur(18)))

    bd = ImageDraw.Draw(canvas)
    bd.rounded_rectangle((x - 1, y - 1, x + nw, y + nh), radius=radius + 1, outline=BORDER, width=2)
    canvas.alpha_composite(img, (x, y))


def header(canvas, kicker, title, subtitle):
    d = ImageDraw.Draw(canvas)
    d.rounded_rectangle((64, 62, 76, 82), radius=6, fill=ACCENT)
    d.text((90, 60), kicker, font=font(BOLD, 15), fill=ACCENT)
    d.text((64, 100), title, font=font(BOLD, 52), fill=WHITE)
    d.text((64, 172), subtitle, font=font(REG, 22), fill=MUTED)


def canvas():
    im = Image.new("RGBA", (W, H), BG + (255,))
    glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse((W - 520, -320, W + 240, 300), fill=(139, 124, 246, 26))
    im.alpha_composite(glow.filter(ImageFilter.GaussianBlur(120)))
    return im


# ---------- thumbnail ----------
def make_thumb():
    S = 960
    im = Image.new("RGB", (S, S), BG)
    d = ImageDraw.Draw(im)

    # purple radial glow
    for i in range(80, 0, -1):
        r = int(S * 0.60 * i / 80)
        t = i / 80
        col = (int(11 + 40 * (1 - t)), int(11 + 26 * (1 - t)), int(15 + 80 * (1 - t)))
        d.ellipse((S // 2 - r, S // 2 - r, S // 2 + r, S // 2 + r), fill=col)

    c = S // 2
    heights = [0.12, 0.22, 0.34, 0.50, 0.68, 0.50, 0.34, 0.22, 0.12]
    bw = int(S * 0.052)
    gap = int(S * 0.026)
    total = len(heights) * bw + (len(heights) - 1) * gap
    x = c - total // 2
    for i, hf in enumerate(heights):
        hh = int(S * hf)
        # gradient white -> accent by distance from center
        k = abs(i - (len(heights) - 1) / 2) / ((len(heights) - 1) / 2)
        col = tuple(int(WHITE[j] * (1 - k) + ACCENT[j] * k) for j in range(3))
        d.rounded_rectangle((x, c - hh // 2, x + bw, c + hh // 2), radius=bw // 2, fill=col)
        x += bw + gap

    im = im.resize((240, 240), Image.LANCZOS)
    im.save(os.path.join(OUT, "thumb.png"), "PNG")
    print("thumb.png")


# ---------- gallery ----------
def gallery_hero():
    im = canvas()
    header(im, "OPENCODE VOICE DICTATION", "Just say what you want.",
           "Dictate the prompt. Hear the answer. Never leave the editor.")
    shot = Image.open(os.path.join(BASE, "opencode-en/Captura de pantalla 2026-11-30 211917.png"))
    crop = shot.crop((0, 40, 811, 194))
    paste_card(im, crop, 1060, 320, cy=500, max_scale=1.35)
    im.convert("RGB").save(os.path.join(OUT, "gallery-1-hero.png"), "PNG")
    print("gallery-1-hero")


def gallery_language():
    im = canvas()
    header(im, "OPENCODE VOICE DICTATION", "English, Spanish, Portuguese.",
           "Switch the whole interface language from OpenCode Settings.")
    shot = Image.open(os.path.join(BASE, "opencode-en/Captura de pantalla 2026-11-30 202429.png"))
    shot = shot.crop((0, 0, 806, 332))  # Interface language + engine, stops before personal path
    paste_card(im, shot, 806, 340, cy=500)
    im.convert("RGB").save(os.path.join(OUT, "gallery-2-language.png"), "PNG")
    print("gallery-4")


def gallery_states():
    im = canvas()
    header(im, "DICTATION", "Dictate, transcribe, done.",
           "Press once. Text lands at your cursor and is never sent automatically.")
    files = [
        ("opencode-en/Captura de pantalla 2026-11-30 202208.png", "Dictate"),
        ("opencode-en/Captura de pantalla 2026-11-30 202352.png", "Recording"),
        ("opencode-en/Captura de pantalla 2026-11-30 202328.png", "Transcribing"),
    ]
    y = 250
    d = ImageDraw.Draw(im)
    f_lbl = font(BOLD, 18)
    for path, label in files:
        shot = Image.open(os.path.join(BASE, path)).convert("RGB")
        crop = shot.crop((6, 4, 262, 66))
        crop = crop.resize((crop.width * 2, crop.height * 2), Image.LANCZOS)
        crop = rounded(crop, 10)
        d.text((88, y + 28), label, font=f_lbl, fill=WHITE)
        sh = Image.new("RGBA", im.size, (0, 0, 0, 0))
        sd = ImageDraw.Draw(sh)
        sd.rounded_rectangle((470, y + 6, 470 + crop.width, y + 6 + crop.height), radius=10, fill=(0, 0, 0, 160))
        im.alpha_composite(sh.filter(ImageFilter.GaussianBlur(14)))
        d.rounded_rectangle((469, y - 1, 470 + crop.width, y + crop.height), radius=11, outline=BORDER, width=2)
        im.alpha_composite(crop, (470, y))
        y += crop.height + 44
    im.convert("RGB").save(os.path.join(OUT, "gallery-3-states.png"), "PNG")
    print("gallery-2")


def gallery_tui():
    im = canvas()
    header(im, "TUI", "Voice in your terminal too.",
           "/dictado, /leer and /pausar, with local whisper.cpp on Linux.")
    shot = Image.open(os.path.join(BASE, "opencode-tui/Captura de pantalla 2026-11-30 203436.png"))
    crop = shot.crop((495, 72, 940, 452))
    paste_card(im, crop, 640, 500, cy=500, max_scale=1.5)
    im.convert("RGB").save(os.path.join(OUT, "gallery-4-tui-settings.png"), "PNG")
    print("gallery-4")


def gallery_tui_composer():
    im = canvas()
    header(im, "TUI", "Dictate without leaving the shell.",
           "The same controls sit right above your prompt.")
    shot = Image.open(os.path.join(BASE, "opencode-tui/Captura de pantalla 2026-11-30 203344.png"))
    crop = shot.crop((12, 565, shot.width - 6, 720))
    paste_card(im, crop, 1150, 320, cy=480)
    im.convert("RGB").save(os.path.join(OUT, "gallery-4-tui-composer.png"), "PNG")
    print("gallery-4")


make_thumb()
gallery_hero()
gallery_language()
gallery_states()
gallery_tui()
