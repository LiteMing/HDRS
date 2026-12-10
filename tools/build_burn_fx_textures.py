#!/usr/bin/env python3
"""Flipbook textures for burn flames, smoke and embers (battle_damage_fire_photon.js).

    python tools/build_burn_fx_textures.py      (needs numpy and Pillow)

Writes kubejs/assets/rest/textures/particle/burn_flame.png and burn_smoke.png (6x6 frames of 128 px, played over each
particle's life) and burn_ember.png (64 px). Flames carry their colour (additive); smoke is neutral grey, tinted by the
emitter. Deterministic: same seed, same files.
"""
import os
import numpy as np
from PIL import Image

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
OUT = os.path.join(ROOT, 'kubejs', 'assets', 'rest', 'textures', 'particle')
F, N = 128, 6
P = np.random.default_rng(7).random((64, 64, 64)).astype(np.float32)


def vnoise(x, y, z):
    xi, yi, zi = (np.floor(a).astype(int) for a in (x, y, z))
    fx, fy, fz = x - xi, y - yi, z - zi
    fx, fy, fz = (f * f * (3 - 2 * f) for f in (fx, fy, fz))
    g = lambda a, b, c: P[(xi + a) % 64, (yi + b) % 64, (zi + c) % 64]
    c00 = g(0, 0, 0) * (1 - fx) + g(1, 0, 0) * fx; c10 = g(0, 1, 0) * (1 - fx) + g(1, 1, 0) * fx
    c01 = g(0, 0, 1) * (1 - fx) + g(1, 0, 1) * fx; c11 = g(0, 1, 1) * (1 - fx) + g(1, 1, 1) * fx
    return (c00 * (1 - fy) + c10 * fy) * (1 - fz) + (c01 * (1 - fy) + c11 * fy) * fz


def fbm(x, y, z, octaves=4):
    s, a, f, n = 0, 0.5, 1, 0
    for i in range(octaves):
        s += a * vnoise(x * f, y * f, z * f + i * 7.3); n += a; a *= 0.5; f *= 2.03
    return s / n


def ss(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


yy, xx = np.mgrid[0:F, 0:F].astype(np.float32)
u = (xx + 0.5) / F * 2 - 1
v = 1 - (yy + 0.5) / F
RAMP_T = np.array([0, 0.18, 0.42, 0.7, 1.0])
RAMP_C = np.array([[0.35, 0.03, 0.0], [0.85, 0.18, 0.02], [1.0, 0.48, 0.08], [1.0, 0.82, 0.35], [1.0, 0.97, 0.88]])


def ramp(i):
    return np.stack([np.interp(i, RAMP_T, RAMP_C[:, c]) for c in range(3)], -1)


def flame():
    sheet = np.zeros((F * N, F * N, 4), np.float32)
    for k in range(N * N):
        t = k / (N * N - 1)
        life = ss(0, 0.1, t) * (1 - ss(0.6, 1.0, t))
        height = 0.7 + 0.28 * ss(0, 0.25, t) - 0.3 * ss(0.65, 1, t)
        rise = t * 3.6
        n = fbm(u * 1.8, v * 2.4 - rise, np.full_like(u, t * 1.9), 4)
        m = fbm(u * 4.5 + 3, v * 6 - rise * 2.2, np.full_like(u, t * 2.6 + 5), 3)
        width = 0.7 * np.power(np.clip(1 - v / height, 0, 1), 0.55) * (0.7 + 0.6 * (n - 0.5))
        xs = u + (n - 0.5) * 0.55 * v + (m - 0.5) * 0.18 * v
        split = 0.18 * ss(0.35, 0.9, v) * (0.6 + 0.8 * m)
        d = np.where(v < 0.35, np.abs(xs), np.minimum(np.abs(xs - split), np.abs(xs + split)))
        core = np.clip(1 - d / np.maximum(width, 1e-3), 0, 1)
        i = np.power(core, 1.15) * ss(0.0, 0.06, v) * np.clip(1.1 - v / height, 0, 1) * (0.7 + 0.6 * m) * life
        i = np.clip(i * 1.15, 0, 1)
        r, c = divmod(k, N)
        sheet[r * F:(r + 1) * F, c * F:(c + 1) * F, :3] = ramp(i)
        sheet[r * F:(r + 1) * F, c * F:(c + 1) * F, 3] = np.clip(i * 1.3, 0, 1)
    return sheet


def smoke():
    sheet = np.zeros((F * N, F * N, 4), np.float32)
    cx, cy = u, (v - 0.5) * 2
    for k in range(N * N):
        t = k / (N * N - 1)
        d = np.sqrt(cx * cx + cy * cy) / (0.5 + 0.45 * ss(0, 1, t))
        n = fbm(cx * 1.7 + t * 0.7, cy * 1.7 - t * 1.2, np.full_like(cx, t * 0.8 + 11), 5)
        w = fbm(cx * 4.2 - t, cy * 4.2 + t * 0.5, np.full_like(cx, t + 3), 3)
        shape = np.clip(1 - d + (n - 0.5) * 1.1 + (w - 0.5) * 0.35, 0, 1)
        r, c = divmod(k, N)
        sheet[r * F:(r + 1) * F, c * F:(c + 1) * F, :3] = (0.5 + 0.5 * n)[..., None]
        sheet[r * F:(r + 1) * F, c * F:(c + 1) * F, 3] = ss(0, 0.8, shape) * (0.55 * ss(0, 0.12, t) * (1 - ss(0.3, 1, t)))
    return sheet


def ember():
    e = 64
    ey, ex = np.mgrid[0:e, 0:e].astype(np.float32)
    d = np.sqrt(((ex + .5) / e * 2 - 1) ** 2 + ((ey + .5) / e * 2 - 1) ** 2)
    core = np.exp(-(d / 0.12) ** 2)
    i = np.clip(core + np.exp(-(d / 0.45) ** 2) * 0.55, 0, 1)
    rgb = np.stack([np.ones_like(i), 0.55 + 0.45 * core, 0.2 + 0.7 * core], -1)
    return np.concatenate([rgb, i[..., None]], -1)


def save(name, rgba):
    Image.fromarray((rgba * 255 + 0.5).astype(np.uint8), 'RGBA').save(os.path.join(OUT, name))
    print('wrote', name)


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    save('burn_flame.png', flame())
    save('burn_smoke.png', smoke())
    save('burn_ember.png', ember())
