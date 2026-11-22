[CmdletBinding()]
param(
    [string]$Repositorio = (Join-Path $env:USERPROFILE 'app-financeiro-dev-pf-v9'),
    [string]$Pacote = $PSScriptRoot,
    [switch]$SomenteVerificar,
    [switch]$Iniciar
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
function HashTexto([string]$Caminho) {
    $texto = [IO.File]::ReadAllText($Caminho, [Text.Encoding]::UTF8).TrimStart([char]0xFEFF).Replace("`r`n", "`n")
    $sha = [Security.Cryptography.SHA256]::Create()
    try { return ([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($texto)))).Replace('-', '').ToLowerInvariant() }
    finally { $sha.Dispose() }
}
function Caminho([string]$Raiz, [string]$Relativo) {
    if (!$Relativo -or $Relativo -match '\.\.|^[\\/]|:|\\|(^|/)(\.env[^/]*|\.git|node_modules|\.next)(/|$)') { throw "Caminho invalido: $Relativo" }
    return Join-Path $Raiz $Relativo
}
if (!(Test-Path -LiteralPath (Join-Path $Repositorio 'package.json') -PathType Leaf) -or !(Test-Path -LiteralPath (Join-Path $Repositorio 'src/lib/dashboard/modern-model.ts') -PathType Leaf)) {
    throw "Projeto incompleto ou pasta incorreta: $Repositorio. Informe a pasta app-financeiro-dev-pf-v9 que voce usa para executar o app."
}
$repo = (Resolve-Path -LiteralPath $Repositorio).Path
$pacoteAtual = (Resolve-Path -LiteralPath $Pacote).Path
$manifesto = Get-Content -LiteralPath (Join-Path $pacoteAtual 'patch.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$fonte = Join-Path $pacoteAtual 'codigo'
$entradas = @($manifesto.files)
if ($manifesto.version -ne '5.0' -or !$entradas.Count -or $entradas.Count -gt 100) { throw 'Manifesto de instalacao invalido.' }
$vistos = @{}
$aplicar = @()
$conflitos = @()
foreach ($e in $entradas) {
    $rel = [string]$e.path
    if ($vistos.ContainsKey($rel)) { throw "Arquivo repetido no pacote: $rel" }
    $vistos[$rel] = $true
    $origem = Caminho $fonte $rel
    $destino = Caminho $repo $rel
    if (!(Test-Path -LiteralPath $origem -PathType Leaf) -or (HashTexto $origem) -ne $e.newHash) { throw "Pacote alterado ou incompleto: $rel. Extraia novamente o ZIP inteiro." }
    if (Test-Path -LiteralPath $destino -PathType Container) { $conflitos += $rel; continue }
    if (Test-Path -LiteralPath $destino -PathType Leaf) {
        $atual = HashTexto $destino
        if ($atual -eq $e.newHash) { continue }
        if ($atual -notin @($e.acceptedHashes)) { $conflitos += $rel; continue }
    } elseif ($e.requiredBefore) { $conflitos += "$rel (ausente)"; continue }
    $aplicar += $e
}
if ($conflitos.Count) { throw ("Estes arquivos diferem das versoes conhecidas. Nenhum arquivo foi substituido:`n" + ($conflitos -join "`n")) }
Write-Host "PROJETO: $repo"
Write-Host "PACOTE CONFERIDO: $($entradas.Count) arquivos. Atualizacoes necessarias: $($aplicar.Count)."
if ($SomenteVerificar) { Write-Host 'VERIFICACAO CONCLUIDA. Nenhum arquivo foi alterado.' -ForegroundColor Green; return }
$node = if ($env:OS -eq 'Windows_NT') { 'node.exe' } else { 'node' }
$npm = if ($env:OS -eq 'Windows_NT') { 'npm.cmd' } else { 'npm' }
Get-Command $node -ErrorAction Stop | Out-Null
Get-Command $npm -ErrorAction Stop | Out-Null
$versao = & $node -p 'process.versions.node'
if ($LASTEXITCODE -ne 0 -or [version]$versao -lt [version]'20.9.0') { throw 'Use Node.js 20.9 ou superior para este projeto.' }
$backup = $null
$reversao = @()
if ($aplicar.Count) {
    $backup = Join-Path (Split-Path $repo -Parent) ((Split-Path $repo -Leaf) + '-backup-saude-' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff') + '-' + [guid]::NewGuid().ToString('N').Substring(0, 6))
    New-Item -ItemType Directory -Path $backup | Out-Null
    foreach ($e in $aplicar) {
        $rel = [string]$e.path; $destino = Caminho $repo $rel
        $existia = Test-Path -LiteralPath $destino -PathType Leaf
        $hash = $null
        if ($existia) {
            $hash = HashTexto $destino; $salvo = Caminho $backup $rel
            New-Item -ItemType Directory -Path (Split-Path $salvo -Parent) -Force | Out-Null
            Copy-Item -LiteralPath $destino -Destination $salvo
            if ((HashTexto $salvo) -ne $hash) { throw "Falha no backup de $rel. Nenhum arquivo foi substituido." }
        }
        $reversao += [pscustomobject]@{path=$rel;existed=$existia;beforeHash=$hash;afterHash=[string]$e.newHash}
    }
    [pscustomobject]@{repository=$repo;files=$reversao} | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $backup 'rollback.json') -Encoding UTF8
    Copy-Item -LiteralPath (Join-Path $pacoteAtual 'Restaurar.ps1') -Destination (Join-Path $backup 'Restaurar.ps1')
}
try {
    foreach ($e in $aplicar) {
        $destino = Caminho $repo ([string]$e.path)
        New-Item -ItemType Directory -Path (Split-Path $destino -Parent) -Force | Out-Null
        Copy-Item -LiteralPath (Caminho $fonte ([string]$e.path)) -Destination $destino -Force
    }
    foreach ($e in $entradas) { if ((HashTexto (Caminho $repo ([string]$e.path))) -ne $e.newHash) { throw "Falha de integridade: $($e.path)" } }
    Push-Location -LiteralPath $repo
    try {
        $dependenciasMudaram = @($aplicar | Where-Object { $_.path -in @('package.json', 'package-lock.json') }).Count -gt 0
        if ($dependenciasMudaram -or !(Test-Path -LiteralPath 'node_modules/typescript' -PathType Container)) {
            & $npm ci --no-audit --no-fund
            if ($LASTEXITCODE -ne 0) { throw 'Falha ao instalar as dependencias existentes do projeto.' }
        }
        & $npm run typecheck
        if ($LASTEXITCODE -ne 0) { throw 'A verificacao TypeScript falhou.' }
        & $node 'tests/run-financial-awareness-tests.mjs'
        if ($LASTEXITCODE -ne 0) { throw 'A verificacao dos indicadores falhou.' }
        & $node 'tests/run-financial-awareness-ui-tests.mjs'
        if ($LASTEXITCODE -ne 0) { throw 'A verificacao de renderizacao falhou.' }
        & $npm run build
        if ($LASTEXITCODE -ne 0) { throw 'A compilacao falhou. Confira a mensagem acima e a configuracao existente do projeto.' }
    } finally { Pop-Location }
} catch {
    $falha = $_
    if ($backup) {
        try { & (Join-Path $backup 'Restaurar.ps1') -Backup $backup }
        catch { Write-Warning "A restauracao automatica nao terminou. Backup disponivel em: $backup. $($_.Exception.Message)" }
    }
    throw $falha
}
Write-Host 'SAUDE FINANCEIRA v5.0 INSTALADA E VALIDADA.' -ForegroundColor Green
if ($backup) { Write-Host "BACKUP: $backup" }
Write-Host 'Dashboard atualizado. Esta instalacao nao executa SQL, nao publica e nao faz commit ou push.'
if ($Iniciar) { Push-Location -LiteralPath $repo; try { & $npm run dev } finally { Pop-Location } }
