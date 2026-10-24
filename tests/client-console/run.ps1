param(
    [string]$CmdCamRoot = 'D:\IdeaProjects\CMDCam',
    [string]$ClientScripts = ''
)
$ErrorActionPreference = 'Stop'
$instanceRoot = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
if (!$ClientScripts) { $ClientScripts = Join-Path $instanceRoot 'kubejs\client_scripts' }
$outputDir = Join-Path $CmdCamRoot 'build\tmp\client-console-regression'
New-Item -ItemType Directory -Path $outputDir -Force | Out-Null
$rhino = Get-ChildItem -LiteralPath (Join-Path $instanceRoot 'mods') -Filter '*rhino*.jar' | Select-Object -First 1
if (!$rhino) { throw 'Installed Rhino JAR not found' }
$cpParts = @($outputDir, $rhino.FullName)
$cpParts += Get-Content -LiteralPath (Join-Path $CmdCamRoot 'build\classpath\cmdcam_server_minecraftClasspath.txt')
$testClasspath = $cpParts -join ';'
& javac -encoding UTF-8 --release 17 -proc:none -cp $testClasspath -d $outputDir (Join-Path $PSScriptRoot 'CheckClientConsole.java')
if ($LASTEXITCODE -ne 0) { throw 'Console test harness compilation failed' }
# Keep any diagnostic runtime output away from the live instance logs.
Push-Location -LiteralPath $outputDir
try {
    & java -cp $testClasspath CheckClientConsole $ClientScripts
    if ($LASTEXITCODE -ne 0) { throw 'Client console isolation regression failed' }
} finally {
    Pop-Location
}
