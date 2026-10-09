"""
Generate the app icon, Android adaptive icon, splash, favicon and notification
icon from the brand logo (assets/images/manoktek-logo.png).

    python scripts/generate-app-icons.py

Icons use only the "MT" mark (the wordmark is unreadable at icon size); the
splash uses the full logo with its tagline. Re-run after changing the logo.
Requires Pillow.
"""
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
IMAGES = ROOT / "assets" / "images"
LOGO = IMAGES / "manoktek-logo.png"

CREAM = (246, 243, 234, 255)  # splash / icon background (#F6F3EA, matches app.json)
PLATE = (255, 255, 255, 255)  # light plate behind the logo on dark backgrounds


def content_box(im: Image.Image, top: int = 0, bottom: int | None = None, threshold: int = 20):
    """Bounding box of non-transparent pixels between rows top..bottom."""
    alpha = im.getchannel("A").point(lambda v: 255 if v > threshold else 0)
    region = alpha.crop((0, top, im.width, bottom or im.height))
    l, t, r, b = region.getbbox()
    return l, t + top, r, b + top


def mark_rows(im: Image.Image):
    """First block of rows with content = the MT mark (text blocks follow below it)."""
    alpha = im.getchannel("A")
    rows = [any(alpha.getpixel((x, y)) > 20 for x in range(0, im.width, 2)) for y in range(im.height)]
    start = rows.index(True)
    end = start
    while end < len(rows) and rows[end]:
        end += 1
    return start, end


def fit(src: Image.Image, size: int) -> Image.Image:
    """Scale src so its longer side is `size` (high-quality resampling)."""
    scale = size / max(src.size)
    return src.resize((max(1, round(src.width * scale)), max(1, round(src.height * scale))), Image.LANCZOS)


def centered(src: Image.Image, canvas: int, fraction: float, background=(0, 0, 0, 0)) -> Image.Image:
    out = Image.new("RGBA", (canvas, canvas), background)
    art = fit(src, round(canvas * fraction))
    out.alpha_composite(art, ((canvas - art.width) // 2, (canvas - art.height) // 2))
    return out


def silhouette(src: Image.Image) -> Image.Image:
    """White shape with the original alpha (Android monochrome / notification icons)."""
    white = Image.new("RGBA", src.size, (255, 255, 255, 255))
    white.putalpha(src.getchannel("A"))
    return white


def main():
    logo = Image.open(LOGO).convert("RGBA")
    top, bottom = mark_rows(logo)
    mark = logo.crop(content_box(logo, top, bottom))
    full = logo.crop(content_box(logo))

    # iOS / store icon: opaque, mark centred on cream.
    centered(mark, 1024, 0.62, CREAM).convert("RGB").save(IMAGES / "icon.png")

    # Android adaptive icon: the launcher masks to ~66% of the canvas, so keep the mark well inside.
    centered(mark, 1024, 0.48).save(IMAGES / "android-icon-foreground.png")
    Image.new("RGBA", (1024, 1024), CREAM).save(IMAGES / "android-icon-background.png")
    centered(silhouette(mark), 1024, 0.48).save(IMAGES / "android-icon-monochrome.png")

    # Splash (light): full logo with tagline on transparent; app.json sets the background.
    centered(full, 1024, 0.9).save(IMAGES / "splash-icon.png")

    # Splash (dark): the navy lettering disappears on the dark background, so put it on a light plate.
    plate = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
    art = fit(full, 760)
    x, y = (1024 - art.width) // 2, (1024 - art.height) // 2
    pad = 64
    ImageDraw.Draw(plate).rounded_rectangle((x - pad, y - pad, x + art.width + pad, y + art.height + pad), radius=96, fill=PLATE)
    plate.alpha_composite(art, (x, y))
    plate.save(IMAGES / "splash-icon-dark.png")

    # Web favicon.
    centered(mark, 48, 0.9, CREAM).save(IMAGES / "favicon.png")

    # Android status-bar notification icon: white silhouette on transparent (Android tints it).
    centered(silhouette(mark), 96, 0.84).save(IMAGES / "notification-icon.png")

    print("Wrote icon, adaptive icon, splash (light/dark), favicon and notification icon to", IMAGES)


if __name__ == "__main__":
    main()
