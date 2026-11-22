[CmdletBinding()]
param([string]$Backup = $PSScriptRoot)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
function HashTexto([string]$Caminho) {
    $texto = [IO.File]::ReadAllText($Caminho, [Text.Encoding]::UTF8).TrimStart([char]0xFEFF).Replace("`r`n", "`n")
    $sha = [Security.Cryptography.SHA256]::Create()
    try { return ([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($texto)))).Replace('-', '').ToLowerInvariant() }
    finally { $sha.Dispose() }
}
$base = (Resolve-Path -LiteralPath $Backup).Path
$manifesto = Get-Content -LiteralPath (Join-Path $base 'rollback.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$repo = [string]$manifesto.repository
if (!(Test-Path -LiteralPath (Join-Path $repo 'package.json') -PathType Leaf)) { throw 'Pasta original do projeto nao encontrada.' }
$entradas = @($manifesto.files)
foreach ($e in $entradas) {
    $rel = [string]$e.path
    if (!$rel -or $rel -match '\.\.|^[\\/]|:|\\|(^|/)(\.env[^/]*|\.git|node_modules|\.next)(/|$)') { throw 'Caminho de restauracao invalido.' }
    $destino = Join-Path $repo $rel
    if (Test-Path -LiteralPath $destino -PathType Leaf) {
        $atual = HashTexto $destino
        if ($atual -ne $e.afterHash -and (!$e.existed -or $atual -ne $e.beforeHash)) { throw "O arquivo $rel foi editado depois da instalacao. Restauracao interrompida para preservar essa edicao." }
    }
    if ($e.existed -and (!(Test-Path -LiteralPath (Join-Path $base $rel) -PathType Leaf) -or (HashTexto (Join-Path $base $rel)) -ne $e.beforeHash)) { throw "Backup incompleto ou alterado: $rel" }
}
foreach ($e in $entradas) {
    $destino = Join-Path $repo ([string]$e.path)
    if ($e.existed) { New-Item -ItemType Directory -Path (Split-Path $destino -Parent) -Force | Out-Null; Copy-Item -LiteralPath (Join-Path $base ([string]$e.path)) -Destination $destino -Force }
    elseif (Test-Path -LiteralPath $destino -PathType Leaf) { Remove-Item -LiteralPath $destino }
}
Write-Host "ARQUIVOS ANTERIORES RESTAURADOS: $repo" -ForegroundColor Green
