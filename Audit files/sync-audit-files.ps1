$ErrorActionPreference = 'Continue'

$src = 'C:\Users\bizgr\.lmstudio\apps\bionic\projects\d49037d8-47f4-5808-9028-c707de117f8f\workspace'
$dst = $PSScriptRoot

$files = @(
  @{ from = "$src\cloud\server.js";       to = "$dst\server.js" },
  @{ from = "$src\cloud\Dockerfile";      to = "$dst\Dockerfile" },
  @{ from = "$src\cloud\package.json";    to = "$dst\package.json" },
  @{ from = "$src\cloud\README.md";       to = "$dst\README.md" },
  @{ from = "$src\cloud\.env.example";    to = "$dst\.env.example" },
  @{ from = "$src\render.yaml";           to = "$dst\render.yaml" }
)

function Find-Git {
  $g = Get-Command git -ErrorAction SilentlyContinue
  if ($g) { return $g.Source }
  $dirs = Get-ChildItem "$env:LOCALAPPDATA\GitHubDesktop" -Directory -Filter 'app-*' -ErrorAction SilentlyContinue |
          Sort-Object Name -Descending
  foreach ($d in $dirs) {
    $p = Join-Path $d.FullName 'resources\app\git\cmd\git.exe'
    if (Test-Path $p) { return $p }
  }
  return $null
}

Write-Host ''
Write-Host '  Syncing latest app files...' -ForegroundColor Cyan
$missing = 0
foreach ($f in $files) {
  if (Test-Path $f.from) {
    Copy-Item $f.from $f.to -Force
    Write-Host ('   updated ' + (Split-Path $f.to -Leaf))
  } else {
    Write-Host ('   MISSING source: ' + $f.from) -ForegroundColor Yellow
    $missing++
  }
}

$build = ''
try {
  $m = (Select-String -Path (Join-Path $dst 'server.js') -Pattern "build: '([^']+)'" -AllMatches).Matches
  if ($m) { $build = ($m.Value -join ', ') }
} catch {}

Write-Host ''
Write-Host ('  Files synced. Build = ' + $build) -ForegroundColor Green

# ---------- git ----------
$git = Find-Git
if (-not $git) {
  Write-Host '  Git not found. Install Git or GitHub Desktop to enable auto-push.' -ForegroundColor Yellow
  exit
}

if (-not (Test-Path (Join-Path $dst '.git'))) {
  Write-Host ''
  Write-Host '  This folder is not a git repository yet, so it cannot push.' -ForegroundColor Yellow
  Write-Host '  One-time setup:' -ForegroundColor Cyan
  Write-Host '    1. Open GitHub Desktop'
  Write-Host '    2. File > Add Local Repository > choose this folder'
  Write-Host '    3. Click "Publish repository" (or connect it to your existing repo)'
  Write-Host '    4. Run this sync again - it will commit and push automatically.'
  Write-Host ''
  exit
}

Write-Host ''
Write-Host '  Committing and pushing...' -ForegroundColor Cyan
& $git -C $dst add -A
$changes = & $git -C $dst status --porcelain
if ($changes) {
  $msg = 'Sync app files — ' + $build + ' — ' + (Get-Date -Format 'yyyy-MM-dd HH:mm')
  & $git -C $dst -c user.name='DM Audit Sync' -c user.email='dm-audit@local' commit -m $msg
  if ($LASTEXITCODE -eq 0) { Write-Host '   committed' -ForegroundColor Green }
} else {
  Write-Host '   no file changes to commit'
}

& $git -C $dst push -u origin HEAD
if ($LASTEXITCODE -eq 0) {
  Write-Host '   pushed to GitHub — Render will auto-deploy.' -ForegroundColor Green
} else {
  Write-Host '   push failed. Open GitHub Desktop once to sign in / authenticate, then run again.' -ForegroundColor Yellow
}

Write-Host ''
if ($missing -gt 0) { Write-Host "  ($missing source file(s) missing - nothing was deleted.)" -ForegroundColor Yellow }
