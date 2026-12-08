#Requires -RunAsAdministrator
param(
    [string]$BindAddress = '127.0.0.1',
    [int]$WebPort = 8787,
    [switch]$SkipModelDownload
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$runtime = Join-Path $root 'runtime'
$data = Join-Path $root 'data'
$python = Join-Path $runtime 'python\python.exe'
$postgres = Join-Path $runtime 'pg-package\pgsql\bin'
$env:Path = "$postgres;$env:Path"
$qdrant = Join-Path $runtime 'qdrant\qdrant.exe'
$winsw = Join-Path $runtime 'downloads\winsw.exe'
$tesseract = 'C:\Program Files\Tesseract-OCR\tesseract.exe'
$serviceDir = Join-Path $runtime 'services'
$encoding = [Text.UTF8Encoding]::new($false)
$serviceNames = 'KnowledgeHubPostgres', 'KnowledgeHubQdrant', 'KnowledgeHubWorker', 'KnowledgeHubWeb'
$ports = @{ $WebPort = 'KnowledgeHubWeb'; 5432 = 'KnowledgeHubPostgres'; 6333 = 'KnowledgeHubQdrant' }

if ($WebPort -lt 1024 -or $WebPort -gt 65535 -or $WebPort -in 5432,6333) { throw 'Invalid web port.' }
if ($BindAddress -ne '127.0.0.1' -and -not (Get-NetIPAddress -AddressFamily IPv4 -IPAddress $BindAddress -ErrorAction SilentlyContinue)) {
    throw 'BindAddress must be a local IPv4 address.'
}
foreach ($component in @($python, "$postgres\postgres.exe", "$postgres\initdb.exe", $qdrant, $winsw,
                        $tesseract, "$data\ocr\deu.traineddata", "$data\ocr\eng.traineddata", "$root\frontend\dist\index.html")) {
    if (-not (Test-Path -LiteralPath $component -PathType Leaf)) { throw "Missing installation artifact: $component" }
}
foreach ($port in $ports.Keys) {
    $listener = Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue
    if ($listener -and -not (Test-Path "$serviceDir\$($ports[$port]).xml")) { throw "TCP port already occupied: $port" }
}
New-Item -ItemType Directory -Force $data, "$data\files", "$data\models", "$data\qdrant", "$data\logs", $serviceDir | Out-Null
$installerAcl = ('*{0}:(OI)(CI)(F)' -f [Security.Principal.WindowsIdentity]::GetCurrent().User.Value)
& icacls.exe $root /inheritance:r /grant:r $installerAcl '*S-1-5-32-544:(OI)(CI)(F)' '*S-1-5-18:(OI)(CI)(F)' '*S-1-5-19:(OI)(CI)(RX)' | Out-Null
if ($LASTEXITCODE) { throw 'Could not restrict project ACL.' }
& icacls.exe $data /grant:r '*S-1-5-19:(OI)(CI)(M)' | Out-Null
if ($LASTEXITCODE) { throw 'Could not grant service access to the data directory.' }

function New-Secret {
    $buffer = New-Object byte[] 32
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($buffer) } finally { $rng.Dispose() }
    return -join ($buffer | ForEach-Object { $_.ToString('x2') })
}

$secrets = Join-Path $root '.env'
if (-not (Test-Path $secrets)) {
    [IO.File]::WriteAllLines($secrets, @("DB_PASSWORD=$(New-Secret)", "ADMIN_PASSWORD=$(New-Secret)",
        "SESSION_SECRET=$(New-Secret)", "BIND_ADDRESS=$BindAddress", "WEB_PORT=$WebPort"), $encoding)
}
$config = @{}
Get-Content -LiteralPath $secrets | ForEach-Object {
    $name, $value = $_ -split '=', 2
    if ($name) { $config[$name] = $value }
}
if ($config.BIND_ADDRESS -ne $BindAddress -or [int]$config.WEB_PORT -ne $WebPort) {
    throw 'The bind address and port in .env must match the installation arguments.'
}
if (-not (Test-Path "$data\postgres\PG_VERSION")) {
    $passwordFile = Join-Path $root '.postgres-init-password'
    [IO.File]::WriteAllText($passwordFile, $config.DB_PASSWORD, $encoding)
    try {
        Push-Location $postgres
        & "$postgres\initdb.exe" -D "$data\postgres" -U knowledge --auth=scram-sha-256 "--pwfile=$passwordFile" --encoding=UTF8 --locale=C
        if ($LASTEXITCODE) { throw ("PostgreSQL initialization failed (exit code {0})." -f $LASTEXITCODE) }
    } finally { Pop-Location; Remove-Item -LiteralPath $passwordFile -Force }
}

$env:KH_DATA_ROOT = $data
$env:HF_HOME = "$data\models"
$env:HF_HUB_DISABLE_TELEMETRY = '1'
$env:HF_HUB_DISABLE_XET = '1'
if (-not $SkipModelDownload) {
    & $python "$root\backend\download_model.py"
    if ($LASTEXITCODE) { throw 'Embedding model installation failed.' }
}
foreach ($part in 'config.json','model.safetensors','tokenizer.json') {
    if (-not (Test-Path "$data\models\e5-small\$part" -PathType Leaf)) { throw "Model artifact missing: $part" }
}

$qdrantConfig = Join-Path $serviceDir 'qdrant.yaml'
[IO.File]::WriteAllText($qdrantConfig, @"
telemetry_disabled: true
service:
  host: "127.0.0.1"
  http_port: 6333
  grpc_port: null
storage:
  storage_path: '$($data.Replace('\', '/'))/qdrant'
  snapshots_path: '$($data.Replace('\', '/'))/qdrant/snapshots'
"@, $encoding)

function Install-KnowledgeService([string]$Name, [string]$Executable, [string]$Arguments,
                                 [hashtable]$Environment, [string[]]$Dependencies = @()) {
    $binary = Join-Path $serviceDir "$Name.exe"
    if (-not (Test-Path $binary)) { Copy-Item $winsw $binary }
    if (Get-Service -Name $Name -ErrorAction SilentlyContinue) { Stop-Service -Name $Name -ErrorAction Stop }
    $xml = New-Object System.Xml.XmlDocument
    $workingDirectory = if ($Name -eq 'KnowledgeHubQdrant') { "$data\qdrant" } else { "$root\backend" }
    $service = $xml.AppendChild($xml.CreateElement('service'))
    foreach ($item in @{
        id=$Name; name=$Name; description='Knowledge Hub - local knowledge base'
        executable=$Executable; arguments=$Arguments; workingdirectory=$workingDirectory
        startmode='Automatic'; logpath="$data\logs"; stoptimeout='20 sec'
    }.GetEnumerator()) {
        $element = $service.AppendChild($xml.CreateElement($item.Key))
        $element.InnerText = $item.Value
    }
    foreach ($dep in $Dependencies) { $service.AppendChild($xml.CreateElement('depend')).InnerText = $dep }
    $account = $service.AppendChild($xml.CreateElement('serviceaccount'))
    $account.AppendChild($xml.CreateElement('domain')).InnerText = 'NT AUTHORITY'
    $account.AppendChild($xml.CreateElement('user')).InnerText = 'LocalService'
    $log = $service.AppendChild($xml.CreateElement('log'))
    $log.SetAttribute('mode', 'roll-by-size')
    $log.AppendChild($xml.CreateElement('sizeThreshold')).InnerText = '10240'
    $log.AppendChild($xml.CreateElement('keepFiles')).InnerText = '3'
    $failure = $service.AppendChild($xml.CreateElement('onfailure'))
    $failure.SetAttribute('action', 'restart')
    $failure.SetAttribute('delay', '10 sec')
    foreach ($item in $Environment.GetEnumerator()) {
        $element = $service.AppendChild($xml.CreateElement('env'))
        $element.SetAttribute('name', $item.Key)
        $element.SetAttribute('value', $item.Value)
    }
    $xml.Save((Join-Path $serviceDir "$Name.xml"))
    if (-not (Get-Service -Name $Name -ErrorAction SilentlyContinue)) {
        & $binary install
        if ($LASTEXITCODE) { throw "Service installation failed: $Name" }
    } else {
        $serviceAccount = (Get-CimInstance Win32_Service -Filter "Name='$Name'").StartName
        if ($serviceAccount -ne 'NT AUTHORITY\LocalService') {
            & sc.exe config $Name 'obj=' 'NT AUTHORITY\LocalService'
            if ($LASTEXITCODE) { throw "Service account configuration failed: $Name" }
        }
    }
}

# Stop only this project's services before updating their configuration.
foreach ($name in @('KnowledgeHubWeb','KnowledgeHubWorker','KnowledgeHubQdrant','KnowledgeHubPostgres')) {
    if (Get-Service -Name $name -ErrorAction SilentlyContinue) { Stop-Service -Name $name }
}
Install-KnowledgeService 'KnowledgeHubPostgres' "$postgres\postgres.exe" `
    ('-D "{0}\postgres" -h 127.0.0.1 -p 5432 -c shared_buffers=128MB -c max_connections=30' -f $data) @{}
Install-KnowledgeService 'KnowledgeHubQdrant' $qdrant ('--config-path "{0}"' -f $qdrantConfig) @{}
Start-Service 'KnowledgeHubPostgres', 'KnowledgeHubQdrant'

$common = @{
    KH_DATA_ROOT=$data; KH_STATIC_ROOT="$root\frontend\dist"; PGPASSWORD=$config.DB_PASSWORD
    PGHOST='127.0.0.1'; PGUSER='knowledge'; PGDATABASE='knowledge'
    QDRANT_URL='http://127.0.0.1:6333'; TESSERACT_EXECUTABLE=$tesseract; TESSDATA_PREFIX="$data\ocr"
    HF_HOME="$data\models"; HF_HUB_OFFLINE='1'; HF_HUB_DISABLE_TELEMETRY='1'
    TOKENIZERS_PARALLELISM='false'; OMP_NUM_THREADS='2'; MKL_NUM_THREADS='2'
    PYTHONDONTWRITEBYTECODE='1'; PYTHONUNBUFFERED='1'; PYTHONUTF8='1'
}
$env:PGPASSWORD = $config.DB_PASSWORD
try {
    for ($i=0; $i -lt 15; $i++) {
        $database = & "$postgres\psql.exe" -h 127.0.0.1 -U knowledge -d postgres -XAt -c "SELECT 1 FROM pg_database WHERE datname='knowledge'"
        if ($LASTEXITCODE -eq 0) { break }
        Start-Sleep -Seconds 2
    }
    if ($LASTEXITCODE) { throw ("PostgreSQL initialization failed (exit code {0})." -f $LASTEXITCODE) }
    if ($database -ne '1') {
        & "$postgres\createdb.exe" -h 127.0.0.1 -U knowledge knowledge
        if ($LASTEXITCODE) { throw 'Could not create the Knowledge Hub database.' }
    }
} finally { Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue }

$web = $common.Clone()
$web.ADMIN_PASSWORD = $config.ADMIN_PASSWORD
$web.SESSION_SECRET = $config.SESSION_SECRET
$web.COOKIE_SECURE = '0'
Install-KnowledgeService 'KnowledgeHubWorker' $python 'worker.py' $common @('KnowledgeHubPostgres','KnowledgeHubQdrant')
Install-KnowledgeService 'KnowledgeHubWeb' $python "-m uvicorn main:app --host $BindAddress --port $WebPort --no-access-log" $web @('KnowledgeHubPostgres','KnowledgeHubQdrant')
if ($BindAddress -ne '127.0.0.1' -and -not (Get-NetFirewallRule -Name 'KnowledgeHubWeb' -ErrorAction SilentlyContinue)) {
    New-NetFirewallRule -Name 'KnowledgeHubWeb' -DisplayName 'Knowledge Hub (lokales Subnetz)' -Direction Inbound `
        -Action Allow -Protocol TCP -LocalPort $WebPort -LocalAddress $BindAddress -RemoteAddress LocalSubnet -Program $python | Out-Null
}
Start-Service 'KnowledgeHubWorker', 'KnowledgeHubWeb'
Get-Service $serviceNames | Select-Object Name, Status
Write-Output ("http://{0}:{1}  |  admin  |  Kennwort in {2}" -f $BindAddress,$WebPort,$secrets)
