param(
    [ValidateSet("Auto", "Nvidia", "NvidiaCu128", "Cpu")]
    [string]$InstallType = "Auto",
    [switch]$SkipStartupTest,
    [switch]$LeaveServerRunning,
    [ValidateRange(1, 240)]
    [int]$StartupTimeoutMinutes = 45
)

$ErrorActionPreference = "Stop"
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$chatterboxDir = Join-Path $projectRoot "tools\chatterbox"
$referenceDir = Join-Path $projectRoot "server_tts\reference_audio"
$ttsConfigPath = Join-Path $projectRoot "character_files\modules\tts_config.yaml"
$launcherPath = Join-Path $projectRoot "server_tts\chatterbox_tts_server.py"
$port = 8004

$serverRepo = "https://github.com/devnen/Chatterbox-TTS-Server.git"
$serverCommit = "915ae289340e10c6047f27f47e22eae9bf350c32"
$engineRepo = "git+https://github.com/devnen/chatterbox-v2.git@cc0357396d9c73fc1e6c544ee40bb596020edd09"

function Invoke-CheckedCommand {
    param(
        [Parameter(Mandatory = $true)][string]$FilePath,
        [Parameter(Mandatory = $true)][string[]]$ArgumentList
    )

    & $FilePath @ArgumentList
    if ($LASTEXITCODE -ne 0) {
        throw "Command failed (exit code $LASTEXITCODE): $FilePath $($ArgumentList -join ' ')"
    }
}

function Resolve-InstallType {
    param([string]$RequestedType)

    if ($RequestedType -ne "Auto") {
        switch ($RequestedType) {
            "Nvidia" { return "nvidia" }
            "NvidiaCu128" { return "nvidia-cu128" }
            "Cpu" { return "cpu" }
        }
    }

    $nvidiaSmi = Get-Command "nvidia-smi.exe" -ErrorAction SilentlyContinue
    if (-not $nvidiaSmi) {
        $nvidiaSmi = Get-Command "nvidia-smi" -ErrorAction SilentlyContinue
    }
    if (-not $nvidiaSmi) {
        Write-Host "No NVIDIA GPU detected; using the CPU installation."
        return "cpu"
    }

    $gpuNames = & $nvidiaSmi.Source "--query-gpu=name" "--format=csv,noheader" 2>$null
    if ($LASTEXITCODE -ne 0 -or -not $gpuNames) {
        Write-Warning "nvidia-smi could not query the GPU; using CPU."
        return "cpu"
    }

    if (($gpuNames -join "`n") -match "(RTX\s*50\d{2}|RTX\s*PRO\s*6\d{3}|B200|GB200)") {
        return "nvidia-cu128"
    }
    return "nvidia"
}

function Get-ReferenceConfig {
    $content = Get-Content -LiteralPath $ttsConfigPath -Raw
    $pathMatches = [regex]::Matches(
        $content,
        '(?m)^\s*ref_audio_path:\s*(?:"([^"]+)"|''([^'']+)''|([^#\s]+))'
    )
    if ($pathMatches.Count -ne 1) {
        throw "$ttsConfigPath must contain exactly one tts_client_config.ref_audio_path."
    }

    $match = $pathMatches[0]
    foreach ($index in 1..3) {
        if ($match.Groups[$index].Success) {
            return [pscustomobject]@{
                Content = $content
                Path = $match.Groups[$index].Value.Trim()
            }
        }
    }
    throw "The configured reference path could not be read."
}

function Install-ChatterboxEnvironment {
    param(
        [Parameter(Mandatory = $true)][string]$PythonLauncher,
        [Parameter(Mandatory = $true)][string]$HardwareType
    )

    $installCode = @'
import importlib.util
import pathlib
import re
import sys

root = pathlib.Path(sys.argv[1]).resolve()
install_type = sys.argv[2]
start_path = root / "start.py"
spec = importlib.util.spec_from_file_location("chatterbox_start", start_path)
installer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(installer)
installer.VERBOSE_MODE = True

if not installer.is_embedded_python_available(root):
    print("Setting up the portable Python 3.10 environment ...", flush=True)
    if not installer.setup_embedded_python(root):
        raise SystemExit("Portable Python could not be set up.")

env_dir, python, pip = installer.get_embedded_python_paths(root)
installed, current_type = installer.get_install_state(env_dir)
if installed and current_type != install_type:
    raise SystemExit(
        f"The existing installation is '{current_type}', but "
        f"'{install_type}' was requested. Please reinstall "
        "manually first with start.py --reinstall."
    )

if not installed:
    installer.CHATTERBOX_REPO = sys.argv[3]
    if not installer.upgrade_pip(python):
        raise SystemExit("pip could not be updated.")
    if not installer.perform_installation(pip, install_type, root):
        raise SystemExit("The Chatterbox dependencies could not be installed.")
    installer._patch_chatterbox_watermarker(env_dir, True)
    installer._patch_chatterbox_mps_float32(env_dir, True)
    if not installer.verify_installation(python):
        raise SystemExit("The installed Python environment failed the check.")
    installer.save_install_state(env_dir, install_type)
else:
    print(f"Reusing the existing {current_type} environment.", flush=True)

config_path = root / "config.yaml"
config_text = config_path.read_bytes().decode("utf-8")

def update_scalar(section, key, value):
    global config_text
    section_pattern = re.compile(
        rf"(?ms)^{re.escape(section)}:[ \t]*\r?\n(.*?)(?=^[^\s#]|\Z)"
    )
    section_match = section_pattern.search(config_text)
    if section_match is None:
        raise SystemExit(f"Missing '{section}' section in {config_path}.")

    key_pattern = re.compile(
        rf"(?m)^([ \t]+{re.escape(key)}:[ \t]*)([^\r\n]*?)(\r?)$"
    )
    body, replacements = key_pattern.subn(
        lambda match: match.group(1) + value + match.group(3),
        section_match.group(1),
        count=1,
    )
    if replacements != 1:
        raise SystemExit(f"Missing '{section}.{key}' in {config_path}.")

    config_text = (
        config_text[:section_match.start(1)]
        + body
        + config_text[section_match.end(1):]
    )

update_scalar("server", "host", "127.0.0.1")
update_scalar("server", "port", "8004")
update_scalar("model", "repo_id", "chatterbox-turbo")
update_scalar("tts_engine", "reference_audio_path", "../../server_tts/reference_audio")
config_path.write_bytes(config_text.encode("utf-8"))

print(f"Chatterbox configuration updated: {config_path}", flush=True)
'@

    $helperPath = Join-Path ([System.IO.Path]::GetTempPath()) (
        "nova-chatterbox-install-{0}.py" -f [guid]::NewGuid().ToString("N")
    )
    try {
        [System.IO.File]::WriteAllText(
            $helperPath,
            $installCode,
            ([System.Text.UTF8Encoding]::new($false))
        )
        Invoke-CheckedCommand -FilePath $PythonLauncher -ArgumentList @(
            "-3.10", $helperPath, $chatterboxDir, $HardwareType, $engineRepo
        )
    }
    finally {
        if (Test-Path -LiteralPath $helperPath) {
            Remove-Item -LiteralPath $helperPath -Force
        }
    }
}

function Set-ConfiguredReferencePath {
    param([Parameter(Mandatory = $true)][string]$ReferenceFileName)

    $content = Get-Content -LiteralPath $ttsConfigPath -Raw
    $pathMatches = [regex]::Matches(
        $content,
        '(?m)^(\s*ref_audio_path:\s*)(?:"[^"]+"|''[^'']+''|[^#\s]+)'
    )
    if ($pathMatches.Count -ne 1) {
        throw "$ttsConfigPath must contain exactly one tts_client_config.ref_audio_path."
    }

    $match = $pathMatches[0]
    $replacement = $match.Groups[1].Value +
        '"server_tts/reference_audio/' + $ReferenceFileName + '"'
    $updatedContent = $content.Substring(0, $match.Index) +
        $replacement +
        $content.Substring($match.Index + $match.Length)
    [System.IO.File]::WriteAllText($ttsConfigPath, $updatedContent)
}

function Test-StartupGeneration {
    param([int]$TimeoutMinutes)

    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $connect = $client.BeginConnect("127.0.0.1", $port, $null, $null)
        if ($connect.AsyncWaitHandle.WaitOne(500) -and $client.Connected) {
            throw "Port $port is already in use. Stop the existing service and run the installation again."
        }
    }
    finally {
        $client.Dispose()
    }

    $python = Join-Path $chatterboxDir "python_embedded\python.exe"
    $embeddedDir = Join-Path $chatterboxDir "python_embedded"
    $logsDir = Join-Path $projectRoot "server_tts\logs"
    New-Item -ItemType Directory -Path $logsDir -Force | Out-Null
    $stdoutPath = Join-Path $logsDir "install_smoke_test.stdout.log"
    $stderrPath = Join-Path $logsDir "install_smoke_test.stderr.log"

    $startInfo = New-Object System.Diagnostics.ProcessStartInfo
    $startInfo.FileName = $python
    $startInfo.Arguments = '"' + $launcherPath + '"'
    $startInfo.WorkingDirectory = $chatterboxDir
    $startInfo.UseShellExecute = $false
    $startInfo.CreateNoWindow = $true
    $startInfo.RedirectStandardOutput = -not $LeaveServerRunning
    $startInfo.RedirectStandardError = -not $LeaveServerRunning
    $startInfo.EnvironmentVariables["PATH"] = (
        "$embeddedDir;$(Join-Path $embeddedDir 'Scripts');$env:PATH"
    )

    $process = New-Object System.Diagnostics.Process
    $process.StartInfo = $startInfo
    if (-not $process.Start()) {
        throw "The Chatterbox startup test could not be started."
    }

    $stdoutTask = $null
    $stderrTask = $null
    if (-not $LeaveServerRunning) {
        $stdoutTask = $process.StandardOutput.ReadToEndAsync()
        $stderrTask = $process.StandardError.ReadToEndAsync()
    }
    $deadline = (Get-Date).AddMinutes($TimeoutMinutes)
    $nextProgressMessage = (Get-Date).AddSeconds(30)
    $startupPassed = $false

    try {
        while ((Get-Date) -lt $deadline) {
            if ($process.HasExited) {
                break
            }

            if ((Get-Date) -ge $nextProgressMessage) {
                $elapsed = [int]((Get-Date) - $process.StartTime).TotalMinutes
                Write-Host "Loading the TTS model; please wait ($elapsed min)."
                $nextProgressMessage = (Get-Date).AddSeconds(30)
            }

            try {
                $modelInfo = Invoke-RestMethod `
                    -Uri "http://127.0.0.1:$port/api/model-info" `
                    -TimeoutSec 10
                if ($modelInfo.loaded -eq $true) {
                    $startupPassed = $true
                    break
                }
            }
            catch {
                Start-Sleep -Seconds 3
            }
        }
    }
    finally {
        $keepServerRunning = $LeaveServerRunning -and $startupPassed
        if (-not $keepServerRunning -and -not $process.HasExited) {
            Stop-Process -Id $process.Id -Force
        }
        if (-not $keepServerRunning) {
            $process.WaitForExit()
        }

        if ($stdoutTask) {
            $stdout = $stdoutTask.GetAwaiter().GetResult()
            $stderr = $stderrTask.GetAwaiter().GetResult()
            Set-Content -LiteralPath $stdoutPath -Value $stdout -Encoding UTF8
            Set-Content -LiteralPath $stderrPath -Value $stderr -Encoding UTF8
        }
        $process.Dispose()
    }

    if (-not $startupPassed) {
        $logs = @()
        if (Test-Path -LiteralPath $stdoutPath) {
            $logs += Get-Content -LiteralPath $stdoutPath -Tail 30
        }
        if (Test-Path -LiteralPath $stderrPath) {
            $logs += Get-Content -LiteralPath $stderrPath -Tail 30
        }
        $details = $logs -join [Environment]::NewLine
        throw "The TTS startup test failed or timed out after $TimeoutMinutes minutes. Logs: $stdoutPath and $stderrPath`n$details"
    }

    Write-Host "Model loaded; the startup generation and WAV check succeeded."
    if ($LeaveServerRunning) {
        Write-Host "The TTS server keeps running on http://127.0.0.1:$port."
    }
    else {
        Write-Host "The test server was stopped. Start TTS later with start_servers.bat."
    }
}

try {
    Write-Host "Project Nova - Chatterbox Turbo Installation"
    Write-Host "Project folder: $projectRoot"

    if (-not (Test-Path -LiteralPath $ttsConfigPath -PathType Leaf)) {
        throw "TTS configuration is missing: $ttsConfigPath"
    }
    if (-not (Test-Path -LiteralPath $launcherPath -PathType Leaf)) {
        throw "Nova TTS launcher is missing: $launcherPath"
    }

    $git = Get-Command "git.exe" -ErrorAction SilentlyContinue
    if (-not $git) {
        $git = Get-Command "git" -ErrorAction SilentlyContinue
    }
    if (-not $git -and -not (Test-Path -LiteralPath (Join-Path $chatterboxDir "start.py"))) {
        throw "Git is not installed. Install Git for Windows and run this program again."
    }

    $pythonLauncher = Get-Command "py.exe" -ErrorAction SilentlyContinue
    if (-not $pythonLauncher) {
        $pythonLauncher = Get-Command "py" -ErrorAction SilentlyContinue
    }
    if (-not $pythonLauncher) {
        throw "The Python launcher 'py' is missing. Install Python 3.10 (including the Python launcher) and run this program again."
    }
    & $pythonLauncher.Source "-3.10" "-c" "import sys; sys.exit(0 if sys.version_info[:2] == (3, 10) else 1)" 2>$null
    if ($LASTEXITCODE -ne 0) {
        throw "Python 3.10 is missing. Install Python 3.10 and the Python launcher from https://www.python.org/downloads/release/python-31011/."
    }

    if (-not (Test-Path -LiteralPath $chatterboxDir)) {
        New-Item -ItemType Directory -Path (Split-Path $chatterboxDir -Parent) -Force | Out-Null
        Write-Host "Downloading Chatterbox TTS Server version $serverCommit ..."
        Invoke-CheckedCommand -FilePath $git.Source -ArgumentList @(
            "clone", "--no-checkout", $serverRepo, $chatterboxDir
        )
        Invoke-CheckedCommand -FilePath $git.Source -ArgumentList @(
            "-C", $chatterboxDir, "checkout", "--detach", $serverCommit
        )
    }
    elseif (-not (Test-Path -LiteralPath (Join-Path $chatterboxDir "start.py"))) {
        throw "The folder $chatterboxDir exists but contains no start.py. It was not changed."
    }

    $referenceConfig = Get-ReferenceConfig
    $configuredReference = $referenceConfig.Path.Replace("/", "\")
    if ([System.IO.Path]::IsPathRooted($configuredReference)) {
        $referenceSource = $configuredReference
    }
    else {
        $referenceSource = Join-Path $projectRoot $configuredReference
    }

    if (-not (Test-Path -LiteralPath $referenceSource -PathType Leaf)) {
        Write-Host "The reference file named in the TTS config is missing:"
        Write-Host "  $referenceSource"
        $referenceSource = (Read-Host "Pfad zur Referenzaufnahme eingeben (WAV empfohlen)").Trim('"')
    }
    if (-not (Test-Path -LiteralPath $referenceSource -PathType Leaf)) {
        throw "Reference recording not found: $referenceSource"
    }

    $referenceFileName = Split-Path -Path $referenceSource -Leaf
    if ($referenceFileName -match '[/\\]|\.\.') {
        throw "Invalid reference recording file name: $referenceFileName"
    }
    New-Item -ItemType Directory -Path $referenceDir -Force | Out-Null
    $referenceTarget = Join-Path $referenceDir $referenceFileName
    if ([System.IO.Path]::GetFullPath($referenceSource) -ne [System.IO.Path]::GetFullPath($referenceTarget)) {
        Copy-Item -LiteralPath $referenceSource -Destination $referenceTarget -Force
    }

    $relativeReferencePath = "server_tts/reference_audio/$referenceFileName"
    if ($referenceConfig.Path -ne $relativeReferencePath) {
        Set-ConfiguredReferencePath -ReferenceFileName $referenceFileName
    }

    $effectiveInstallType = Resolve-InstallType -RequestedType $InstallType
    Write-Host "Installation used: $effectiveInstallType"
    Install-ChatterboxEnvironment -PythonLauncher $pythonLauncher.Source -HardwareType $effectiveInstallType

    if (-not $SkipStartupTest) {
        Write-Host "Running the real TTS test. The first run downloads the Turbo model."
        Test-StartupGeneration -TimeoutMinutes $StartupTimeoutMinutes
    }

    Write-Host ""
    Write-Host "Chatterbox Turbo is set up."
    Write-Host "Start the Nova servers later with: start_servers.bat"
}
catch {
    Write-Error -Message $_.Exception.Message -ErrorAction Continue
    exit 1
}
