param([string]$CmdCamRoot = 'D:\IdeaProjects\CMDCam')
$ErrorActionPreference = 'Stop'
$instanceRoot = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$outputDir = Join-Path $CmdCamRoot 'build\tmp\classic-lockon-regression'
New-Item -ItemType Directory -Path $outputDir -Force | Out-Null
$rhino = Get-ChildItem -LiteralPath (Join-Path $instanceRoot 'mods') -Filter '*rhino*.jar' | Select-Object -First 1
if (!$rhino) { throw 'Installed Rhino JAR not found' }
$cpParts = @($outputDir, $rhino.FullName)
$cpParts += Get-Content -LiteralPath (Join-Path $CmdCamRoot 'build\classpath\cmdcam_server_minecraftClasspath.txt')
$testClasspath = $cpParts -join ';'
& javac -encoding UTF-8 --release 17 -proc:none -cp $testClasspath -d $outputDir (Join-Path $PSScriptRoot 'CheckClassicLockOn.java')
if ($LASTEXITCODE -ne 0) { throw 'LockOn test harness compilation failed' }
Push-Location -LiteralPath $outputDir
try {
    & java -cp $testClasspath CheckClassicLockOn (Join-Path $instanceRoot 'kubejs\client_scripts\yh_classic_lockon_aim.js') (Join-Path $instanceRoot 'kubejs\startup_scripts\yh_classic_lockon_bridge.js') (Join-Path $PSScriptRoot 'scenarios.js') (Join-Path $instanceRoot 'kubejs\client_scripts\smartkey\yh_classic_camera_prompts.js')
    if ($LASTEXITCODE -ne 0) { throw 'Classic LockOn regression failed' }
} finally {
    Pop-Location
}
