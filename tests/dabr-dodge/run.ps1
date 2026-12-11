$ErrorActionPreference = 'Stop'
$packRoot = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$jars = foreach ($pattern in @('*rhino*.jar', '*barrel*.jar')) {
    $found = @(Get-ChildItem -LiteralPath (Join-Path $packRoot 'mods') -File -Filter $pattern)
    if ($found.Count -ne 1) { throw "Expected one installed $pattern" }
    $found[0].FullName
}
$version = Get-Content -LiteralPath (Join-Path $packRoot ((Split-Path $packRoot -Leaf) + '.json')) -Raw -Encoding UTF8 | ConvertFrom-Json
$libraries = Join-Path $packRoot '../../libraries'
$dependencies = foreach ($module in @('com.google.code.gson:gson:', 'org.apache.commons:commons-lang3:', 'com.google.guava:guava:')) {
    $library = @($version.libraries | Where-Object { $_.name.StartsWith($module) })
    if ($library.Count -ne 1) { throw "Expected one $module dependency." }
    (Resolve-Path -LiteralPath (Join-Path $libraries $library[0].downloads.artifact.path)).Path
}
$classpath = (@($jars) + @($dependencies)) -join [IO.Path]::PathSeparator
& node (Join-Path $PSScriptRoot 'run.cjs')
if ($LASTEXITCODE -ne 0) { throw 'Node DABR Dodge regression failed.' }
& java '-Dfile.encoding=UTF-8' --class-path $classpath (Join-Path $PSScriptRoot 'CheckDodge.java') (Join-Path $packRoot 'kubejs/client_scripts/yh_dabr_dodge.js') (Join-Path $packRoot 'kubejs/server_scripts/battle/yh_dabr_dodge.js') (Join-Path $packRoot 'kubejs/config/yh_dabr_dodge.json') (Join-Path $PSScriptRoot 'scenarios.js') (Join-Path $packRoot 'kubejs/server_scripts/battle/keybinds.js')
if ($LASTEXITCODE -ne 0) { throw 'Installed Rhino/DABR Dodge regression failed.' }

$timeClock = @(Get-ChildItem -LiteralPath (Join-Path $packRoot 'mods') -File -Filter '*timeclock*.jar')
if ($timeClock.Count -ne 1) { throw 'Expected one installed TimeClock JAR.' }
$clockLibraries = foreach ($module in @('it.unimi.dsi:fastutil:', 'com.mojang:brigadier:', 'com.mojang:datafixerupper:', 'com.mojang:authlib:', 'com.mojang:logging:', 'org.slf4j:slf4j-api:', 'org.joml:joml:')) {
    $library = @($version.libraries | Where-Object { $_.name.StartsWith($module) })
    if ($library.Count -ne 1) { throw "Expected one $module dependency." }
    (Resolve-Path -LiteralPath (Join-Path $libraries $library[0].downloads.artifact.path)).Path
}
$minecraft = (Resolve-Path -LiteralPath (Join-Path $libraries 'net/minecraft/client/1.20.1-20230612.114412/client-1.20.1-20230612.114412-srg.jar')).Path
$clockClasspath = (@($classpath, $timeClock[0].FullName, $minecraft) + @($clockLibraries)) -join [IO.Path]::PathSeparator
& java '-Dfile.encoding=UTF-8' --class-path $clockClasspath (Join-Path $PSScriptRoot 'CheckRollGrazeTime.java') (Join-Path $packRoot 'kubejs/startup_scripts/graze.js') (Join-Path $packRoot 'kubejs/server_scripts/battle/yh_roll_graze_time.js')
if ($LASTEXITCODE -ne 0) { throw 'Installed TimeClock roll graze regression failed.' }
