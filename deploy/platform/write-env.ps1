# Copies the platform stack's outputs into the repo's .env (TF_VAR_* lines for the app's Terraform,
# plus WEB_REPO_URL/API_REPO_URL for scripts/push-images.sh), and saves the ALB
# certificate so the loop's health check trusts it. Run after `terraform apply` in this folder.
# Only non-secret values are written or printed.
param(
  [string]$EnvFile = (Join-Path $PSScriptRoot "..\..\.env")
)
$ErrorActionPreference = "Stop"

$raw = (terraform "-chdir=$PSScriptRoot" output -json) -join "`n"
if ($LASTEXITCODE -ne 0) { throw "terraform output failed; run terraform apply in $PSScriptRoot first." }
$out = $raw | ConvertFrom-Json

$noBom = New-Object System.Text.UTF8Encoding $false

# Certificate for NODE_EXTRA_CA_CERTS (public; no private key)
$pemPath = Join-Path $PSScriptRoot "alb-ca.pem"
[System.IO.File]::WriteAllText($pemPath, $out.alb_certificate_pem.value, $noBom)

$values = [ordered]@{}
foreach ($p in $out.env.value.PSObject.Properties) { $values[$p.Name] = [string]$p.Value }
$values["NODE_EXTRA_CA_CERTS"] = (Resolve-Path $pemPath).Path -replace "\\", "/"

# Replace an existing (or commented-out) KEY= line, otherwise append.
$EnvFile = (Resolve-Path $EnvFile).Path
$text    = [System.IO.File]::ReadAllText($EnvFile)
$nl      = if ($text -match "`r`n") { "`r`n" } else { "`n" }
$lines   = [System.Collections.Generic.List[string]]($text -split "\r?\n")

foreach ($key in $values.Keys) {
  $line = "$key=$($values[$key])"
  $idx  = -1
  for ($i = 0; $i -lt $lines.Count; $i++) {
    if ($lines[$i] -match "^\s*#?\s*$([regex]::Escape($key))\s*=") { $idx = $i; break }
  }
  if ($idx -ge 0) { $lines[$idx] = $line } else { $lines.Insert($lines.Count, $line) }
  Write-Host "set $key"
}

[System.IO.File]::WriteAllText($EnvFile, (($lines -join $nl).TrimEnd() + $nl), $noBom)
Write-Host "Updated $EnvFile"
if (-not $values["TF_VAR_execute_api_vpce_id"]) {
  Write-Warning "enable_endpoints is false: TF_VAR_execute_api_vpce_id is empty, so the app cannot deploy."
}
