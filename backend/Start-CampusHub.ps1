$ErrorActionPreference = "Stop"

Set-Location $PSScriptRoot

Write-Host "Starting CampusHub..." -ForegroundColor Cyan

$connection = Get-NetTCPConnection `
    -LocalPort 8080 `
    -State Listen `
    -ErrorAction SilentlyContinue

if ($connection) {
    Write-Host "Port 8080 is already in use. Stop the existing backend first." -ForegroundColor Red
    return
}

try {

    # MySQL
    $env:SPRING_DATASOURCE_URL = "jdbc:mysql://localhost:3306/campushub"
    $env:SPRING_DATASOURCE_USERNAME = "root"

    $dbPassword = Read-Host "Enter MySQL root password" -AsSecureString

    $env:SPRING_DATASOURCE_PASSWORD = [System.Net.NetworkCredential]::new("", $dbPassword).Password

    Remove-Variable dbPassword

    # Gmail
    $env:CAMPUSHUB_MAIL_USERNAME = "campushub.officialnotification@gmail.com"

    $mailPassword = Read-Host "Enter Gmail app password" -AsSecureString

    $env:CAMPUSHUB_MAIL_PASSWORD = ([System.Net.NetworkCredential]::new("", $mailPassword).Password) -replace '\s',''

    Remove-Variable mailPassword

    if ($env:CAMPUSHUB_MAIL_PASSWORD.Length -ne 16) {
        throw "Invalid Gmail app password length."
    }

    # VAPID keys
    $keyDir = "$env:LOCALAPPDATA\CampusHub"

    $env:CAMPUSHUB_VAPID_PUBLIC_KEY = (Get-Content "$keyDir\vapid-public.txt" -Raw).Trim()

    $privateKey = ConvertTo-SecureString ((Get-Content "$keyDir\vapid-private.dpapi" -Raw).Trim())

    $env:CAMPUSHUB_VAPID_PRIVATE_KEY = [System.Net.NetworkCredential]::new("", $privateKey).Password

    Remove-Variable privateKey

    if ($env:CAMPUSHUB_VAPID_PUBLIC_KEY.Length -ne 87 -or
        $env:CAMPUSHUB_VAPID_PRIVATE_KEY.Length -ne 43) {

        throw "Invalid VAPID keys."
    }

    # Enable reminders
    $env:CAMPUSHUB_REMINDERS_ENABLED = "true"
    $env:CAMPUSHUB_PUSH_ENABLED = "true"

    # Find Maven
    $maven = Get-ChildItem `
        -Path "$env:LOCALAPPDATA\Programs\IntelliJ IDEA*" `
        -Filter "mvn.cmd" `
        -Recurse -ErrorAction SilentlyContinue |
        Select-Object -First 1

    if (-not $maven) {
        throw "Maven not found."
    }

    Write-Host "Configuration ready!" -ForegroundColor Green

    & $maven.FullName clean compile

    if ($LASTEXITCODE -ne 0) {
        throw "Compilation failed."
    }

    & $maven.FullName spring-boot:run

} finally {

    Remove-Item Env:SPRING_DATASOURCE_PASSWORD -ErrorAction SilentlyContinue
    Remove-Item Env:CAMPUSHUB_MAIL_PASSWORD -ErrorAction SilentlyContinue
    Remove-Item Env:CAMPUSHUB_VAPID_PRIVATE_KEY -ErrorAction SilentlyContinue
}
