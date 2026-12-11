# SPDX-FileCopyrightText: 2026 LiteMing
# SPDX-License-Identifier: AGPL-3.0-or-later
param(
    [string]$PackRoot = (Join-Path $PSScriptRoot '../..'),
    [string]$ScriptsRoot = '',
    [string]$LibrariesRoot = '',
    [switch]$SurfaceCareOnly,
    [switch]$BattleDamageOnly
)
$ErrorActionPreference = 'Stop'
$PackRoot = (Resolve-Path -LiteralPath $PackRoot).Path
$rhinoJars = @(Get-ChildItem -LiteralPath (Join-Path $PackRoot 'mods') -Filter '*rhino*.jar')
if ($rhinoJars.Count -ne 1) { throw 'Expected exactly one installed Rhino jar in PackRoot/mods.' }
if (!$ScriptsRoot) { $ScriptsRoot = Join-Path $PackRoot 'kubejs' }
$ScriptsRoot = (Resolve-Path -LiteralPath $ScriptsRoot).Path
$packLayout = Test-Path -LiteralPath (Join-Path $ScriptsRoot 'server_scripts')
if ($BattleDamageOnly) {
    if (!$packLayout) { throw 'Battle damage checks require the pack script layout.' }
    $files = @(foreach ($script in @(
        'server_scripts/cchat/actions/battle_damage.js',
        'server_scripts/cchat/actions/injury_care.js',
        'server_scripts/cchat/actions/bridge_care_tools.js',
        'server_scripts/cchat/actions/surface_tool_bus.js',
        'server_scripts/body_contact_decision.js',
        'server_scripts/body_contact_state.js',
        'server_scripts/body_contact_lucidity.js',
        'server_scripts/touch_dialogue_focus.js',
        'server_scripts/cchat/actions/bridge_relation_display.js',
        'client_scripts/battle_damage.js',
        'client_scripts/cchat_relation_details.js',
        'client_scripts/cchat_relation_feedback.js',
        'client_scripts/battle_damage_fire_photon.js',
        'client_scripts/touch_tools.js',
        'client_scripts/clothes_mending.js',
        'client_scripts/surface_tool_bus.js',
        'client_scripts/surface_care_tools.js',
        'client_scripts/bandage_tool.js',
        'client_scripts/smartkey/body_contact_prompts.js',
        'client_scripts/smartkey/ui_toggle.js',
        'startup_scripts/battle_damage_events.js',
        'startup_scripts/skin_paths.js',
        'startup_scripts/touch_tools_events.js',
        'startup_scripts/injury_care_items.js',
        'startup_scripts/surface_brush_state.js',
        'startup_scripts/reimu_clothes_items.js',
        'startup_scripts/model_garments.js',
        'startup_scripts/model_sidecars.js',
        'server_scripts/body_contact_sleeve_permissions.js',
        'server_scripts/cchat/dialogue/cchat_pmx_touch_urge.js',
        'server_scripts/cchat/dialogue/body_morph_urge.js',
        'server_scripts/cchat/actions/massage_contact.js',
        'server_scripts/cchat/actions/skin_care.js',
        'server_scripts/cchat/actions/model_semantics_rules.js',
        'server_scripts/cchat/actions/model_semantics.js',
        'client_scripts/model_semantics.js'
    )) { Get-Item -LiteralPath (Join-Path $ScriptsRoot $script) })
} elseif ($SurfaceCareOnly) {
    if (!$packLayout) { throw 'Surface care checks require the pack script layout.' }
    $files = @(foreach ($script in @(
        'server_scripts/cchat/actions/skin_care.js',
        'server_scripts/cchat/actions/surface_tool_bus.js',
        'server_scripts/cchat/actions/massage_contact.js',
        'client_scripts/surface_tool_bus.js',
        'client_scripts/surface_care_tools.js',
        'startup_scripts/surface_brush_state.js',
        'client_scripts/massage_surface.js',
        'client_scripts/massage_photon.js',
        'client_scripts/touch_tools.js'
    )) {
        Get-Item -LiteralPath (Join-Path $ScriptsRoot $script)
    })
} elseif ($packLayout) {
    $files = @(foreach ($kind in @('server_scripts', 'startup_scripts', 'client_scripts')) {
        Get-ChildItem -LiteralPath (Join-Path $ScriptsRoot $kind) -Recurse -Filter '*.js' |
            Where-Object { $_.Name -match '(?i)creaturechat|reimu|structure_location|^battle_damage(_events)?\.js$' }
    })
    $routine = Join-Path $ScriptsRoot 'server_scripts/creaturechat_reimu_daily_routine.js'
    $adventure = Join-Path $ScriptsRoot 'server_scripts/creaturechat_reimu_adventure_mode.js'
} else {
    $files = @(Get-ChildItem -LiteralPath $ScriptsRoot -Recurse -Filter '*.js')
    $routine = Join-Path $ScriptsRoot 'reimu_daily_routine.js'
    $adventure = Join-Path $ScriptsRoot 'reimu_adventure_mode.js'
}
if ($packLayout) {
    $mendingFiles = @(foreach ($script in @(
        'startup_scripts/sewing_kit.js'
        'server_scripts/cchat/actions/clothes_mending.js'
        'server_scripts/cchat/actions/touch_tools.js'
        'server_scripts/cchat/actions/bridge_feeding_fact.js'
        'server_scripts/cchat/actions/bridge_feeding_relationship.js'
        'server_scripts/cchat/wishes/cchat_wish_core.js'
        'server_scripts/cchat/wishes/cchat_wish_runtime.js'
        'client_scripts/clothes_mending.js'
        'client_scripts/touch_tools.js'
        'client_scripts/massage_photon.js'
    )) { Get-Item -LiteralPath (Join-Path $ScriptsRoot $script) })
    $files = @(($files + $mendingFiles) | Sort-Object -Property FullName -Unique)
}
if (!$files.Count) { throw 'No scripts selected; refusing an empty pass.' }
if (!$LibrariesRoot) { $LibrariesRoot = Join-Path $PackRoot '../../libraries' }
$versionFile = Join-Path $PackRoot ((Split-Path $PackRoot -Leaf) + '.json')
$version = Get-Content -LiteralPath $versionFile -Raw | ConvertFrom-Json
$dependencies = foreach ($module in @('com.google.code.gson:gson:', 'org.apache.commons:commons-lang3:')) {
    $library = @($version.libraries | Where-Object { $_.name.StartsWith($module) })
    if ($library.Count -ne 1) { throw "Expected one $module dependency in the launcher version JSON." }
    (Resolve-Path -LiteralPath (Join-Path $LibrariesRoot $library[0].downloads.artifact.path)).Path
}
$classpath = (@($rhinoJars[0].FullName) + @($dependencies)) -join [IO.Path]::PathSeparator
Write-Host ('Engine: ' + $rhinoJars[0].Name)
Write-Host ('SHA256: ' + (Get-FileHash -LiteralPath $rhinoJars[0].FullName -Algorithm SHA256).Hash)
if ($SurfaceCareOnly -or $BattleDamageOnly) {
    & java '-Dfile.encoding=UTF-8' --class-path $classpath `
        (Join-Path $PSScriptRoot 'rhino/CChatRhinoCheck.java') --compile-only @($files.FullName)
    if ($LASTEXITCODE -ne 0) { throw "Installed Rhino compilation failed (exit $LASTEXITCODE)." }
    & java '-Dfile.encoding=UTF-8' --class-path $classpath (Join-Path $PSScriptRoot 'rhino/SurfaceBrushRhinoCheck.java') $ScriptsRoot
    if ($LASTEXITCODE -ne 0) { throw "Surface brush Rhino check failed (exit $LASTEXITCODE)." }
    if ($BattleDamageOnly) {
        & java '-Dfile.encoding=UTF-8' --class-path $classpath (Join-Path $PSScriptRoot 'rhino/BattleDamageRhinoCheck.java') `
            (Join-Path $ScriptsRoot 'server_scripts/cchat/actions/battle_damage.js')
        if ($LASTEXITCODE -ne 0) { throw "Battle damage Rhino behavior or Java interop failed (exit $LASTEXITCODE)." }
        $joml = @($version.libraries | Where-Object { $_.name.StartsWith('org.joml:joml:') })
        if ($joml.Count -ne 1) { throw 'Expected one JOML dependency in the launcher version JSON.' }
        $mmdskin = @(Get-ChildItem -LiteralPath (Join-Path $PackRoot 'mods') -Filter 'mmdskin-forge-*.jar')
        if ($mmdskin.Count -ne 1) { throw 'Expected exactly one installed MmdSkin jar in PackRoot/mods.' }
        $equipmentApi = & javap -classpath $mmdskin[0].FullName `
            com.shiroha.mmdskin.asset.catalog.ModelCatalogEntry com.shiroha.mmdskin.player.render.EquipmentAttachments `
            com.shiroha.mmdskin.api.SurfaceCanvasApi
        if ($LASTEXITCODE -ne 0 -or !($equipmentApi -match 'findEquipment\(java\.lang\.String\)') -or
                !($equipmentApi -match 'class com\.shiroha\.mmdskin\.player\.render\.EquipmentAttachments') -or
                !($equipmentApi -match 'stampPaint\(') -or !($equipmentApi -match 'stampFluid\(') -or !($equipmentApi -match 'setDecalsJson\(') -or
                !($equipmentApi -match 'eraseMask\(')) {
            throw 'Installed MmdSkin equipment or unified surface canvas API check failed.'
        }
        Write-Host 'PASS installed MmdSkin equipment and unified surface canvas APIs'
        $gameArgs = $version.arguments.game
        $mcVersion = $gameArgs[[Array]::IndexOf($gameArgs, '--fml.mcVersion') + 1]
        $mcpVersion = $gameArgs[[Array]::IndexOf($gameArgs, '--fml.mcpVersion') + 1]
        $client = "net/minecraft/client/$mcVersion-$mcpVersion/client-$mcVersion-$mcpVersion-srg.jar"
        $mendingClasspath = (@($classpath, $mmdskin[0].FullName) + @(foreach ($path in @($joml[0].downloads.artifact.path, $client)) {
            (Resolve-Path -LiteralPath (Join-Path $LibrariesRoot $path)).Path
        })) -join [IO.Path]::PathSeparator
        & java '-Dfile.encoding=UTF-8' --class-path $mendingClasspath (Join-Path $PSScriptRoot 'rhino/ClothesMendingRhinoCheck.java') $ScriptsRoot
        if ($LASTEXITCODE -ne 0) { throw "Clothes mending Rhino/JOML check failed (exit $LASTEXITCODE)." }
        & node --test '--test-name-pattern=^Node syntax .*(battle_damage|injury_care|clothes_mending|sewing_kit|reimu_clothes_items|touch_tools|bridge_feeding_(fact|relationship)|cchat_wish_(core|runtime)|massage_photon)' `
            (Join-Path $PSScriptRoot 'creaturechat_rhino_syntax.test.cjs')
        if ($LASTEXITCODE -ne 0) { throw "Battle damage ES5 parsing failed (exit $LASTEXITCODE)." }
        & node --test (Join-Path $PSScriptRoot 'battle_damage.test.cjs') (Join-Path $PSScriptRoot 'injury_care.test.cjs') `
            (Join-Path $PSScriptRoot 'clothes_mending.test.cjs') `
            (Join-Path $PSScriptRoot 'reimu_clothes_items.test.cjs')
        if ($LASTEXITCODE -ne 0) { throw "Battle damage behavior check failed (exit $LASTEXITCODE)." }
    }
    return
}
$javaArgs = @('-Dfile.encoding=UTF-8', '--class-path', $classpath,
    (Join-Path $PSScriptRoot 'rhino/CChatRhinoCheck.java'),
    (Join-Path $PSScriptRoot 'rhino/reimu_movement.js'), $routine, $adventure) + @($files.FullName)
& java @javaArgs
if ($LASTEXITCODE -ne 0) { throw "CChat checks failed (exit $LASTEXITCODE)." }

$logScript = Join-Path $ScriptsRoot 'server_scripts/creaturechat_util_log.js'
if ($packLayout -and (Test-Path -LiteralPath $logScript)) {
    & java '-Dfile.encoding=UTF-8' --class-path $classpath `
        (Join-Path $PSScriptRoot 'rhino/LlmLogRhinoCheck.java') $logScript
    if ($LASTEXITCODE -ne 0) { throw "LLM log Rhino regression failed (exit $LASTEXITCODE)." }
}

$llmcoreJars = @(Get-ChildItem -LiteralPath (Join-Path $PackRoot 'mods') -Filter 'llmcore-*.jar')
if ($packLayout -and $llmcoreJars.Count -eq 1) {
    $jevClasspath = (@($rhinoJars[0].FullName) + @($llmcoreJars[0].FullName) + @($dependencies)) -join [IO.Path]::PathSeparator
    & java '-Dfile.encoding=UTF-8' --class-path $jevClasspath `
        (Join-Path $PSScriptRoot 'rhino/JevRhinoCheck.java') `
        (Join-Path $ScriptsRoot 'server_scripts/creaturechat_jev_intent_engine.js')
    if ($LASTEXITCODE -ne 0) { throw "JEV llmcore integration check failed (exit $LASTEXITCODE)." }
}

$llmLogTest = Join-Path $PSScriptRoot 'llm_error_reload.test.cjs'
& node --test $llmLogTest
if ($LASTEXITCODE -ne 0) { throw "LLM error log check failed (exit $LASTEXITCODE)." }
