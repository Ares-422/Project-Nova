Write-Host "==========================================" -ForegroundColor Cyan
Write-Host "   Project Nova - Change drive letter" -ForegroundColor Cyan
Write-Host "==========================================" -ForegroundColor Cyan

$targetDrive = "E:"
$newDrive = "D:"

# Check for administrator rights
$currentPrincipal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $currentPrincipal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Host "[ERROR] This script requires administrator rights!" -ForegroundColor Red
    Write-Host "Please restart PowerShell as administrator." -ForegroundColor Yellow
    exit 1
}

# Check whether the new letter is already in use
if (Get-PSDrive -Name $newDrive.Replace(":", "") -ErrorAction SilentlyContinue) {
    Write-Host "[ERROR] The target drive $newDrive is already in use." -ForegroundColor Red
    exit 1
}

# Find the drive
Write-Host "Searching for drive $targetDrive..." -ForegroundColor Cyan
$disk = Get-WmiObject Win32_Volume | Where-Object { $_.DriveLetter -eq $targetDrive }

if (-not $disk) {
    Write-Host "[ERROR] Drive $targetDrive was not found." -ForegroundColor Red
    exit 1
}

# Perform the rename
try {
    Write-Host "Changing drive from $targetDrive to $newDrive..." -ForegroundColor Yellow
    $disk.DriveLetter = $newDrive
    $result = $disk.Put()
    
    if ($result.ReturnValue -eq 0) {
        Write-Host "[SUCCESS] Drive $targetDrive was successfully changed to $newDrive." -ForegroundColor Green
    } else {
        Write-Host "[ERROR] Failed to change the drive. Return value: $($result.ReturnValue)" -ForegroundColor Red
    }
} catch {
    Write-Host "[ERROR] An unexpected error occurred: $($_.Exception.Message)" -ForegroundColor Red
}

Write-Host "`nPress any key to exit..."
$null = [Console]::ReadKey($true)
