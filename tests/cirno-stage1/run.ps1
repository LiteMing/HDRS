param([string]$PackRoot = (Join-Path $PSScriptRoot '../..'))
$ErrorActionPreference = 'Stop'
$PackRoot = (Resolve-Path -LiteralPath $PackRoot).Path
$rhino = @(Get-ChildItem -LiteralPath (Join-Path $PackRoot 'mods') -Filter '*rhino*.jar')
if ($rhino.Count -ne 1) { throw 'Expected exactly one active Rhino jar.' }
$version = Get-Content -Raw -LiteralPath (Join-Path $PackRoot ((Split-Path $PackRoot -Leaf) + '.json')) | ConvertFrom-Json
$libraries = Join-Path $PackRoot '../../libraries'
$dependencies = foreach ($module in @('com.google.code.gson:gson:', 'org.apache.commons:commons-lang3:')) {
    $library = @($version.libraries | Where-Object { $_.name.StartsWith($module) })
    if ($library.Count -ne 1) { throw "Expected one $module in version JSON." }
    (Resolve-Path -LiteralPath (Join-Path $libraries $library[0].downloads.artifact.path)).Path
}
$classpath = (@($rhino[0].FullName) + @($dependencies)) -join [IO.Path]::PathSeparator
$java = 'C:/Program Files/Eclipse Adoptium/jdk-17.0.16.8-hotspot/bin/java.exe'
$kubejs = @(Get-ChildItem -LiteralPath (Join-Path $PackRoot 'mods') -Filter '*kubejs-forge*.jar')
if ($kubejs.Count -ne 1) { throw 'Expected exactly one active KubeJS jar.' }
$javap = Join-Path (Split-Path $java -Parent) 'javap.exe'
$mixin = (& $javap -classpath $kubejs[0].FullName -p -v dev.latvian.mods.kubejs.core.mixin.common.LevelMixin) -join "`n"
if ($LASTEXITCODE -ne 0) { throw 'Cannot inspect installed KubeJS LevelMixin.' }
$clockMethod = [regex]::Match($mixin, '(?s)public abstract long m_46467_\(\);(?:(?!public abstract).)*')
if (!$clockMethod.Success -or $clockMethod.Value -notmatch 'RemapForJS\(\s*value="getTime"') {
    throw 'Installed KubeJS clock mapping changed; recheck the getTime fixture before testing.'
}
Write-Output 'PASS installed KubeJS LevelMixin maps Minecraft game time to getTime.'
$entityMixin = (& $javap -classpath $kubejs[0].FullName -p -v dev.latvian.mods.kubejs.core.mixin.common.EntityMixin) -join "`n"
if ($LASTEXITCODE -ne 0) { throw 'Cannot inspect installed KubeJS EntityMixin.' }
$uuidMethod = [regex]::Match($entityMixin, '(?s)public abstract java.util.UUID m_20148_\(\);(?:(?!public abstract).)*')
if (!$uuidMethod.Success -or $uuidMethod.Value -notmatch 'RemapForJS\(\s*value="getUuid"') {
    throw 'Installed KubeJS UUID mapping changed; recheck the getUuid fixture before testing.'
}
Write-Output 'PASS installed KubeJS EntityMixin maps entity UUID to getUuid.'
$stageTemplate = Get-Content -Raw -LiteralPath (Join-Path $PackRoot 'kubejs/data/dynamicstage/dynamicstage/stages/cirno.json') | ConvertFrom-Json
$runtimeTemplate = Get-Content -Raw -LiteralPath (Join-Path $PackRoot 'dynamicstage/templates/cirno.json') | ConvertFrom-Json
foreach ($template in @($stageTemplate, $runtimeTemplate)) {
    if ($template.boundary.width -ne 32 -or $template.boundary.height -ne 17 -or $template.boundary.depth -ne 72 -or
        $template.structures.Count -ne 1 -or $template.structures[0].id -ne 'touhou:level1' -or
        ($template.structures[0].offset -join ',') -ne '-16,0,-32') {
        throw 'Cirno template geometry changed; update the scripted instance bounds and their tests.'
    }
}
Write-Output 'PASS Cirno templates match scripted instance geometry.'
$javaArgs = @('-Dfile.encoding=UTF-8', '--class-path', $classpath, (Join-Path $PSScriptRoot 'CirnoRhinoCheck.java'), (Join-Path $PackRoot 'kubejs/server_scripts/battle/danmaku_battle/cirno_stage1_loquat.js'), (Join-Path $PSScriptRoot 'behavior.js'))
& $java @javaArgs
if ($LASTEXITCODE -ne 0) { throw "Cirno Rhino regression failed: $LASTEXITCODE" }
