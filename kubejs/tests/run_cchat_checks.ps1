# SPDX-FileCopyrightText: 2026 LiteMing
# SPDX-License-Identifier: AGPL-3.0-or-later
param(
    [string]$PackRoot = (Join-Path $PSScriptRoot '../..'),
    [string]$ScriptsRoot = '',
    [string]$LibrariesRoot = ''
)
$ErrorActionPreference = 'Stop'
$PackRoot = (Resolve-Path -LiteralPath $PackRoot).Path
$rhinoJars = @(Get-ChildItem -LiteralPath (Join-Path $PackRoot 'mods') -Filter '*rhino*.jar')
if ($rhinoJars.Count -ne 1) { throw 'Expected exactly one installed Rhino jar in PackRoot/mods.' }
if (!$ScriptsRoot) { $ScriptsRoot = Join-Path $PackRoot 'kubejs' }
$ScriptsRoot = (Resolve-Path -LiteralPath $ScriptsRoot).Path
$packLayout = Test-Path -LiteralPath (Join-Path $ScriptsRoot 'server_scripts')
if ($packLayout) {
    $files = @(foreach ($kind in @('server_scripts', 'startup_scripts', 'client_scripts')) {
        Get-ChildItem -LiteralPath (Join-Path $ScriptsRoot $kind) -Recurse -Filter '*.js' |
            Where-Object { $_.Name -match '(?i)creaturechat|reimu|structure_location' }
    })
    $routine = Join-Path $ScriptsRoot 'server_scripts/creaturechat_reimu_daily_routine.js'
    $adventure = Join-Path $ScriptsRoot 'server_scripts/creaturechat_reimu_adventure_mode.js'
} else {
    $files = @(Get-ChildItem -LiteralPath $ScriptsRoot -Recurse -Filter '*.js')
    $routine = Join-Path $ScriptsRoot 'reimu_daily_routine.js'
    $adventure = Join-Path $ScriptsRoot 'reimu_adventure_mode.js'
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
$javaArgs = @('-Dfile.encoding=UTF-8', '--class-path', $classpath,
    (Join-Path $PSScriptRoot 'rhino/CChatRhinoCheck.java'),
    (Join-Path $PSScriptRoot 'rhino/reimu_movement.js'), $routine, $adventure) + @($files.FullName)
& java @javaArgs
if ($LASTEXITCODE -ne 0) { throw "CChat checks failed (exit $LASTEXITCODE)." }

$llmLogTest = Join-Path $PSScriptRoot 'llm_error_reload.test.cjs'
& node --test $llmLogTest
if ($LASTEXITCODE -ne 0) { throw "LLM error log check failed (exit $LASTEXITCODE)." }
