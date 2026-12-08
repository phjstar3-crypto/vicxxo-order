# Encrypts product/price data and the Apps Script URL into data/locked.js with a password.
# Source files stay in private/ (never uploaded): private/products.js, private/settings.json
# Usage:  powershell -ExecutionPolicy Bypass -File tools\lock.ps1        (asks for the password)
#         powershell -ExecutionPolicy Bypass -File tools\lock.ps1 -Password "..."
param([string]$Password)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (-not $Password) {
  $s1 = Read-Host -AsSecureString 'New password for the order site'
  $s2 = Read-Host -AsSecureString 'Type it again'
  $p1 = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s1))
  $p2 = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s2))
  if ($p1 -ne $p2) { throw 'The two passwords do not match.' }
  $Password = $p1
}
if ($Password.Length -lt 6) { throw 'Use at least 6 characters.' }

$utf8 = New-Object Text.UTF8Encoding $false
$src = [IO.File]::ReadAllText((Join-Path $root 'private\products.js'), $utf8)
$updated = [regex]::Match($src, 'PRODUCTS_UPDATED_AT\s*=\s*"([^"]*)"').Groups[1].Value
$m = [regex]::Match($src, 'PRODUCTS_RAW\s*=\s*(\[[\s\S]*\])\s*;')
if (-not $m.Success) { throw 'PRODUCTS_RAW not found in private/products.js' }
$url = ''
$settingsPath = Join-Path $root 'private\settings.json'
if (Test-Path $settingsPath) { $url = ([IO.File]::ReadAllText($settingsPath, $utf8) | ConvertFrom-Json).appsScriptUrl }
$payload = '{"updatedAt":' + (ConvertTo-Json $updated) + ',"appsScriptUrl":' + (ConvertTo-Json ([string]$url)) + ',"products":' + $m.Groups[1].Value + '}'

$iter = 200000
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
$salt = New-Object byte[] 16; $rng.GetBytes($salt)
$iv = New-Object byte[] 16; $rng.GetBytes($iv)
$kdf = New-Object Security.Cryptography.Rfc2898DeriveBytes($Password, $salt, $iter, [Security.Cryptography.HashAlgorithmName]::SHA256)
$aes = [Security.Cryptography.Aes]::Create()
$aes.Mode = 'CBC'; $aes.Padding = 'PKCS7'; $aes.Key = $kdf.GetBytes(32); $aes.IV = $iv
$plain = $utf8.GetBytes($payload)
$ct = $aes.CreateEncryptor().TransformFinalBlock($plain, 0, $plain.Length)

$out = "// Encrypted by tools/lock.ps1 - product data and settings (needs the site password)`n" +
  "window.LOCKED_DATA = {`"v`":1,`"iter`":$iter,`"salt`":`"$([Convert]::ToBase64String($salt))`",`"iv`":`"$([Convert]::ToBase64String($iv))`",`"ct`":`"$([Convert]::ToBase64String($ct))`"};`n"
[IO.File]::WriteAllText((Join-Path $root 'data\locked.js'), $out, $utf8)
"Locked: $((ConvertFrom-Json $m.Groups[1].Value).Count) products, appsScriptUrl " + $(if ($url) { 'set' } else { 'empty (demo mode)' })
