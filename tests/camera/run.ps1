param(
    [string]$CmdCamRoot = 'D:\IdeaProjects\CMDCam',
    [string]$ClientScript = ''
)
$ErrorActionPreference = 'Stop'
$instanceRoot = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
if (!$ClientScript) { $ClientScript = Join-Path $instanceRoot 'kubejs\client_scripts\yh_classic_control_camera.js' }
$startupScript = Join-Path $instanceRoot 'kubejs\startup_scripts\yh_classic_control_camera_scroll.js'
$outputDir = Join-Path $CmdCamRoot 'build\tmp\classic-camera-regression'
New-Item -ItemType Directory -Path $outputDir -Force | Out-Null
$rhino = Get-ChildItem -LiteralPath (Join-Path $instanceRoot 'mods') -Filter '*rhino*.jar' | Select-Object -First 1
if (!$rhino) { throw 'Installed Rhino JAR not found' }
$cpParts = @($outputDir, $rhino.FullName, (Join-Path $CmdCamRoot 'build\classes\java\main'), (Join-Path (Split-Path $CmdCamRoot -Parent) 'CreativeCore\build\classes\java\main'))
# Existing CMDCam dev runtime supplies dependencies; no game process or Gradle task is started.
$cpParts += Get-Content -LiteralPath (Join-Path $CmdCamRoot 'build\classpath\cmdcam_server_minecraftClasspath.txt')
$testClasspath = $cpParts -join ';'
& javac -encoding UTF-8 --release 17 -proc:none -cp $testClasspath -d $outputDir (Join-Path $PSScriptRoot 'CheckRhino.java') (Join-Path $PSScriptRoot 'NativeProbe.java') (Join-Path $PSScriptRoot 'CheckInterop.java')
if ($LASTEXITCODE -ne 0) { throw 'Java test harness compilation failed' }
Push-Location -LiteralPath $outputDir
try {
    & java -cp $testClasspath CheckRhino $ClientScript $startupScript (Join-Path $PSScriptRoot 'scenarios.js')
    if ($LASTEXITCODE -ne 0) { throw 'Camera lifecycle script regression failed' }
    & java -cp $testClasspath NativeProbe $ClientScript $startupScript (Join-Path $PSScriptRoot 'scenarios.js') (Join-Path $instanceRoot 'config\cmdcam\scenes\remilia_spellcard_show.json')
    if ($LASTEXITCODE -ne 0) { throw 'Native Rhino interoperability regression failed' }
    & java -cp $testClasspath CheckInterop $ClientScript $startupScript (Join-Path $PSScriptRoot 'scenarios.js')
    if ($LASTEXITCODE -ne 0) { throw 'KubeJS command Component feedback regression failed' }
} finally {
    Pop-Location
}
