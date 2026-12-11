# SPDX-FileCopyrightText: 2026 LiteMing
# SPDX-License-Identifier: AGPL-3.0-or-later
# Touch tool regression gate. Run before committing any change to touch tools, their tool scripts, or the
# MmdSkin / Item Drag APIs they call:
#   pwsh -File kubejs/tests/run_touch_regression.ps1
# touch_tools_e2e drives the real client scripts against the real server scripts, so a stroke only passes when
# it reaches its server effect. The unit tests below it cover each side in detail.
param([switch]$SkipRhino)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
Set-Location $root
$tests = @(
    'touch_tools_e2e', 'touch_surface_targets', 'touch_tools_durability', 'touch_tools_mouths',
    'clothes_mending', 'injury_care', 'surface_care', 'care_tool_admission', 'body_contact_optional_models',
    'battle_damage', 'battle_damage_fire_photon', 'skin_paths', 'bandage_tool', 'cchat_wishes', 'smartkey_touch_prompts',
    'care_relationship', 'lucidity', 'body_morph_urge', 'cchat_pmx_touch_urge', 'rest_relation_display'
) | ForEach-Object { "kubejs/tests/$_.test.cjs" } | Where-Object { Test-Path $_ }
$failed = @()
foreach ($test in $tests) {
    $out = node --test $test 2>&1
    $pass = ($out | Select-String '^# pass (\d+)').Matches.Groups[1].Value
    $fail = ($out | Select-String '^# fail (\d+)').Matches.Groups[1].Value
    "{0,-42} pass {1,4}  fail {2}" -f (Split-Path $test -Leaf), $pass, $fail
    if ($LASTEXITCODE -ne 0 -or $fail -ne '0') {
        $failed += $test
        $out | Select-String '^not ok|^\s+error:' | Select-Object -First 10 | ForEach-Object { "    $($_.Line)" }
    }
}
if (!$SkipRhino) {
    & (Join-Path $PSScriptRoot 'run_cchat_checks.ps1') -BattleDamageOnly | Out-Host
    if ($LASTEXITCODE -ne 0) { $failed += 'rhino:battle_damage' }
}
if ($failed.Count) { throw "Touch tool regression failed: $($failed -join ', ')" }
'Touch tool regression passed.'
