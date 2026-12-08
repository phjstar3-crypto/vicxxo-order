# Encrypts product/price data into data/locked.js with a random data key.
# Only approved, logged-in partners get the key (from Apps Script, script property DATA_KEY).
# The key is kept in private/settings.json (never uploaded) and reused on every run,
# so after updating products you just run this again - no Apps Script change needed.
# Usage:  powershell -ExecutionPolicy Bypass -File tools\lock.ps1             (lock products)
#         powershell -ExecutionPolicy Bypass -File tools\lock.ps1 -CopyKey    (also copy DATA_KEY to the clipboard)
#         powershell -ExecutionPolicy Bypass -File tools\lock.ps1 -NewKey     (make a new key; update DATA_KEY afterwards)
param([switch]$CopyKey, [switch]$NewKey)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$utf8 = New-Object Text.UTF8Encoding $false

$src = [IO.File]::ReadAllText((Join-Path $root 'private\products.js'), $utf8)
$updated = [regex]::Match($src, 'PRODUCTS_UPDATED_AT\s*=\s*"([^"]*)"').Groups[1].Value
$m = [regex]::Match($src, 'PRODUCTS_RAW\s*=\s*(\[[\s\S]*\])\s*;')
if (-not $m.Success) { throw 'PRODUCTS_RAW not found in private/products.js' }

$settingsPath = Join-Path $root 'private\settings.json'
$keyB64 = ''
if ((Test-Path $settingsPath) -and -not $NewKey) {
  $s = [IO.File]::ReadAllText($settingsPath, $utf8) | ConvertFrom-Json
  if ($s.PSObject.Properties.Name -contains 'dataKey') { $keyB64 = [string]$s.dataKey }
}
$created = $false
if (-not $keyB64) {
  $k = New-Object byte[] 32
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($k)
  $keyB64 = [Convert]::ToBase64String($k)
  [IO.File]::WriteAllText($settingsPath, ('{ "dataKey": "' + $keyB64 + '" }'), $utf8)
  $created = $true
}

$payload = '{"updatedAt":' + (ConvertTo-Json $updated) + ',"products":' + $m.Groups[1].Value + '}'
$iv = New-Object byte[] 16
[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($iv)
$aes = [Security.Cryptography.Aes]::Create()
$aes.Mode = 'CBC'; $aes.Padding = 'PKCS7'; $aes.Key = [Convert]::FromBase64String($keyB64); $aes.IV = $iv
$plain = $utf8.GetBytes($payload)
$ct = $aes.CreateEncryptor().TransformFinalBlock($plain, 0, $plain.Length)

$out = "// Encrypted by tools/lock.ps1 - product data (opens only for approved, logged-in partners)`n" +
  "window.LOCKED_DATA = {`"v`":2,`"iv`":`"$([Convert]::ToBase64String($iv))`",`"ct`":`"$([Convert]::ToBase64String($ct))`"};`n"
[IO.File]::WriteAllText((Join-Path $root 'data\locked.js'), $out, $utf8)
"Locked: $((ConvertFrom-Json $m.Groups[1].Value).Count) products."
if ($created) { 'A NEW data key was made. Put it in Apps Script > Project settings > Script properties as DATA_KEY.' }
if ($CopyKey -or $created) { Set-Clipboard -Value $keyB64; 'DATA_KEY copied to the clipboard - paste it as the value of DATA_KEY.' }
