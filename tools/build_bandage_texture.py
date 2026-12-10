"""Bandage strip texture for MmdSkin strip decals (kubejs/assets/rest/textures/surface/bandage.png).

The colours come from Reimu's chest wrap (sarashi): the band v 0.715-0.866 of tex/さらしスカートリボン.png in the
battle-damage model, so wraps match the cloth she already wears. The sarashi texture itself is a hand-drawn overview
of several crossing wraps and does not repeat, so the strip is synthesised: soft cloth shading across the band,
a fine gauze weave, a folded hem line near each edge and a faint overlap line, tileable along u (the strip's length).
Lightness also drives the decal relief, so the lines read as slight grooves.

    python tools/build_bandage_texture.py
"""
import math
import os
import random

import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOURCE = os.path.join(ROOT, '3d-skin', 'EntityPlayer', '博麗霊夢 ver3.00 · 触摸与战损', 'tex', 'さらしスカートリボン.png')
OUT = os.path.join(ROOT, 'kubejs', 'assets', 'rest', 'textures', 'surface', 'bandage.png')
WIDTH, HEIGHT = 256, 64


def palette():
    image = np.asarray(Image.open(SOURCE).convert('RGB'), dtype=np.float64)
    h = image.shape[0]
    band = image[int(0.735 * h):int(0.866 * h)].reshape(-1, 3)
    light = band.mean(axis=1)
    order = np.argsort(light)
    cloth = np.median(band, axis=0)
    # The drawn fold lines are the darkest percent of the band.
    line = band[order[: max(1, len(order) // 100)]].mean(axis=0)
    return cloth / 255.0, line / 255.0


def periodic_noise(u, v, seed, cells):
    """Value noise that repeats every `cells` cells along u."""
    rng = random.Random(seed)
    grid = np.array([[rng.random() for _ in range(cells)] for _ in range(cells + 1)])
    x, y = u * cells, v * cells
    x0, y0 = np.floor(x).astype(int), np.floor(y).astype(int)
    fx, fy = x - x0, y - y0
    fx, fy = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)
    def at(ix, iy):
        return grid[np.clip(iy, 0, cells), ix % cells]
    top = at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx
    bottom = at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx
    return top * (1 - fy) + bottom * fy


def main():
    cloth, line = palette()
    u = (np.arange(WIDTH) + 0.5)[None, :] / WIDTH
    v = (np.arange(HEIGHT) + 0.5)[:, None] / HEIGHT
    u = np.repeat(u, HEIGHT, axis=0)
    v = np.repeat(v, WIDTH, axis=1)
    across = np.abs(v - 0.5) * 2
    # Rounded cloth: brightest along the middle, a little shade towards the edges.
    shade = 1.0 - 0.07 * across ** 2
    # Gauze weave: fine threads both ways, repeating exactly across the tile.
    weave = 1.0 + 0.018 * np.sin(u * 2 * math.pi * 48) * np.sin(v * 2 * math.pi * 12)
    mottle = 1.0 + 0.03 * (periodic_noise(u, v, 11, 8) - 0.5) + 0.015 * (periodic_noise(u, v, 23, 32) - 0.5)
    color = cloth[None, None, :] * (shade * weave * mottle)[:, :, None]
    # Folded hems and one overlap line where the next turn lies on this one (wavy, periodic along u).
    def stroke(center, width, strength, wave, phase):
        offset = center + wave * np.sin(u * 2 * math.pi + phase)
        weight = np.exp(-((v - offset) / width) ** 2) * strength
        return weight[:, :, None]
    for weight in (stroke(0.1, 0.018, 0.55, 0.008, 0.0), stroke(0.9, 0.018, 0.55, 0.008, 1.7),
                   stroke(0.36, 0.012, 0.28, 0.05, 0.6)):
        color = color * (1 - weight) + line[None, None, :] * weight
    alpha = np.ones((HEIGHT, WIDTH))
    rgba = np.dstack([np.clip(color, 0, 1), alpha])
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    Image.fromarray((rgba * 255 + 0.5).astype(np.uint8), 'RGBA').save(OUT, optimize=True)
    print('wrote', os.path.relpath(OUT, ROOT), 'cloth', (cloth * 255).round(), 'line', (line * 255).round())


if __name__ == '__main__':
    main()
