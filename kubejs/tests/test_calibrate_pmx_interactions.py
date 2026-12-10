import json
import math
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from tools.calibrate_pmx_interactions import Bone, joint_for, rig_for  # noqa: E402
from pack_files import read_config  # noqa: E402  (models moved to their own folder are merged in)


ROOT = Path(__file__).resolve().parents[2]
CLI = ROOT / 'tools/calibrate_pmx_interactions.py'
MODELS = ROOT / '3d-skin/EntityPlayer'
CONFIG = ROOT / 'kubejs/config'
EXPECTED = {
    '不思幻式灵梦r18改': {'身体': 32427},
    '博麗霊夢 ver3.00 · 触摸与战损': {'肌': 7938},
    '宝改-早苗': {'Body': 2618},
    '宝改-幽々子': {'肌1': 4883, '肌2': 1396},
}


class CalibratePmxInteractionsTest(unittest.TestCase):
    def run_cli(self, *args, status=0):
        run = subprocess.run([sys.executable, '-B', str(CLI), *map(str, args)], cwd=ROOT,
                             encoding='utf-8', capture_output=True, timeout=120)
        self.assertEqual(run.returncode, status, run.stderr or run.stdout)
        return run

    def test_reference_models(self):
        profiles = read_config('feeding_mouths.json')
        for model, skin in EXPECTED.items():
            with self.subTest(model=model):
                result = json.loads(self.run_cli('--model', MODELS / model, '--verify').stdout)
                self.assertEqual(result['head_bone'], '頭')
                self.assertEqual(result['readiness'], 'L2 surface-calibratable')
                self.assertEqual({row['name']: row['vertices'] for row in result['selected_skin_materials']}, skin)
                mouth = result['feeding_mouth']
                self.assertEqual(mouth['bone'], profiles[model]['bone'])
                self.assertGreater(mouth['z'], 0)
                for field in ('x', 'y', 'z', 'width', 'height', 'depth'):
                    self.assertTrue(math.isfinite(mouth[field]), field)
                    self.assertAlmostEqual(mouth[field], profiles[model][field], delta=.06, msg=field)
                verification = result['verification']
                self.assertTrue(verification['passed'], verification['errors'])
                self.assertLess(verification['mouth']['nearest_mouth_vertex'], .08)
                self.assertEqual(set(verification['coverage']), set(skin))
                for material, count in skin.items():
                    coverage = verification['coverage'][material]
                    self.assertEqual(coverage['vertices'], count)
                    self.assertGreaterEqual(coverage['massage'] / count, .99)
                    self.assertGreaterEqual(coverage['skin_care'] / count, .99)
                    self.assertGreaterEqual(coverage['skin_care_inner'] / count, .93)
                massage = result['massage_regions']['regions']
                dirt = result['skin_care']['regions']
                self.assertGreaterEqual(len(massage), 15)
                self.assertGreaterEqual(len(dirt), 10)
                for region in massage.values():
                    for field in ('offset', 'normal', 'radii'):
                        self.check_vector(region[field], positive=field == 'radii')
                    self.assertAlmostEqual(math.hypot(*region['normal']), 1, delta=.002)
                for region in dirt.values():
                    for field in ('center', 'radii', 'heatRadii'):
                        self.check_vector(region[field], positive=field != 'center')
                    self.assertIn(region['deposition'], {'upperSkin', 'lowerSkin'})
                self.assertEqual(set(verification['markers']), set(massage))
                for marker in verification['markers'].values():
                    self.assertLess(marker['surface_distance'], .002)
                    self.assertGreaterEqual(marker['normal_dot'], .985)
                    self.assertGreaterEqual(marker['bone_weight'], .24)
                if model == '宝改-幽々子':
                    self.assertEqual(result['skin_care']['materials'], ['肌1', '肌2'])
                    self.assertEqual(massage['leftLeg']['bone'], '左ひざD')
                    self.assertEqual(massage['rightFoot']['bone'], '右足首D')
                    self.assertEqual(massage['leftForearm']['bone'], '左手捩2')
                    self.assertEqual(massage['abdomen_m2']['bone'], '下半身')
                    self.assertEqual(massage['hips']['bone'], '下半身')
                if model == '宝改-早苗':
                    self.assertNotIn('leftFoot', massage)
                    self.assertNotIn('rightFoot', massage)

    def check_vector(self, values, positive=False):
        self.assertEqual(len(values), 3)
        self.assertTrue(all(math.isfinite(value) for value in values))
        if positive:
            self.assertGreater(min(values), 0)

    def test_scan_audits_every_installed_pmx(self):
        configs = [CONFIG / name for name in ('massage_regions.json', 'skin_care.json', 'feeding_mouths.json')]
        before = [file.read_bytes() for file in configs]
        result = json.loads(self.run_cli('--scan-dir', MODELS, '--summary').stdout)
        expected = {p.relative_to(MODELS).as_posix() for p in MODELS.rglob('*')
                    if p.is_file() and p.suffix.lower() == '.pmx'}
        self.assertEqual(result['parse_errors'], 0)
        self.assertGreaterEqual(result['folders'], 48)
        self.assertEqual(result['pmx_files'], len(expected))
        self.assertEqual({row['pmx'] for model in result['models'] for row in model['files']}, expected)
        by_folder = {model['folder']: model['primary'] for model in result['models']}
        for name in ('Furina+R18[genshin+impact]', 'YYB Hatsune Miku_Default',
                     'summer cool swimsuit Elysia1.1', '白银之城—阿芙2.0', '白银之城—红蔷薇.舞者'):
            with self.subTest(name=name):
                row = by_folder[name]
                self.assertIsNotNone(row['head_bone'])
                self.assertTrue(row['feeding_ready'])
                self.assertIn(row['readiness'], ('L1 feeding-ready', 'L2 surface-calibratable',
                                                 'needs manual skin material selection'))
        self.assertEqual([file.read_bytes() for file in configs], before)

    def test_exact_material_override_and_utf8_output(self):
        pmx = MODELS / '宝改-幽々子' / '宝改-幽々子.pmx'
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / '調整.json'
            run = self.run_cli('--model', pmx, '--skin-materials', '肌2', '--output', output, '--verify')
            self.assertFalse(run.stdout)
            report = json.loads(output.read_text(encoding='utf-8'))
            self.assertEqual(report['skin_care']['material'], '肌2')
            self.assertEqual(list(report['verification']['coverage']), ['肌2'])
            self.assertTrue(report['verification']['passed'])
        self.assertIn('invalid_name', self.run_cli('--model', pmx, '--skin-materials', 'invalid_name', status=2).stderr)

    def test_aliases_are_same_joint_and_keep_the_actual_pmx_bone_names(self):
        for alias, joint in {
            '頭': 'head', '头部': 'head', 'Head': 'head', 'Bip001 Head': 'head',
            'mixamorig:Head': 'head', 'J_Bip_C_Head': 'head', 'J_Bip_L_UpperArm': 'leftArm',
            'Bip01 R Calf': 'rightLeg', 'mixamorig:LeftUpLeg': 'leftThigh', '右前臂': 'rightForearm',
            '左足D': 'leftThigh', '左ひざD': 'leftLeg', '左足首D': 'leftFoot',
            '左手捩2': 'leftForearm', 'RightUpperArmTwist01': 'rightArm', '下半身': 'hips',
            'Bip001 HeadNub': None, 'HeadTip': None, '右足ＩＫ': None,
        }.items():
            with self.subTest(alias=alias):
                self.assertEqual(joint_for(alias), joint)
        bones = [Bone('J_Bip_C_Head', '', (0, 0, 0), -1), Bone('HeadTip', '', (0, 1, 0), 0)]
        head, direct, inherited = rig_for(bones)
        self.assertEqual(bones[head].name, 'J_Bip_C_Head')
        self.assertEqual(direct, ['head', None])
        self.assertEqual(inherited, ['head', 'head'])


if __name__ == '__main__':
    unittest.main()
