Write-Host "==========================================" -ForegroundColor Cyan
Write-Host "   Project Nova - Node.js Setup" -ForegroundColor Cyan
Write-Host "==========================================" -ForegroundColor Cyan

$nodePath = Join-Path $PSScriptRoot "..\..\tools\Node.js"
$nodePath = [System.IO.Path]::GetFullPath($nodePath)

if (-not (Test-Path $nodePath)) {
    Write-Host "[ERROR] Node.js path was not found: $nodePath" -ForegroundColor Red
    exit 1
}

Write-Host "Configuring Node.js path: $nodePath"

try {
    $reg = "HKCU:\Environment"
    $currentPath = (Get-ItemProperty $reg -Name Path -ErrorAction SilentlyContinue).Path
    
    if ($currentPath -notlike "*$nodePath*") {
        Write-Host "Adding Node.js to the user PATH..." -ForegroundColor Yellow
        $newPath = if ($currentPath) { "$currentPath;$nodePath" } else { $nodePath }
        Set-ItemProperty $reg -Name Path -Value $newPath
        
        # Notify Explorer/system about the change
        [Environment]::SetEnvironmentVariable("Path", $newPath, "User")
        Write-Host "[SUCCESS] Node.js was successfully added to PATH." -ForegroundColor Green
    } else {
        Write-Host "[INFO] Node.js is already in PATH." -ForegroundColor Cyan
    }
} catch {
    Write-Host "[ERROR] Could not update PATH: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}
