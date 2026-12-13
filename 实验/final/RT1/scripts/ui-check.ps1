# RT1 界面规范检查（构建前必跑）
# 用法：powershell -ExecutionPolicy Bypass -File scripts/ui-check.ps1
# 规则来源：ui-system/design.md 第 12 节「去 AI 味规范」+ check.ps1 的 pattern 集。
# RT1 不在 ui-system/scripts/check.ps1 的扫描范围（它只覆盖 实验/<1|2|3>），
# 所以 RT1 必须有自己这份闸门：发现即失败，命中项需人工确认后修复。

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

$targets = Get-ChildItem -Path $root -Recurse -File -Include *.css, *.js, *.html, *.ts |
  Where-Object {
    $_.FullName -notmatch '\\node_modules\\' -and
    $_.FullName -notmatch '\\dist\\' -and
    $_.FullName -notmatch '\\public\\' -and
    $_.FullName -notmatch '\\docs\\' -and
    $_.FullName -notmatch '\\server\.js$'
  }

$errors = [System.Collections.Generic.List[string]]::new()

$patterns = @(
  # —— 字体禁令（design.md 12.3）——
  @{ Pattern = 'system-ui'; Message = '禁止系统字体栈 system-ui，用 --ui-font-* token' },
  @{ Pattern = 'PingFang'; Message = '禁止 PingFang，用 --ui-font-* token' },
  @{ Pattern = 'Segoe UI'; Message = '禁止 Segoe UI，用 --ui-font-* token' },
  @{ Pattern = '\bInter\b'; Message = '禁止通用字体 Inter' },
  @{ Pattern = '\bRoboto\b'; Message = '禁止通用字体 Roboto' },
  @{ Pattern = 'font-family\s*:\s*(?!var\s*\()\S'; Message = '手写 font-family：只能消费 --ui-font-* token' },
  # —— 视觉禁令（design.md 12.1）——
  @{ Pattern = 'linear-gradient|radial-gradient|conic-gradient'; Message = '禁止渐变' },
  @{ Pattern = 'backdrop-filter'; Message = '禁止毛玻璃 backdrop-filter' },
  @{ Pattern = 'box-shadow:\s*(?!\s*(none|inset)\b)'; Message = '禁止外阴影：只允许 inset 强调线' },
  @{ Pattern = 'border-radius:\s*999'; Message = '禁止胶囊圆角 999px' },
  @{ Pattern = 'border-radius:\s*(?!0\b)\S'; Message = '禁止圆角：规范为直角（radius 0）' },
  # —— 原生控件禁令（design.md 12.6 + README 约定）——
  @{ Pattern = 'type\s*=\s*["'']range["'']'; Message = '禁止原生 input[type=range]：滑杆一律用 ui-system 的 .ui-gauge（UI.bindGauge）' },
  @{ Pattern = 'accent-color'; Message = '禁止 accent-color（原生控件染色），用 ui-system 组件' },
  # —— 代码规范（design.md 14）——
  @{ Pattern = '\binnerHTML\b'; Message = '禁止 innerHTML，用 createElement/textContent' },
  @{ Pattern = '\beval\s*\('; Message = '禁止 eval' },
  @{ Pattern = 'new\s+Function\s*\('; Message = '禁止 new Function' },
  @{ Pattern = '\bsetInterval\s*\('; Message = '禁止 setInterval 做动画' },
  @{ Pattern = 'console\.log\s*\('; Message = '交付前移除 console.log' },
  @{ Pattern = '\bdebugger\b'; Message = '交付前移除 debugger' },
  @{ Pattern = 'outline:\s*none'; Message = '禁止 outline:none 且无替代焦点样式' },
  @{ Pattern = 'setTimeout\s*\([^,]+,\s*\d{3,4}\s*\)'; Message = '计时时长必须来自 CSS token / 常量，禁止硬编码 3-4 位毫秒' },
  @{ Pattern = 'duration:\s*\d{3,4}\b'; Message = '动画时长必须来自 CSS token，禁止硬编码' }
)

foreach ($file in $targets) {
  $lines = Get-Content -LiteralPath $file.FullName -Encoding UTF8
  for ($i = 0; $i -lt $lines.Count; $i++) {
    $line = $lines[$i]
    # 跳过整行注释（样式表的说明文字不误伤）
    $trimmed = $line.TrimStart()
    if ($trimmed.StartsWith('//') -or $trimmed.StartsWith('*') -or $trimmed.StartsWith('/*')) { continue }
    foreach ($item in $patterns) {
      if ($line -imatch $item.Pattern) {
        $relative = $file.FullName.Substring($root.Length + 1)
        $errors.Add(('{0}:{1}  {2}  ->  {3}' -f $relative, ($i + 1), $item.Message, $line.Trim()))
      }
    }
  }
}

if ($errors.Count) {
  Write-Output ('FAIL  {0} hits' -f $errors.Count)
  $errors | ForEach-Object { Write-Output ('  ' + $_) }
  exit 1
}

Write-Output ('PASS  {0} files checked' -f $targets.Count)
