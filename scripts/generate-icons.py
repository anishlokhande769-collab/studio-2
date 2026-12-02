"""Generate crisp #0D1117 + #E5A93C golden Bansuri & waveform icons for Android mipmaps."""

import math
import os
from PIL import Image, ImageDraw, ImageFilter

RES_DIR = os.path.join("android", "app", "src", "main", "res")

DENSITIES = {
    "mdpi": (48, 108),
    "hdpi": (72, 162),
    "xhdpi": (96, 216),
    "xxhdpi": (144, 324),
    "xxxhdpi": (192, 432),
}

BG = (13, 17, 23, 255)          # #0D1117
SURFACE_RING = (28, 32, 38, 255) # #1C2026
GOLD = (229, 169, 60, 255)      # #E5A93C
GOLD_LIGHT = (255, 222, 173, 255) # #FFDEAD
GOLD_DARK = (138, 92, 20, 255)
HOLE_DARK = (13, 17, 23, 255)


def draw_bansuri_artwork(size: int, transparent_bg: bool = False) -> Image.Image:
    # Oversample 4x for razor-sharp anti-aliasing
    scale = 4
    S = size * scale
    canvas = Image.new("RGBA", (S, S), (0, 0, 0, 0) if transparent_bg else BG)

    if not transparent_bg:
        # Subtle warm radial stage glow in center
        glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
        gd = ImageDraw.Draw(glow)
        cx, cy = S // 2, S // 2
        r = int(S * 0.44)
        gd.ellipse((cx - r, cy - r, cx + r, cy + r), fill=(229, 169, 60, 26))
        glow = glow.filter(ImageFilter.GaussianBlur(radius=S * 0.08))
        canvas = Image.alpha_composite(canvas, glow)

        # Subtle outer amber hairline ring
        ring_draw = ImageDraw.Draw(canvas)
        pad = int(S * 0.08)
        ring_draw.rounded_rectangle(
            (pad, pad, S - pad, S - pad),
            radius=int(S * 0.22),
            outline=(229, 169, 60, 65),
            width=max(2, int(S * 0.012)),
        )

    # Artwork layer (scaled inside adaptive safe-zone ~62% when foreground)
    art = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ad = ImageDraw.Draw(art)

    margin_factor = 0.62 if transparent_bg else 0.78
    cx, cy = S * 0.5, S * 0.5

    # 1. Golden Waveform Bars pulsing behind/below center
    bar_heights = [0.16, 0.28, 0.44, 0.30, 0.56, 0.38, 0.22, 0.48, 0.32, 0.18]
    num_bars = len(bar_heights)
    span_w = S * margin_factor * 0.86
    bar_w = max(4, int(span_w / (num_bars * 1.9)))
    step_x = span_w / (num_bars - 1)
    start_x = cx - span_w * 0.5
    wave_cy = cy + S * margin_factor * 0.14

    for idx, bh in enumerate(bar_heights):
        bx = start_x + idx * step_x
        half_h = (bh * S * margin_factor * 0.42)
        color = GOLD if idx % 2 == 0 else (198, 166, 117, 210)
        ad.rounded_rectangle(
            (bx - bar_w * 0.5, wave_cy - half_h, bx + bar_w * 0.5, wave_cy + half_h),
            radius=bar_w * 0.5,
            fill=color,
        )

    # 2. Diagonal Golden Bansuri Flute
    angle_deg = -32.0
    ang = math.radians(angle_deg)
    ux, uy = math.cos(ang), math.sin(ang)
    nx, ny = -uy, ux

    flute_len = S * margin_factor * 0.94
    flute_r = S * margin_factor * 0.056
    flute_cx = cx
    flute_cy = cy - S * margin_factor * 0.08

    # Flute shadow for crisp separation over waveform
    shadow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    x1, y1 = flute_cx - ux * flute_len * 0.5, flute_cy - uy * flute_len * 0.5
    x2, y2 = flute_cx + ux * flute_len * 0.5, flute_cy + uy * flute_len * 0.5
    sd.line((x1, y1, x2, y2), fill=(13, 17, 23, 220), width=int(flute_r * 2.7))
    shadow = shadow.filter(ImageFilter.GaussianBlur(radius=S * 0.012))
    art = Image.alpha_composite(art, shadow)
    ad = ImageDraw.Draw(art)

    # Main bamboo body + rounded ends
    ad.line((x1, y1, x2, y2), fill=GOLD, width=int(flute_r * 2))
    ad.ellipse((x1 - flute_r, y1 - flute_r, x1 + flute_r, y1 + flute_r), fill=GOLD_DARK)
    ad.ellipse((x2 - flute_r, y2 - flute_r, x2 + flute_r, y2 + flute_r), fill=GOLD)

    # Upper highlight sheen along bamboo
    hx_off, hy_off = nx * flute_r * 0.36, ny * flute_r * 0.36
    ad.line(
        (x1 + hx_off, y1 + hy_off, x2 + hx_off, y2 + hy_off),
        fill=GOLD_LIGHT,
        width=max(2, int(flute_r * 0.42)),
    )

    # Bamboo decorative binding threads / nodes
    for t in (-0.34, -0.02, 0.36):
        px = flute_cx + ux * flute_len * t
        py = flute_cy + uy * flute_len * t
        ad.line(
            (px - nx * flute_r * 1.06, py - ny * flute_r * 1.06,
             px + nx * flute_r * 1.06, py + ny * flute_r * 1.06),
            fill=GOLD_DARK,
            width=max(2, int(flute_r * 0.35)),
        )

    # Embouchure blow-hole + 6 finger holes
    hole_positions = [-0.26, 0.06, 0.13, 0.20, 0.27, 0.34, 0.41]
    for i, t in enumerate(hole_positions):
        px = flute_cx + ux * flute_len * t
        py = flute_cy + uy * flute_len * t
        hr = flute_r * (0.48 if i == 0 else 0.38)
        ad.ellipse((px - hr, py - hr, px + hr, py + hr), fill=HOLE_DARK)

    combined = Image.alpha_composite(canvas, art)
    return combined.resize((size, size), Image.Resampling.LANCZOS)


def apply_round_mask(img: Image.Image) -> Image.Image:
    size = img.size[0]
    mask = Image.new("L", (size, size), 0)
    md = ImageDraw.Draw(mask)
    md.ellipse((0, 0, size - 1, size - 1), fill=255)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(img, (0, 0), mask)
    return out


def main():
    for density, (legacy_px, fg_px) in DENSITIES.items():
        folder = os.path.join(RES_DIR, f"mipmap-{density}")
        os.makedirs(folder, exist_ok=True)

        launcher = draw_bansuri_artwork(legacy_px, transparent_bg=False)
        launcher.save(os.path.join(folder, "ic_launcher.png"), "PNG")

        round_icon = apply_round_mask(launcher)
        round_icon.save(os.path.join(folder, "ic_launcher_round.png"), "PNG")

        fg = draw_bansuri_artwork(fg_px, transparent_bg=True)
        fg.save(os.path.join(folder, "ic_launcher_foreground.png"), "PNG")
        print(f"Generated mipmap-{density}: {legacy_px}px & fg {fg_px}px")


if __name__ == "__main__":
    main()
