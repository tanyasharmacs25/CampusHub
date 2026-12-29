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

    # Brevo HTTPS email
    $env:BREVO_SENDER_EMAIL = Read-Host "Enter verified Brevo sender email"
    $env:BREVO_SENDER_NAME = "CampusHub"
    $apiKey = Read-Host "Enter Brevo API key" -AsSecureString
    $env:BREVO_API_KEY = [System.Net.NetworkCredential]::new("", $apiKey).Password
    Remove-Variable apiKey
    if ([string]::IsNullOrWhiteSpace($env:BREVO_API_KEY) -or
        [string]::IsNullOrWhiteSpace($env:BREVO_SENDER_EMAIL)) {
        throw "Brevo API key and verified sender email are required."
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
    Remove-Item Env:BREVO_API_KEY -ErrorAction SilentlyContinue
    Remove-Item Env:CAMPUSHUB_VAPID_PRIVATE_KEY -ErrorAction SilentlyContinue
}

