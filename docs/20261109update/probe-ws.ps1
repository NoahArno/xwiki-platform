# 裸 socket 版 WebSocket 握手探测（Windows PowerShell）
# 用法：
#   powershell -ExecutionPolicy Bypass -File probe-ws.ps1
#   powershell -ExecutionPolicy Bypass -File probe-ws.ps1 -Count 500
#   powershell -ExecutionPolicy Bypass -File probe-ws.ps1 -Count 200 -Cookie "JSESSIONID=xxxx; LtpaToken=yyyy"
# 判定：正常输出 ok；出现 FAIL 时会把前 12 字节按 hex 打出来（0xc1 开头 = 又出现了帧先到、101 没到）

param(
  [string]$HostName = "wiki-xc.mis.bcs",
  [int]$Port        = 8080,
  [string]$Path     = "/xwiki/websocket/xwiki/netflux",
  [int]$Count       = 300,
  [string]$Cookie   = ""
)

$fail = 0
$sw   = [Diagnostics.Stopwatch]::StartNew()

for ($i = 1; $i -le $Count; $i++) {
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $client.Connect($HostName, $Port)
    $client.ReceiveTimeout = 2000
    $stream = $client.GetStream()

    $keyBytes = New-Object byte[] 16
    (New-Object System.Random).NextBytes($keyBytes)
    $key = [Convert]::ToBase64String($keyBytes)

    $lines = @(
      "GET $Path HTTP/1.1",
      "Host: ${HostName}:${Port}",
      "Connection: Upgrade",
      "Pragma: no-cache",
      "Cache-Control: no-cache",
      "User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36",
      "Upgrade: websocket",
      "Origin: http://${HostName}:${Port}",
      "Sec-WebSocket-Version: 13",
      "Accept-Encoding: gzip, deflate",
      "Accept-Language: zh-CN,zh;q=0.9",
      "Sec-WebSocket-Key: $key",
      "Sec-WebSocket-Extensions: permessage-deflate; client_max_window_bits"
    )
    if ($Cookie) { $lines += "Cookie: $Cookie" }
    $request = ($lines -join "`r`n") + "`r`n`r`n"

    $reqBytes = [Text.Encoding]::ASCII.GetBytes($request)
    $stream.Write($reqBytes, 0, $reqBytes.Length)
    $stream.Flush()

    # 读满 16 字节即可判断首行；超时/对端关闭则视为异常
    $buf = New-Object byte[] 4096
    $n   = 0
    while ($n -lt 16) {
      try { $got = $stream.Read($buf, $n, $buf.Length - $n) } catch { break }
      if ($got -le 0) { break }
      $n += $got
    }

    $head = if ($n -gt 0) { [Text.Encoding]::ASCII.GetString($buf, 0, [Math]::Min($n, 16)) } else { "" }

    if ($n -lt 12 -or -not $head.StartsWith("HTTP/1.1 101")) {
      $fail++
      $hex = if ($n -gt 0) {
        ($buf[0..([Math]::Min($n, 12) - 1)] | ForEach-Object { $_.ToString("x2") }) -join " "
      } else { "<no bytes>" }
      Write-Host ("[{0}] FAIL  bytes={1}  head='{2}'  hex={3}" -f $i, $n, ($head -replace "`r|`n", " "), $hex) -ForegroundColor Red
    }
    elseif ($i % 50 -eq 0) {
      Write-Host ("[{0}] ok   ({1:N1}s)" -f $i, $sw.Elapsed.TotalSeconds)
    }
  }
  catch {
    $fail++
    Write-Host ("[{0}] EXC  {1}" -f $i, $_.Exception.Message) -ForegroundColor Yellow
  }
  finally {
    $client.Close()
  }
}

Write-Host ("done: {0} attempts, {1} failures, {2:N1}s" -f $Count, $fail, $sw.Elapsed.TotalSeconds) -ForegroundColor Cyan
