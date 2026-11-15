$ErrorActionPreference = 'Stop'
$root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$out = Join-Path $root 'tests/lockon-targeting/.build'
New-Item -ItemType Directory -Path $out -Force | Out-Null
$rhino = @(Get-ChildItem -LiteralPath (Join-Path $root 'mods') -File -Filter '*rhino*.jar')
if ($rhino.Count -ne 1) { throw 'Expected one installed Rhino JAR' }
$yh = @(Get-ChildItem -LiteralPath (Join-Path $root 'mods') -File -Filter 'youkaishomecoming-*.jar')
if ($yh.Count -ne 1) { throw 'Expected one installed YH JAR for production policy checks' }
$version = Get-Content -LiteralPath (Join-Path $root ((Split-Path $root -Leaf) + '.json')) -Raw -Encoding UTF8 | ConvertFrom-Json
$libraries = Join-Path $root '../../libraries'
$deps = foreach ($module in @('com.google.code.gson:gson:', 'org.apache.commons:commons-lang3:', 'com.google.guava:guava:')) {
    $lib = @($version.libraries | Where-Object { $_.name.StartsWith($module) })
    if ($lib.Count -ne 1) { throw "Expected one $module dependency" }
    (Resolve-Path -LiteralPath (Join-Path $libraries $lib[0].downloads.artifact.path)).Path
}
$cp = (@($out, $rhino[0].FullName) + @($deps)) -join ';'
& node (Join-Path $PSScriptRoot 'run.cjs')
if ($LASTEXITCODE -ne 0) { throw 'Node snapshot regression failed' }
& javac -encoding UTF-8 --release 17 -proc:none -cp $cp -d $out (Join-Path $PSScriptRoot 'CheckTargeting.java')
if ($LASTEXITCODE -ne 0) { throw 'Rhino test compilation failed' }
& java '-Dfile.encoding=UTF-8' -cp $cp CheckTargeting (Join-Path $root 'kubejs/client_scripts/yh_lockon_targeting.js') (Join-Path $root 'kubejs/server_scripts/battle/yh_lockon_targeting.js') (Join-Path $PSScriptRoot 'scenarios.js') $yh[0].FullName
if ($LASTEXITCODE -ne 0) { throw 'Installed Rhino snapshot/interop regression failed' }
