"""Generate a soft transverse white ribbon; color and age fade belong to Photon vertices."""
from pathlib import Path
from PIL import Image
import math

root = Path(__file__).resolve().parents[2]
image = Image.new('RGBA', (8, 64))
for y in range(64):
    distance = abs((y + 0.5) / 32 - 1)
    alpha = int(255 * math.exp(-distance * distance * 9) * (1 - distance) ** 0.5)
    for x in range(8):
        image.putpixel((x, y), (255, 255, 255, alpha))
target = root / 'kubejs/assets/kubejs/textures/particle/windcut_ribbon.png'
target.parent.mkdir(parents=True, exist_ok=True)
image.save(target)
print(target)
