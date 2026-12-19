[CmdletBinding()]
param(
  [switch]$Mobile,
  [string]$Serial,
  [ValidateRange(1, 3600)]
  [int]$StartupTimeoutSeconds = 180,
  [switch]$SetupAll,
  [string]$KalaVenv,
  [switch]$SkipOffline
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$adminEnvFile = Join-Path $repoRoot 'admin-web\.env.local'
$adminEnvExample = Join-Path $repoRoot 'admin-web\.env.example'
$mobileScript = Join-Path (Split-Path -Parent $repoRoot) 'fallen-mobile\tools\start-firebase-emulator.ps1'
$offlineScript = Join-Path (Split-Path -Parent $repoRoot) 'fallen-mobile\tools\build-offline.mjs'
$buildOffline = $SetupAll -and $Mobile -and -not $SkipOffline

function Test-LocalPort {
  param([int]$Port)

  $client = [System.Net.Sockets.TcpClient]::new()
  try {
    $client.Connect([System.Net.IPAddress]::Loopback, $Port)
    return $true
  }
  catch [System.Net.Sockets.SocketException] {
    if ($_.Exception.SocketErrorCode -ne 'ConnectionRefused') { throw }
    return $false
  }
  finally {
    $client.Dispose()
  }
}

function Test-LocalDictionaryCallable {
  param([int]$Port)

  $region = if ($env:FUNCTION_REGION) { $env:FUNCTION_REGION } else { 'asia-southeast1' }
  $uri = "http://127.0.0.1:$Port/demo-fallen/$region/findWords"
  try {
    Invoke-WebRequest -UseBasicParsing -Uri $uri -Method Post -ContentType 'application/json' -Body '{"data":{}}' -TimeoutSec 5 | Out-Null
  }
  catch {
    # A loaded callable rejects the missing query before reading the dictionary.
    return ($null -ne $_.Exception.Response -and [int]$_.Exception.Response.StatusCode -eq 400)
  }
  return $false
}

function Assert-LocalPortAvailable {
  param([int]$Port)

  $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $Port)
  try {
    $listener.ExclusiveAddressUse = $true
    $listener.Start()
  }
  catch [System.Net.Sockets.SocketException] {
    if ($_.Exception.SocketErrorCode -eq 'AddressAlreadyInUse') {
      throw "Cong 127.0.0.1:${Port} dang duoc su dung. Hay dung tien trinh dang giu cong truoc khi khoi dong phien moi."
    }
    throw "Khong the mo cong 127.0.0.1:${Port} ($($_.Exception.SocketErrorCode)). $($_.Exception.Message)"
  }
  finally {
    $listener.Stop()
  }
}

function Invoke-LocalNpm {
  param([string[]]$NpmArguments)

  Push-Location -LiteralPath $repoRoot
  try {
    & $npm.Source @NpmArguments
    if ($LASTEXITCODE -ne 0) {
      throw "npm $($NpmArguments -join ' ') da loi (exit code $LASTEXITCODE)."
    }
  }
  finally {
    Pop-Location
  }
}

function Initialize-LocalSetup {
  $requiredNodeMajor = (Get-Content -LiteralPath (Join-Path $repoRoot '.nvmrc') -Raw).Trim()
  $node = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $node) { throw "Khong tim thay Node.js $requiredNodeMajor tren PATH." }
  $nodeVersion = & $node.Source --version
  if ($LASTEXITCODE -ne 0 -or $nodeVersion -notmatch "^v$requiredNodeMajor\.") {
    throw "Can Node.js $requiredNodeMajor tren PATH. Phien ban tren PATH la $nodeVersion."
  }

  $javaVersion = @(& $java.Source --version)[0]
  if ($LASTEXITCODE -ne 0 -or -not ($javaVersion -match '^(?:openjdk|java)\s+(\d+)') -or [int]$Matches[1] -lt 21) {
    throw 'Can Java 21 tro len. Hay kiem tra JAVA_HOME.'
  }

  $python = Get-Command py.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  $pythonSelector = @('-3.12')
  if (-not $python) {
    $python = Get-Command python.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    $pythonSelector = @()
  }
  if (-not $python) { throw 'Khong tim thay Python 3.12 64-bit.' }
  $pythonVersionOk = & $python.Source @pythonSelector -B -c 'import sys; print(sys.version_info[:2] == (3, 12) and sys.maxsize > 2**32)'
  if ($LASTEXITCODE -ne 0 -or $pythonVersionOk -ne 'True') {
    throw 'Can Python 3.12 64-bit de setup KALA/E5/FAISS.'
  }

  Write-Host 'Dang cai dependencies cua backend va admin web...' -ForegroundColor Cyan
  Invoke-LocalNpm -NpmArguments @('ci', '--include=dev', '--no-audit', '--no-fund')

  $kalaSetup = Join-Path $PSScriptRoot 'personalization\setup_kala.py'
  $kalaArguments = @()
  if ($KalaVenv) { $kalaArguments = @('--venv', ([IO.Path]::GetFullPath($KalaVenv))) }
  & $python.Source @pythonSelector -X utf8 -B $kalaSetup @kalaArguments
  if ($LASTEXITCODE -ne 0) { throw 'Setup KALA/E5/FAISS da loi. Xem log phia tren.' }
  $env:FALLEN_SEED_KALA = '1'

  $parseEnv = "JSON.stringify(require('node:util').parseEnv(require('node:fs').readFileSync(process.argv[1], 'utf8')))"
  $demoAdminEnv = & $node.Source -p $parseEnv $adminEnvExample
  if ($LASTEXITCODE -ne 0) { throw 'Khong doc duoc cau hinh mau cho admin web.' }
  foreach ($entry in ($demoAdminEnv | ConvertFrom-Json).PSObject.Properties) {
    [Environment]::SetEnvironmentVariable($entry.Name, [string]$entry.Value, 'Process')
  }
  Write-Host 'Dang build admin web cho Hosting Emulator...' -ForegroundColor Cyan
  Invoke-LocalNpm -NpmArguments @('run', 'build', '-w', 'admin-web')
}

$npm = Get-Command npm.cmd -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $npm) {
  throw 'Khong tim thay npm. Hay cai Node.js 22 va npm truoc khi chay.'
}

if ($Mobile -and -not (Test-Path -LiteralPath $mobileScript -PathType Leaf)) {
  throw "Khong tim thay script Android: $mobileScript"
}
if ($buildOffline -and -not (Test-Path -LiteralPath $offlineScript -PathType Leaf)) {
  throw "Khong tim thay $offlineScript. Hay cap nhat fallen-mobile sang nhanh beta."
}

$firebaseConfig = Get-Content -LiteralPath (Join-Path $repoRoot 'firebase.json') -Raw | ConvertFrom-Json
$adminPort = 5173
$kalaRecommendationPort = 8786
$emulatorPorts = $firebaseConfig.emulators.PSObject.Properties |
  ForEach-Object { $_.Value } |
  Where-Object { $_.port -and $_.enabled -ne $false } |
  ForEach-Object { [int]$_.port }
$ports = @($adminPort) + @($emulatorPorts)
if ($SetupAll) { $ports += $kalaRecommendationPort }

foreach ($port in $ports) {
  Assert-LocalPortAvailable -Port $port
}

. (Join-Path $PSScriptRoot 'emulator-env.ps1')
$java = Get-Command java.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $java) {
  throw 'Khong tim thay Java. Hay cai Java 21 tro len va kiem tra JAVA_HOME.'
}

$processes = [ordered]@{}
$setupLock = $null

try {
  if ($SetupAll) {
    $setupDirectory = Join-Path $repoRoot '.local'
    New-Item -ItemType Directory -Path $setupDirectory -Force | Out-Null
    try {
      $setupLock = [IO.File]::Open((Join-Path $setupDirectory 'setup-all.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
    }
    catch [IO.IOException] {
      throw 'Khong mo duoc khoa setup. Hay kiem tra co phien setup:all nao dang chay.'
    }
    Initialize-LocalSetup
    if (-not $env:FUNCTIONS_DISCOVERY_TIMEOUT) { $env:FUNCTIONS_DISCOVERY_TIMEOUT = '60' }
    foreach ($port in $ports) {
      Assert-LocalPortAvailable -Port $port
    }
  }

  foreach ($binary in @('firebase.cmd', 'tsc.cmd', 'vite.cmd')) {
    if (-not (Test-Path -LiteralPath (Join-Path $repoRoot "node_modules\.bin\$binary") -PathType Leaf)) {
      throw 'Chua co dependencies. Hay chay "npm ci" tai thu muc fallEN.'
    }
  }

  if (-not (Test-Path -LiteralPath $adminEnvFile)) {
    Copy-Item -LiteralPath $adminEnvExample -Destination $adminEnvFile
    Write-Host 'Da tao admin-web/.env.local tu cau hinh emulator mau.' -ForegroundColor Yellow
  }

  if ($SetupAll) {
    $environment = if ($KalaVenv) { [IO.Path]::GetFullPath($KalaVenv) }
      elseif ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA 'fallen-kala\venv312' }
      else { Join-Path $repoRoot '.local\kala-venv' }
    $kalaPython = Join-Path $environment 'Scripts\python.exe'
    $script = Join-Path $PSScriptRoot 'personalization\recommend_kala.py'
    $env:FALLEN_KALA_RECOMMENDER_PORT = "$kalaRecommendationPort"
    $processes['KALA E5 + FAISS'] = Start-Process -FilePath $kalaPython `
      -ArgumentList @('-X', 'utf8', '-B', ('"' + $script + '"'), '--port', "$kalaRecommendationPort") `
      -WorkingDirectory $repoRoot -NoNewWindow -PassThru
  }

  Write-Host 'Dang khoi dong Firebase backend va admin web...' -ForegroundColor Cyan
  Write-Host 'Nhan Ctrl+C de dung ca hai.' -ForegroundColor DarkGray

  $processes['Firebase'] = Start-Process -FilePath $npm.Source `
    -ArgumentList @('run', 'emulators') `
    -WorkingDirectory $repoRoot `
    -NoNewWindow `
    -PassThru

  $processes['Admin web'] = Start-Process -FilePath $npm.Source `
    -ArgumentList @('run', 'dev') `
    -WorkingDirectory $repoRoot `
    -NoNewWindow `
    -PassThru

  $startup = [System.Diagnostics.Stopwatch]::StartNew()
  $ready = $false
  while ($true) {
    foreach ($name in $processes.Keys) {
      $process = $processes[$name]
      if ($process.HasExited) {
        throw "$name da dung (exit code $($process.ExitCode)). Xem log phia tren."
      }
    }

    if (-not $ready) {
      $pendingPorts = @($ports | Where-Object { -not (Test-LocalPort -Port $_) })
      $portsReady = $pendingPorts.Count -eq 0
      $dictionaryReady = $portsReady -and (-not $SetupAll -or (Test-LocalDictionaryCallable -Port $firebaseConfig.emulators.functions.port))
      if ($dictionaryReady) {
        if ($SetupAll) {
          Write-Host 'Dang nap du lieu va tai khoan demo vao Firebase Emulator...' -ForegroundColor Cyan
          Invoke-LocalNpm -NpmArguments @('run', 'seed')
        }
        $ready = $true
        Write-Host 'Server local da san sang.' -ForegroundColor Green
        Write-Host "Admin:       http://127.0.0.1:$adminPort"
        if ($firebaseConfig.emulators.ui.enabled) {
          Write-Host "Emulator UI: http://127.0.0.1:$($firebaseConfig.emulators.ui.port)"
        }
        if ($Mobile) {
          $previousBackendRoot = $env:FALLEN_LOCAL_BACKEND_ROOT
          try {
            $env:FALLEN_LOCAL_BACKEND_ROOT = $repoRoot
            if ($buildOffline) {
              Write-Host 'Dang tao kho tu dien cho app Android...' -ForegroundColor Cyan
              & node.exe $offlineScript --running --python $kalaPython
              if ($LASTEXITCODE -ne 0) { throw 'Khong tao duoc kho tu dien cho app. Xem log phia tren.' }
            }
            & $mobileScript -ConnectOnly -Serial $Serial
          }
          finally {
            $env:FALLEN_LOCAL_BACKEND_ROOT = $previousBackendRoot
          }
        }
      }
      elseif ($startup.Elapsed.TotalSeconds -ge $StartupTimeoutSeconds) {
        if ($portsReady) { throw 'Firebase Functions da mo cong nhung callable findWords chua san sang. Xem log nap Cloud Functions phia tren.' }
        throw "Het thoi gian khoi dong. Cac cong chua san sang: $($pendingPorts -join ', '). Xem log phia tren."
      }
    }
    Start-Sleep -Milliseconds 500
  }
}
finally {
  if ($processes.Count -gt 0) {
    Write-Host "`nDang dung backend va admin web..." -ForegroundColor Yellow
  }
  foreach ($process in $processes.Values) {
    if (-not $process.HasExited) {
      & taskkill.exe /PID $process.Id /T /F 2>$null | Out-Null
    }
  }
  if ($setupLock) { $setupLock.Dispose() }
}
