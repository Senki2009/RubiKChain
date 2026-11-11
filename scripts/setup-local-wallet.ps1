# Windows-only local test wallet provisioning. No password is written to logs or argv.
$ErrorActionPreference = 'Stop'
$workspace = Split-Path $PSScriptRoot -Parent
$walletBin = Join-Path $workspace 'target/debug/rubik-wallet.exe'
$nodeBin = Join-Path $workspace 'target/debug/rubik-node.exe'
if (!(Test-Path $walletBin) -or !(Test-Path $nodeBin)) { throw 'Build rubik-wallet and rubik-node first.' }
if (Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -in 3000,41021,42021 }) {
    throw 'Stop the local stack before changing its reward address.'
}
$vault = Join-Path $env:LOCALAPPDATA 'RubiKChain/testnet-wallet'
[void][IO.Directory]::CreateDirectory($vault)
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
$acl = [Security.AccessControl.DirectorySecurity]::new()
$acl.SetOwner($sid)
$acl.SetAccessRuleProtection($true, $false)
$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'))
Set-Acl -LiteralPath $vault -AclObject $acl
$walletFile = Join-Path $vault 'miner.rubik-wallet'
$passwordFile = Join-Path $vault 'password.dpapi.xml'
if (!(Test-Path $walletFile)) {
    if (Test-Path $passwordFile) { throw 'Incomplete provisioning: password exists without wallet. Preserve it and inspect before retrying.' }
    $random = [byte[]]::new(32)
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    $rng.GetBytes($random)
    $rng.Dispose()
    $password = [Convert]::ToBase64String($random)
    [Array]::Clear($random, 0, $random.Length)
    $secure = ConvertTo-SecureString $password -AsPlainText -Force
    # Export-Clixml encrypts SecureString through Windows DPAPI for this user.
    $secure | Export-Clixml -LiteralPath $passwordFile
    $start = [Diagnostics.ProcessStartInfo]::new($walletBin)
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.RedirectStandardInput = $true
    $start.RedirectStandardOutput = $true
    $start.RedirectStandardError = $true
    $start.Arguments = 'create "' + $walletFile + '" --password-stdin'
    $process = [Diagnostics.Process]::Start($start)
    try {
        $process.StandardInput.Write($password)
        $process.StandardInput.Close()
        $address = $process.StandardOutput.ReadToEnd().Trim()
        $failure = $process.StandardError.ReadToEnd()
        $process.WaitForExit()
        if ($process.ExitCode -ne 0) { throw "Wallet creation failed: $failure" }
    } finally {
        $password = $null
        $secure.Dispose()
        $process.Dispose()
    }
} else {
    if (!(Test-Path $passwordFile)) { throw 'Wallet exists without its DPAPI password backup. Refusing replacement.' }
    $secure = Import-Clixml -LiteralPath $passwordFile
    if ($secure -isnot [Security.SecureString]) { throw 'Invalid password backup.' }
    $secure.Dispose()
    $address = (& $walletBin address $walletFile).Trim()
    if ($LASTEXITCODE -ne 0) { throw 'Cannot read wallet address.' }
}
if ($address -cnotmatch '^[0-9a-f]{64}$') { throw 'Invalid wallet address.' }
$data = Join-Path $workspace 'target/rubikcoin-local'
[void][IO.Directory]::CreateDirectory($data)
$nodeDir = Join-Path $data 'node'
if (!(Test-Path $nodeDir)) {
    $spec = Get-Content -Raw (Join-Path $workspace 'examples/rubikcoin-testnet.json') | ConvertFrom-Json
    $spec.miner = $address
    $spec.mining = $false
    $specFile = Join-Path $data 'wallet-spec.json'
    if (Test-Path $specFile) { throw 'Initialization already attempted. Inspect wallet-spec.json before retrying.' }
    [IO.File]::WriteAllText($specFile, ($spec | ConvertTo-Json -Depth 20))
    & $nodeBin init-node $specFile $nodeDir
    if ($LASTEXITCODE -ne 0) { throw 'Node initialization failed.' }
} else {
    $configFile = Join-Path $nodeDir 'node.json'
    $config = Get-Content -Raw $configFile | ConvertFrom-Json
    if ($config.genesis.monetary_policy -ne 'rubik_coin_v1') { throw 'Expected RubikCoin local node.' }
    $backup = "$configFile.before-wallet"
    if (!(Test-Path $backup)) { Copy-Item -LiteralPath $configFile -Destination $backup }
    $config.miner = @(for ($i = 0; $i -lt 64; $i += 2) { [Convert]::ToInt32($address.Substring($i, 2), 16) })
    $config.mining = $false
    [IO.File]::WriteAllText($configFile, ($config | ConvertTo-Json -Depth 30))
    # The original manifest is an initialization receipt. Genesis/database stay unchanged.
}
& $nodeBin check-config (Join-Path $nodeDir 'node.json')
if ($LASTEXITCODE -ne 0) { throw 'Updated node configuration failed validation.' }
Write-Output "Reward address: $address"
Write-Output "Encrypted wallet: $walletFile"
Write-Output "Password protected for this Windows account: $passwordFile"
Write-Output 'Run npm run local:coin from explorer/. Existing rewards are not transferred.'
