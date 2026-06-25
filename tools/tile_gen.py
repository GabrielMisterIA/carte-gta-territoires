#!/usr/bin/env python3
"""Decoupe les cartes GTA V 8192x8192 en pyramide de tuiles Leaflet.

Sortie: assets/tiles/<style>/<z>/<x>/<y>.<ext>
- zoom 0 = carte entiere dans 1 tuile (256px)
- zoom 5 = pleine resolution (32x32 tuiles = 8192px)
"""
import os
from PIL import Image

Image.MAX_IMAGE_PIXELS = None  # autorise les grandes images

TILE = 256
MAX_Z = 5  # 2^5 * 256 = 8192 = resolution native

STYLES = [
    ("satellite", "assets/source/satellite.jpg", "jpg", {"quality": 86}),
    ("atlas",     "assets/source/atlas.png",     "png", {}),
    ("roadmap",   "assets/source/roadmap.jpg",   "jpg", {"quality": 86}),
]

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def gen(style, src, ext, save_opts):
    print(f"\n=== {style} ===")
    img = Image.open(os.path.join(ROOT, src)).convert("RGB")
    if img.size != (8192, 8192):
        img = img.resize((8192, 8192), Image.LANCZOS)
    out_base = os.path.join(ROOT, "assets", "tiles", style)
    count = 0
    for z in range(MAX_Z + 1):
        n = 2 ** z                 # tuiles par cote
        size = n * TILE            # resolution de la carte a ce zoom
        scaled = img.resize((size, size), Image.LANCZOS)
        for x in range(n):
            col_dir = os.path.join(out_base, str(z), str(x))
            os.makedirs(col_dir, exist_ok=True)
            for y in range(n):
                tile = scaled.crop((x * TILE, y * TILE,
                                    (x + 1) * TILE, (y + 1) * TILE))
                tile.save(os.path.join(col_dir, f"{y}.{ext}"), **save_opts)
                count += 1
        print(f"  zoom {z}: {n}x{n} tuiles")
    print(f"  total {style}: {count} tuiles")


if __name__ == "__main__":
    for s in STYLES:
        gen(*s)
    print("\nTermine.")
