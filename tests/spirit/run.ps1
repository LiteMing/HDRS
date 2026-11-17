$ErrorActionPreference = 'Stop'
$packRoot = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
& node (Join-Path $PSScriptRoot 'run.cjs')
if ($LASTEXITCODE -ne 0) { throw 'Node spirit regression failed.' }
$rhino = @(Get-ChildItem -LiteralPath (Join-Path $packRoot 'mods') -File -Filter '*rhino*.jar')
if ($rhino.Count -ne 1) { throw 'Expected one installed Rhino JAR.' }
$version = Get-Content -LiteralPath (Join-Path $packRoot ((Split-Path $packRoot -Leaf) + '.json')) -Raw -Encoding UTF8 | ConvertFrom-Json
$libraries = Join-Path $packRoot '../../libraries'
$dependencies = foreach ($module in @('com.google.code.gson:gson:', 'org.apache.commons:commons-lang3:')) {
    $library = @($version.libraries | Where-Object { $_.name.StartsWith($module) })
    if ($library.Count -ne 1) { throw "Expected one $module dependency." }
    (Resolve-Path -LiteralPath (Join-Path $libraries $library[0].downloads.artifact.path)).Path
}
$classpath = (@($rhino[0].FullName) + @($dependencies)) -join [IO.Path]::PathSeparator
& java '-Dfile.encoding=UTF-8' --class-path $classpath (Join-Path $PSScriptRoot 'CheckSpirit.java') (Join-Path $packRoot 'kubejs/server_scripts/battle/00_yh_spirit.js') (Join-Path $packRoot 'kubejs/client_scripts/yh_spirit_hud.js') (Join-Path $packRoot 'kubejs/config/yh_spirit.json') (Join-Path $packRoot 'kubejs/config/yh_spirit_hud.json') (Join-Path $packRoot 'kubejs/startup_scripts/booster_gliding.js') (Join-Path $packRoot 'kubejs/startup_scripts/00_yh_spirit_item_bar.js') (Join-Path $PSScriptRoot 'scenarios.js')
if ($LASTEXITCODE -ne 0) { throw 'Installed Rhino spirit regression failed.' }
