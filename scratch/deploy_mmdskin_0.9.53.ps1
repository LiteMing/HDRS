# Deploy MmdSkin 0.9.53 (b4d54ddc) after the game has exited. Run from the ReSt root:
#   pwsh -File scratch\deploy_mmdskin_0.9.53.ps1
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
$name = 'mmdskin-forge-1.0.5-1.20.1-HCDRS_0.9.53-windows-x64.jar'
$src = "D:\IdeaProjects\MC模组\MC-MMD-rust\forge\build\libs\$name"
$sha = 'ff51b50cd9266db65d9ce77fee4835460afbc01df168abbeef3cc5dff52fd7d8'
if ((Get-FileHash $src -Algorithm SHA256).Hash.ToLower() -ne $sha) { throw "Built jar changed since review: $src" }
Get-ChildItem mods -Filter 'mmdskin-forge-*.jar' | Where-Object Name -ne $name | ForEach-Object {
    Move-Item $_.FullName (Join-Path 'mods\backup' $_.Name) -Force; "backup: $($_.Name)" }
Copy-Item $src "mods\$name" -Force
$bytes = (Get-Item "mods\$name").Length
$lock = Get-Content mods_lock.json -Raw -Encoding utf8
$start = $lock.IndexOf('"mmdskin": {'); $end = $lock.IndexOf('"owned_scripts"', $start)
$block = $lock.Substring($start, $end - $start)
$new = $block -replace '"jar": "[^"]*"', "`"jar`": `"$name`"" `
    -replace '"version": "[^"]*"', '"version": "1.0.5-1.20.1-HCDRS_0.9.53"' -replace '"bytes": \d+', "`"bytes`": $bytes" `
    -replace '"sha256": "[^"]*"', "`"sha256`": `"$sha`"" -replace '"source_commit": "[^"]*"', '"source_commit": "b4d54ddc"'
$stamp = (Get-Date).ToString("yyyy-MM-dd'T'HH:mm:ss") + '+08:00'
$lock = $lock.Remove($start, $end - $start).Insert($start, $new) -replace '"updated_at": "[^"]*"', "`"updated_at`": `"$stamp`""
[IO.File]::WriteAllText((Resolve-Path mods_lock.json), $lock, [Text.UTF8Encoding]::new($false))
Get-ChildItem mods -Filter 'mmdskin*' | Select-Object -ExpandProperty Name
# AGENTS.md: the touch regression must pass against the installed MmdSkin before committing.
pwsh -File kubejs/tests/run_touch_regression.ps1
if ($LASTEXITCODE -ne 0) { throw 'Touch regression failed; mods_lock.json left uncommitted' }
# Commit only the lock file, so anything another session has staged stays out of this commit.
git add mods_lock.json
git commit -q -m "Lock MmdSkin 0.9.53 (b4d54ddc): mesh-precise cleanup of cloth severed by cutouts (setCloth)" -- mods_lock.json
git --no-pager log --oneline -1
