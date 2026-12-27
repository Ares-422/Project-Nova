Write-Host "==========================================" -ForegroundColor Cyan
Write-Host "   Project Nova - FFmpeg Setup" -ForegroundColor Cyan
Write-Host "==========================================" -ForegroundColor Cyan
$ffmpegPath = Join-Path $PSScriptRoot "..\..\tools\ffmpeg-n8.0-latest-win64-gpl-8.0\bin"
$ffmpegPath = [System.IO.Path]::GetFullPath($ffmpegPath)

if (-not (Test-Path $ffmpegPath)) {
    Write-Host "[ERROR] FFmpeg path was not found: $ffmpegPath" -ForegroundColor Red
    exit 1
}

Write-Host "Configuring FFmpeg path: $ffmpegPath"

try {
    $reg = "HKCU:\Environment"
    $currentPath = (Get-ItemProperty $reg -Name Path -ErrorAction SilentlyContinue).Path
    
    if ($currentPath -notlike "*$ffmpegPath*") {
        Write-Host "Adding FFmpeg to the user PATH..." -ForegroundColor Yellow
        $newPath = if ($currentPath) { "$currentPath;$ffmpegPath" } else { $ffmpegPath }
        Set-ItemProperty $reg -Name Path -Value $newPath
        
        # Notify Explorer/system about the change
        [Environment]::SetEnvironmentVariable("Path", $newPath, "User")
        Write-Host "[SUCCESS] FFmpeg was successfully added to PATH." -ForegroundColor Green
    } else {
        Write-Host "[INFO] FFmpeg is already in PATH." -ForegroundColor Cyan
    }
} catch {
    Write-Host "[ERROR] Could not update PATH: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}
