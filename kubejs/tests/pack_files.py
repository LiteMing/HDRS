# SPDX-License-Identifier: AGPL-3.0-or-later
"""Pack configs as the game sees them (mirror of kubejs/tests/pack_files.cjs and startup_scripts/model_sidecars.js).

Models whose data was moved into their own folder (3d-skin/EntityPlayer/<model>/rest.model_data.json, listed in the
local, git-ignored kubejs/config/model_sidecars.local.json) are merged into the config where the pack has no entry.
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CONFIG = ROOT / 'kubejs/config'


def _rename(mapping, rename):
    return {rename.get(key, key): value for key, value in mapping.items()}


_GEOMETRY = {
    'battle_damage_surface.json': lambda e, r: {k: (_rename(v, r) if k != 'skin' and isinstance(v, dict) else v) for k, v in e.items()},
    'battle_damage_regions.json': lambda e, r: {**e, **({'parts': _rename(e['parts'], r)} if isinstance(e.get('parts'), dict) else {})},
    'battle_damage_erosion.json': lambda e, r: _rename(e, r),
}


def _models():
    index = CONFIG / 'model_sidecars.local.json'
    if not index.is_file():
        return []
    return [m for m in json.loads(index.read_text(encoding='utf-8')).get('models', []) if isinstance(m, str) and '/' not in m and '..' not in m]


def merge(name, cfg):
    for model in _models():
        path = ROOT / '3d-skin/EntityPlayer' / model / 'rest.model_data.json'
        if not path.is_file():
            continue
        data = json.loads(path.read_text(encoding='utf-8'))
        if data.get('kind') != 'rest-model-data' or data.get('modelId') != model:
            continue
        for parent_path, value in (data.get('sections', {}).get(name) or {}).items():
            parent = cfg
            parts = parent_path.split('.') if parent_path else []
            if len(parts) > 1 and not isinstance(cfg.get(parts[0]), dict):
                continue
            for part in parts:
                parent = parent.setdefault(part, {})
            if model in parent or value is None:
                continue
            parent[model] = _GEOMETRY[name](value, data.get('partIds') or {}) if name in _GEOMETRY else value
    return cfg


def read_config(name):
    return merge(name, json.loads((CONFIG / name).read_text(encoding='utf-8')))
