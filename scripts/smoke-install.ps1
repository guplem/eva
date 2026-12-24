# Checks install/install.ps1 the way a new person runs it: `irm ... | iex` in Windows PowerShell,
# from a fake release that a local web server serves, with the given executable.
# Then it checks Eva in the Installed apps of Windows, and install/uninstall.ps1: from the exact command
# of the Uninstall button, and with `irm ... | iex`.
# Usage: powershell -File scripts/smoke-install.ps1 <path to the Windows executable>
param([Parameter(Mandatory)] [string] $Executable)
$ErrorActionPreference = 'Stop'

$root = Join-Path ([IO.Path]::GetTempPath()) ('eva-smoke-install-' + [guid]::NewGuid())
$release = Join-Path $root 'release'
$bad = Join-Path $root 'bad'
New-Item -ItemType Directory -Path $release, $bad | Out-Null
Copy-Item $Executable (Join-Path $release 'eva-windows-x64.exe')
Copy-Item 'install/install.ps1' (Join-Path $release 'install.ps1')
Copy-Item 'install/uninstall.ps1' (Join-Path $release 'uninstall.ps1')
$hash = (Get-FileHash -Algorithm SHA256 (Join-Path $release 'eva-windows-x64.exe')).Hash.ToLower()
Set-Content -Path (Join-Path $release 'SHA256SUMS') -Value "$hash  eva-windows-x64.exe"
# A release whose checksum does not match its executable.
Copy-Item (Join-Path $release 'eva-windows-x64.exe'), (Join-Path $release 'install.ps1') $bad
Set-Content -Path (Join-Path $bad 'SHA256SUMS') -Value ('0' * 64 + '  eva-windows-x64.exe')

$target = Join-Path $root 'local\Programs\Eva\eva.exe'
$runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$appKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Eva'
# The registry has no folder of its own for this check, so it must never replace the entry of a real Eva.
if ((Test-Path $appKey) -or (Test-Path (Join-Path $env:LOCALAPPDATA 'Programs\Eva'))) { throw 'This computer has an installed Eva. Run this check on another one.' }
$key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment')
$originalPath = $key.GetValue('Path', $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
$originalKind = if ($null -ne $originalPath) { $key.GetValueKind('Path') } else { $null }
$key.Close()

function Assert-That([bool] $condition, [string] $problem) { if (-not $condition) { throw $problem } }

# Starts the installed Eva, and waits until she writes her own version in the Installed apps.
function Start-SmokeEva {
  $version = (& $target version).Trim()
  $global:smokeEva = Start-Process $target -ArgumentList '--instance', 'smoke' -WindowStyle Hidden -PassThru
  $deadline = (Get-Date).AddSeconds(60)
  # The name is the last value that Eva writes.
  while ($true) {
    $entry = Get-ItemProperty -Path $appKey -ErrorAction SilentlyContinue
    if ($entry -and $entry.DisplayVersion -eq $version -and $entry.DisplayName -eq 'Eva') { return }
    if ((Get-Date) -gt $deadline) { throw 'The started Eva did not write her entry within 60 seconds.' }
    Start-Sleep -Milliseconds 500
  }
}

# Starts a command such as the one of the Uninstall button, with the answers as its typed input. It starts
# in the program folder, the worst place: Windows deletes no folder that is a current folder.
function Start-Uninstall([string] $command, [string[]] $answers) {
  if ($command -notmatch '^"([^"]+)" (.+)$') { throw "The uninstall command has another form: $command" }
  $start = New-Object Diagnostics.ProcessStartInfo -ArgumentList $Matches[1], $Matches[2]
  $start.UseShellExecute = $false
  $start.RedirectStandardInput = $true
  $start.RedirectStandardOutput = $true
  $start.WorkingDirectory = Split-Path $target
  # A UTF-8 console would put a byte order mark before the first answer.
  [Console]::InputEncoding = New-Object Text.UTF8Encoding $false
  $process = [Diagnostics.Process]::Start($start)
  foreach ($line in $answers) { $process.StandardInput.WriteLine($line) }
  $process.StandardInput.Flush()
  return $process
}

# Reads the output until it holds the text, and leaves the uninstall waiting there.
function Wait-UninstallText([Diagnostics.Process] $process, [string] $text) {
  while ($true) {
    $line = $process.StandardOutput.ReadLineAsync()
    if (-not $line.Wait(60000) -or $null -eq $line.Result) { throw "The uninstall did not print: $text" }
    Write-Host $line.Result
    if ($line.Result -match $text) { return }
  }
}

# Runs the exact command of the Uninstall button to its end, and returns its output.
function Invoke-UninstallButton([string[]] $answers) {
  $process = Start-Uninstall (Get-ItemProperty -Path $appKey).UninstallString $answers
  $output = $process.StandardOutput.ReadToEndAsync()
  # Enter for every later question.
  foreach ($line in @('') * 12) { $process.StandardInput.WriteLine($line) }
  $process.StandardInput.Close()
  if (-not $process.WaitForExit(180000)) {
    $process.Kill()
    throw 'The uninstall did not end within 3 minutes.'
  }
  Write-Host $output.Result
  return $output.Result
}

$server = Start-Process python -ArgumentList '-m', 'http.server', '8765', '--bind', '127.0.0.1', '--directory', $root -PassThru -WindowStyle Hidden
try {
  # A slow runner can take more than a few seconds to start the server: wait until it answers.
  $deadline = (Get-Date).AddSeconds(60)
  while ($true) {
    try {
      Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:8765/release/SHA256SUMS' | Out-Null
      break
    } catch {
      if ((Get-Date) -gt $deadline) { throw 'The local web server did not start within 60 seconds.' }
      Start-Sleep -Milliseconds 500
    }
  }
  # Eva goes into a new LOCALAPPDATA, so the check sees only this install.
  $env:LOCALAPPDATA = Join-Path $root 'local'
  New-Item -ItemType Directory -Path $env:LOCALAPPDATA | Out-Null
  $env:EVA_INSTALL_SKIP_SETUP = '1'

  $env:EVA_INSTALL_BASE_URL = 'http://127.0.0.1:8765/bad'
  # The script prints its errors instead of throwing them, so the test reads what it printed.
  $output = irm 'http://127.0.0.1:8765/bad/install.ps1' | iex 6>&1 | Out-String
  if ($output -notmatch 'does not match its checksum') { throw "The bad release did not stop on its checksum: $output" }
  if (Test-Path $target) { throw 'The install went on with a wrong checksum.' }

  $env:EVA_INSTALL_BASE_URL = 'http://127.0.0.1:8765/release'
  irm 'http://127.0.0.1:8765/release/install.ps1' | iex
  & $target version
  if ($LASTEXITCODE -ne 0) { throw 'The installed Eva does not start.' }
  $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  if (($userPath -split ';') -notcontains (Split-Path $target)) { throw 'The user PATH lacks the Eva folder.' }

  # A second run replaces Eva, and adds the folder to the PATH only once.
  irm 'http://127.0.0.1:8765/release/install.ps1' | iex
  & $target version
  if ($LASTEXITCODE -ne 0) { throw 'Eva does not start after a second install.' }
  $count = @([Environment]::GetEnvironmentVariable('Path', 'User') -split ';' | Where-Object { $_ -eq (Split-Path $target) }).Count
  if ($count -ne 1) { throw "The user PATH holds the Eva folder $count times." }

  # With no git, the script asks winget for an install for this user first, and for every user
  # only when that fails. A stand-in records each call: under `iex`, a function wins over winget.exe.
  # Git stays installed on the computer, so the PATH refresh after winget finds it again.
  $fullPath = $env:Path
  foreach ($userInstallFails in $false, $true) {
    $env:Path = ($fullPath -split ';' | Where-Object { $_ -notmatch '\\Git\\' }) -join ';'
    if (Get-Command git -ErrorAction SilentlyContinue) { throw 'The test could not hide git.' }
    $global:wingetCalls = @()
    $global:userInstallFails = $userInstallFails
    function global:winget {
      $global:wingetCalls += , ($args -join ' ')
      $global:LASTEXITCODE = if ($global:userInstallFails -and ($args -contains '--scope')) { 1 } else { 0 }
    }
    irm 'http://127.0.0.1:8765/release/install.ps1' | iex
    Remove-Item function:global:winget
    $expected = if ($userInstallFails) { 2 } else { 1 }
    if ($global:wingetCalls.Count -ne $expected) { throw "winget ran $($global:wingetCalls.Count) times: $($global:wingetCalls -join ' | ')" }
    if ($global:wingetCalls[0] -notmatch 'install --id Git\.Git .*--scope user$') { throw "The first winget call was: $($global:wingetCalls[0])" }
    if ($userInstallFails -and $global:wingetCalls[1] -match '--scope') { throw "The second winget call was: $($global:wingetCalls[1])" }
  }
  $env:Path = $fullPath

  # The setup, which the install command starts, puts Eva in the Installed apps.
  $env:APPDATA = Join-Path $root 'roaming'
  New-Item -ItemType Directory -Path $env:APPDATA | Out-Null
  $smokeHome = Join-Path $env:APPDATA 'eva-smoke'
  $vault = Join-Path $root 'vault'
  $script = Join-Path (Split-Path $target) 'uninstall.ps1'
  $answersOfSetup = @{
    EVA_TIME_ZONE = 'Europe/Madrid'; EVA_PORT = '7534'; EVA_VAULT_PATH = $vault; EVA_CREATE_VAULT = 'yes'
    EVA_PERSON_NAME = 'Test Person'; EVA_VAULT_PASSWORD = 'a long smoke test password'; EVA_INSTALL_ENGINES = 'no'
  }
  foreach ($name in $answersOfSetup.Keys) { Set-Item "env:$name" $answersOfSetup[$name] }
  & $target --instance smoke setup --non-interactive
  Assert-That ($LASTEXITCODE -eq 0) 'The setup of the smoke Eva failed.'
  foreach ($name in $answersOfSetup.Keys) { Remove-Item "env:$name" }

  $entry = Get-ItemProperty -Path $appKey
  $powershell = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
  $expectedEntry = @{
    DisplayName = 'Eva'; DisplayVersion = (& $target version).Trim(); DisplayIcon = $target; Publisher = 'guplem'
    InstallLocation = (Split-Path $target); NoModify = 1; NoRepair = 1
    EstimatedSize = [Math]::Ceiling((Get-Item $target).Length / 1KB)
    UninstallString = "`"$powershell`" -NoProfile -ExecutionPolicy Bypass -File `"$script`""
  }
  foreach ($name in $expectedEntry.Keys) {
    Assert-That ($entry.$name -eq $expectedEntry[$name]) "The entry has $name = $($entry.$name), not $($expectedEntry[$name])."
  }
  Assert-That ((Get-FileHash $script).Hash -eq (Get-FileHash 'install/uninstall.ps1').Hash) 'The script beside the program is another one.'

  # A copy from before this feature has no script, and an update leaves an old version: a start corrects both.
  Set-ItemProperty -Path $appKey -Name 'DisplayVersion' -Value '0.0.1'
  Remove-Item $script
  Start-SmokeEva
  Assert-That (Test-Path $script) 'The start did not write the uninstall script again.'

  # The answer "none" changes nothing, and does not stop Eva. The window of the button waits for Enter.
  $button = Start-Uninstall (Get-ItemProperty -Path $appKey).UninstallString @('none')
  Wait-UninstallText $button 'Nothing was removed'
  Assert-That (-not $button.WaitForExit(5000)) 'The window of the button closed without a wait.'
  $button.StandardInput.WriteLine('')
  Assert-That ($button.WaitForExit(30000)) 'The window of the button did not close after Enter.'
  Assert-That (-not $global:smokeEva.HasExited) 'The answer none stopped Eva.'
  foreach ($path in $target, $script, $smokeHome, $vault, $appKey) { Assert-That (Test-Path $path) "The answer none removed $path." }
  # The one-line form runs in the person's own window, so it ends without a wait.
  $line = Start-Uninstall "`"$powershell`" -NoProfile -Command `"irm http://127.0.0.1:8765/release/uninstall.ps1 | iex`"" @('none')
  Wait-UninstallText $line 'Nothing was removed'
  Assert-That ($line.WaitForExit(30000)) 'The one-line uninstall waited at its end.'

  # When another Eva stays, the program and the entry stay.
  $otherHome = Join-Path $env:APPDATA 'eva-other'
  New-Item -ItemType Directory -Path $otherHome | Out-Null
  Set-Content -Path (Join-Path $otherHome 'config.json') -Value '{}'
  # A project clone with a file that no commit holds: the uninstall names it before it deletes (#1517).
  $unsaved = Join-Path $otherHome 'vault\Projects\2026-01-31-0915-example-app\repos\clone-0\example-app'
  git init -q $unsaved
  Set-Content -Path (Join-Path $unsaved 'new.txt') -Value 'new'
  $output = Invoke-UninstallButton @('other', 'y')
  Assert-That ($output.Contains($unsaved)) "The uninstall did not name the clone with unsaved work: $output"
  Assert-That (-not (Test-Path $otherHome)) "The other Eva stayed: $output"
  foreach ($path in $target, $script, $smokeHome, $appKey) { Assert-That (Test-Path $path) "The uninstall of the other Eva removed $path." }

  # When the person keeps the program, the entry stays.
  $output = Invoke-UninstallButton @('', 'n', 'n')
  Assert-That ($global:smokeEva.HasExited) 'The uninstall did not stop Eva.'
  foreach ($path in $target, $script, $smokeHome, $appKey) { Assert-That (Test-Path $path) "The kept program lost $path." }

  # A file that Windows cannot delete stops the uninstall. The entry stays, so the button works again.
  $held = [IO.File]::Open((Join-Path (Split-Path $target) 'held.txt'), 'Create', 'ReadWrite', 'None')
  try { $output = Invoke-UninstallButton @('', 'n', 'y') } finally { $held.Close() }
  Assert-That ($output -match 'uninstall stopped') "The held file did not stop the uninstall: $output"
  foreach ($path in $script, $appKey) { Assert-That (Test-Path $path) "The stopped uninstall removed $path." }

  # Now everything of the program goes. The folder of the Eva and the vault stay, as answered.
  $output = Invoke-UninstallButton @('', 'n', 'y')
  foreach ($path in (Split-Path $target), $appKey) { Assert-That (-not (Test-Path $path)) "The uninstall kept ${path}: $output" }
  Assert-That (([Environment]::GetEnvironmentVariable('Path', 'User') -split ';') -notcontains (Split-Path $target)) 'The user PATH still holds the Eva folder.'
  foreach ($path in (Join-Path $smokeHome 'config.json'), (Join-Path $vault 'AGENTS.md')) { Assert-That (Test-Path $path) "The uninstall removed $path." }

  # A new install finds the same Eva again, and her start puts her back in the list.
  irm 'http://127.0.0.1:8765/release/install.ps1' | iex
  Start-SmokeEva
  # Her script for Windows Search can outlive her for some seconds, and it holds her folder.
  Stop-Process -InputObject $global:smokeEva -Force
  $deadline = (Get-Date).AddSeconds(60)
  while (Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe' AND CommandLine LIKE '%sync-search-scope%'") {
    if ((Get-Date) -gt $deadline) { throw 'The Windows Search script did not end within 60 seconds.' }
    Start-Sleep -Milliseconds 500
  }

  # The one-line uninstall deletes the folder of an Eva, then the program and its PATH entry.
  # A stand-in gives the answers, as for winget above. Each empty answer is Enter.
  # A fresh Windows user has no Run key until a program adds a start at logon.
  if (-not (Test-Path $runKey)) { New-Item -Path $runKey | Out-Null }
  New-ItemProperty -Path $runKey -Name 'Eva-smoke' -Value 'smoke' -Force | Out-Null
  $global:answers = [Collections.Queue]::new([string[]]@('', 'y', ''))
  function global:Read-Host { if ($global:answers.Count -gt 0) { $global:answers.Dequeue() } else { '' } }
  $output = irm 'http://127.0.0.1:8765/release/uninstall.ps1' | iex 6>&1 | Out-String
  Remove-Item function:global:Read-Host
  if ($output -match 'uninstall stopped') { throw "The uninstall stopped: $output" }
  if (Test-Path $smokeHome) { throw 'The uninstall kept the folder of the Eva.' }
  if (Test-Path (Split-Path $target)) { throw 'The uninstall kept the eva program.' }
  if (Test-Path $appKey) { throw 'The uninstall kept Eva in the Installed apps.' }
  if (([Environment]::GetEnvironmentVariable('Path', 'User') -split ';') -contains (Split-Path $target)) { throw 'The user PATH still holds the Eva folder.' }
  if ($null -ne (Get-ItemProperty -Path $runKey -Name 'Eva-smoke' -ErrorAction SilentlyContinue)) { throw 'The uninstall kept the start at logon.' }
  # The CI step exits with the last program's exit code. Here that is the uninstall's
  # `schtasks /Query`, which fails as expected: this runner has no old logon task.
  $global:LASTEXITCODE = 0
  Write-Host 'The install and uninstall scripts passed the smoke test.'
} finally {
  Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue
  if ($global:smokeEva) { Stop-Process -InputObject $global:smokeEva -Force -ErrorAction SilentlyContinue }
  Remove-Item -Recurse -Force $appKey -ErrorAction SilentlyContinue
  Remove-ItemProperty -Path $runKey -Name 'Eva-smoke' -ErrorAction SilentlyContinue
  # A local run gives back the user PATH exactly as it was, with its registry kind.
  $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
  if ($null -eq $originalPath) { $key.DeleteValue('Path', $false) } else { $key.SetValue('Path', $originalPath, $originalKind) }
  $key.Close()
  Remove-Item -Recurse -Force $root -ErrorAction SilentlyContinue
}
