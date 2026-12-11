param(
 [Parameter(Mandatory=$true)][string]$VaultPath,
 [Parameter(Mandatory=$true)][ValidateSet('codex','workbuddy','agy')][string]$Agent,
 [string]$InstallDirectory=(Join-Path $env:LOCALAPPDATA 'Programs/ayou-workbench'),
 [string]$InstallerPath
)
$ErrorActionPreference='Stop'
if([Environment]::OSVersion.Platform -ne 'Win32NT' -or ![Environment]::Is64BitOperatingSystem){throw '需要 Windows x64 环境'}
if(![IO.Path]::IsPathRooted($VaultPath) -or ![IO.Path]::IsPathRooted($InstallDirectory)){throw '请使用绝对路径'}
$client=switch($Agent){
 'codex' { Join-Path $env:USERPROFILE '.codex' }
 'workbuddy' { Join-Path $env:USERPROFILE '.workbuddy' }
 'agy' { Join-Path $env:USERPROFILE '.gemini' }
}
if(!(Test-Path -LiteralPath $client)){
 $hint=if($Agent -eq 'workbuddy'){'；WorkBuddy 官方入口 https://www.codebuddy.cn/workbuddy'}else{''}
 throw "请先安装并登录所选 Agent（未找到目录 $client）$hint"
}
$manifest=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'windows-release.json') -Raw -Encoding UTF8|ConvertFrom-Json
if(!$InstallerPath){
 $InstallerPath=Join-Path $PSScriptRoot $manifest.file
 Invoke-WebRequest -Uri $manifest.url -OutFile $InstallerPath -UseBasicParsing
}
if((Get-FileHash -LiteralPath $InstallerPath -Algorithm SHA256).Hash.ToLowerInvariant() -ne $manifest.sha256.ToLowerInvariant()){throw '安装包校验失败，请重新从官方发行页或指定网盘获取对应版本安装包'}
Write-Host '安装包校验通过。当前安装包未签名；遇系统拦截时请查看原始提示并由本人决定。'
$process=Start-Process -FilePath $InstallerPath -ArgumentList @('/S',"/D=$InstallDirectory") -Wait -PassThru -WindowStyle Hidden
if($process.ExitCode -ne 0){throw "安装未完成：$($process.ExitCode)"}
$exe=Join-Path $InstallDirectory 'ayou-workbench.exe'
if(!(Test-Path -LiteralPath $exe)){throw '安装路径未找到工作台；请核对已安装版本的路径'}
$previous=$env:ELECTRON_RUN_AS_NODE
try {
 $env:ELECTRON_RUN_AS_NODE='1'
 & $exe (Join-Path $PSScriptRoot 'setup-agent.cjs') $InstallDirectory $VaultPath $Agent
 if($LASTEXITCODE -ne 0){throw '接入或回读验收失败，请保留原始错误'}
} finally {$env:ELECTRON_RUN_AS_NODE=$previous}
Start-Process -FilePath $exe -WindowStyle Hidden
Write-Host '请按 Agent 提示重载或新开对话，调用 get_core_rules、ayou_search(query="ayou-public-setup-check") 并用返回 ID 调用 ayou_read。实际回读成功后才算当前聊天接通。'
