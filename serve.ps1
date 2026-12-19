param(
  [int]$Port = 8766
)

Add-Type -AssemblyName System.Web.Extensions
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$facadesDir = Join-Path $root "data\facades"
$keyFile = Join-Path $root "gemini.key.local"
$masterWorldFile = Join-Path $root "emelle-master.json"
$publishedWorldFile = Join-Path $root "data\emelle-world.js"
New-Item -ItemType Directory -Force -Path $facadesDir | Out-Null

$jsonSerializer = New-Object System.Web.Script.Serialization.JavaScriptSerializer
$jsonSerializer.MaxJsonLength = 67108864 # 64 MB para suportar imagens base64 grandes (até 4K)

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:$Port/")
$listener.Start()
Write-Host "Atlas de Emelle rodando em http://localhost:$Port/ (com API local de fachadas)"

$mimeTypes = @{
  ".html" = "text/html; charset=utf-8"
  ".css"  = "text/css; charset=utf-8"
  ".js"   = "application/javascript; charset=utf-8"
  ".json" = "application/json; charset=utf-8"
  ".svg"  = "image/svg+xml"
  ".png"  = "image/png"
  ".jpg"  = "image/jpeg"
  ".jpeg" = "image/jpeg"
  ".webp" = "image/webp"
  ".ico"  = "image/x-icon"
}

$blockedFiles = @("gemini.key.local", ".env", "serve.ps1", "emelle-master.json")

function Get-GeminiApiKey {
  if (-not [string]::IsNullOrWhiteSpace($env:GEMINI_API_KEY)) {
    return @{ key = $env:GEMINI_API_KEY.Trim(); source = "env" }
  }
  if (Test-Path $keyFile -PathType Leaf) {
    $k = (Get-Content -Raw -Path $keyFile).Trim()
    if (-not [string]::IsNullOrWhiteSpace($k)) {
      return @{ key = $k; source = "file" }
    }
  }
  return @{ key = ""; source = "none" }
}

function Write-JsonResponse($res, [int]$statusCode, $obj) {
  $res.StatusCode = $statusCode
  $res.ContentType = "application/json; charset=utf-8"
  $json = $jsonSerializer.Serialize($obj)
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
  $res.ContentLength64 = $bytes.Length
  $res.OutputStream.Write($bytes, 0, $bytes.Length)
}

function Read-RequestJson($req) {
  $reader = New-Object System.IO.StreamReader($req.InputStream, [System.Text.Encoding]::UTF8)
  $text = $reader.ReadToEnd()
  $reader.Close()
  if ([string]::IsNullOrWhiteSpace($text)) { return @{} }
  return $jsonSerializer.DeserializeObject($text)
}

function Invoke-GeminiPost($url, $apiKey, $payloadObj) {
  $payloadJson = $jsonSerializer.Serialize($payloadObj)
  $payloadBytes = [System.Text.Encoding]::UTF8.GetBytes($payloadJson)

  $httpReq = [System.Net.HttpWebRequest]::Create($url)
  $httpReq.Method = "POST"
  $httpReq.ContentType = "application/json; charset=utf-8"
  $httpReq.Headers.Add("x-goog-api-key", $apiKey)
  $httpReq.Timeout = 120000
  $httpReq.ReadWriteTimeout = 120000
  $httpReq.ContentLength = $payloadBytes.Length

  $reqStream = $httpReq.GetRequestStream()
  $reqStream.Write($payloadBytes, 0, $payloadBytes.Length)
  $reqStream.Close()

  try {
    $httpRes = $httpReq.GetResponse()
    $resReader = New-Object System.IO.StreamReader($httpRes.GetResponseStream(), [System.Text.Encoding]::UTF8)
    $resText = $resReader.ReadToEnd()
    $resReader.Close()
    $httpRes.Close()
    return @{ ok = $true; status = 200; data = $jsonSerializer.DeserializeObject($resText) }
  } catch [System.Net.WebException] {
    $status = 502
    $rawErr = $_.Exception.Message
    if ($_.Exception.Response) {
      try {
        $status = [int]$_.Exception.Response.StatusCode
        $errStream = $_.Exception.Response.GetResponseStream()
        $errReader = New-Object System.IO.StreamReader($errStream, [System.Text.Encoding]::UTF8)
        $rawErr = $errReader.ReadToEnd()
        $errReader.Close()
      } catch {}
    }
    $cleanErr = $rawErr
    try {
      $parsedErr = $jsonSerializer.DeserializeObject($rawErr)
      if ($parsedErr -and $parsedErr["error"] -and $parsedErr["error"]["message"]) {
        $cleanErr = $parsedErr["error"]["message"]
        if ($parsedErr["error"]["status"]) {
          $cleanErr = "[$($parsedErr['error']['status'])] $cleanErr"
        }
      }
    } catch {}
    return @{ ok = $false; status = $status; error = $cleanErr }
  }
}

try {
  while ($listener.IsListening) {
    $ctx = $listener.GetContext()
    $req = $ctx.Request
    $res = $ctx.Response

    try {
      $urlPath = [Uri]::UnescapeDataString($req.Url.AbsolutePath)

      # ---- API: Carregar mundo completo do Mestre salvo na pasta ----
      if ($urlPath -eq "/api/load-master" -and $req.HttpMethod -eq "GET") {
        if (Test-Path $masterWorldFile -PathType Leaf) {
          $rawMaster = [System.IO.File]::ReadAllText($masterWorldFile, [System.Text.Encoding]::UTF8)
          $parsedMaster = $jsonSerializer.DeserializeObject($rawMaster)
          Write-JsonResponse $res 200 @{ exists = $true; world = $parsedMaster }
        } else {
          Write-JsonResponse $res 200 @{ exists = $false }
        }
        $res.OutputStream.Close()
        continue
      }

      # ---- API: Salvar automaticamente na pasta (emelle-master.json + data/emelle-world.js) ----
      if ($urlPath -eq "/api/save-world" -and $req.HttpMethod -eq "POST") {
        $body = Read-RequestJson $req
        $utf8NoBom = [System.Text.UTF8Encoding]::new($false)

        if ($body["masterWorld"]) {
          $masterJson = $jsonSerializer.Serialize($body["masterWorld"])
          $tmpMaster = "$masterWorldFile.tmp"
          [System.IO.File]::WriteAllText($tmpMaster, $masterJson, $utf8NoBom)
          Move-Item -Force -Path $tmpMaster -Destination $masterWorldFile
        }

        if ($body["playerWorld"]) {
          $playerJson = $jsonSerializer.Serialize($body["playerWorld"])
          $stampStr = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
          $jsOut = "/**`n * data/emelle-world.js — Salvo automaticamente pelo Modo Gestor em $stampStr`n * Versão limpa para jogadores (sem segredos ou notas do Mestre).`n */`nwindow.EMELLE_PUBLISHED_WORLD = $playerJson;`n"
          $tmpPub = "$publishedWorldFile.tmp"
          [System.IO.File]::WriteAllText($tmpPub, $jsOut, $utf8NoBom)
          Move-Item -Force -Path $tmpPub -Destination $publishedWorldFile
        }

        Write-JsonResponse $res 200 @{
          ok      = $true
          savedAt = (Get-Date).ToString("HH:mm:ss")
        }
        $res.OutputStream.Close()
        continue
      }

      # ---- API: Status da integração Gemini / Nano Banana ----
      if ($urlPath -eq "/api/facade-status" -and $req.HttpMethod -eq "GET") {
        $keyInfo = Get-GeminiApiKey
        Write-JsonResponse $res 200 @{
          serverOnline = $true
          hasKey       = ($keyInfo.key.Length -gt 0)
          keySource    = $keyInfo.source
        }
        $res.OutputStream.Close()
        continue
      }

      # ---- API: Salvar chave Gemini localmente (fora da pasta data/) ----
      if ($urlPath -eq "/api/save-key" -and $req.HttpMethod -eq "POST") {
        $body = Read-RequestJson $req
        $newKey = if ($body["apiKey"]) { ([string]$body["apiKey"]).Trim() } else { "" }
        if ($newKey.Length -eq 0) {
          if (Test-Path $keyFile) { Remove-Item $keyFile -Force }
          Write-JsonResponse $res 200 @{ ok = $true; hasKey = $false }
        } else {
          [System.IO.File]::WriteAllText($keyFile, $newKey, [System.Text.UTF8Encoding]::new($false))
          Write-JsonResponse $res 200 @{ ok = $true; hasKey = $true }
        }
        $res.OutputStream.Close()
        continue
      }

      # ---- API: Upload / Colar imagem de fachada manualmente (fluxo gratuito) ----
      if ($urlPath -eq "/api/upload-facade" -and $req.HttpMethod -eq "POST") {
        $body = Read-RequestJson $req
        $safeBuildingId = if ($body["buildingId"]) { (([string]$body["buildingId"]) -replace '[^a-zA-Z0-9_\-]', '') } else { "building" }
        $dataUrl = if ($body["imageBase64"]) { [string]$body["imageBase64"] } else { "" }

        if ($dataUrl.Length -lt 30) {
          Write-JsonResponse $res 400 @{ ok = $false; error = "Imagem inválida ou vazia." }
          $res.OutputStream.Close()
          continue
        }

        $ext = "png"
        if ($dataUrl -match '^data:image\/(jpeg|jpg);base64,') { $ext = "jpg" }
        elseif ($dataUrl -match '^data:image\/webp;base64,') { $ext = "webp" }

        $cleanB64 = $dataUrl -replace '^data:image\/[a-zA-Z0-9\+\-]+;base64,', ''
        $imgBytes = [Convert]::FromBase64String($cleanB64)
        $stamp = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
        $fileName = "${safeBuildingId}_${stamp}.${ext}"
        $outPath = Join-Path $facadesDir $fileName
        [System.IO.File]::WriteAllBytes($outPath, $imgBytes)

        Write-JsonResponse $res 200 @{
          ok       = $true
          imageUrl = "data/facades/$fileName"
        }
        $res.OutputStream.Close()
        continue
      }

      # ---- API: Gerar Fachada Procedural via Nano Banana / Gemini Image ----
      if ($urlPath -eq "/api/generate-facade" -and $req.HttpMethod -eq "POST") {
        $body = Read-RequestJson $req
        $keyInfo = Get-GeminiApiKey
        $apiKey = if ($body["apiKey"] -and ([string]$body["apiKey"]).Trim().Length -gt 0) {
          ([string]$body["apiKey"]).Trim()
        } else {
          $keyInfo.key
        }

        if ([string]::IsNullOrWhiteSpace($apiKey)) {
          Write-JsonResponse $res 400 @{
            ok    = $false
            error = "Chave da API Gemini não configurada. Clique em 'API Key' para informar sua GEMINI_API_KEY."
          }
          $res.OutputStream.Close()
          continue
        }

        $model = if ($body["model"] -and ([string]$body["model"]).Trim().Length -gt 0) {
          ([string]$body["model"]).Trim()
        } else {
          "gemini-3.1-flash-image-preview"
        }
        $safeModel = $model -replace '[^a-zA-Z0-9\.\-_]', ''
        $safeBuildingId = if ($body["buildingId"]) { (([string]$body["buildingId"]) -replace '[^a-zA-Z0-9_\-]', '') } else { "building" }

        $parts = New-Object System.Collections.ArrayList
        $null = $parts.Add(@{ text = [string]$body["prompt"] })

        $b64Raw = if ($body["massingBase64"]) { [string]$body["massingBase64"] } else { "" }
        if ($b64Raw.Length -gt 20) {
          $cleanB64 = $b64Raw -replace '^data:image\/[a-zA-Z0-9\+\-]+;base64,', ''
          $null = $parts.Add(@{
            inlineData = @{
              mimeType = "image/png"
              data     = $cleanB64
            }
          })
        }

        $genCfg = @{
          responseModalities = @("TEXT", "IMAGE")
        }
        # imageConfig.aspectRatio é suportado nos modelos Gemini 3 / 3.1 Image; mantém 3:2 compatível com o guia 768x512
        if ($safeModel -match "gemini-3") {
          $genCfg["imageConfig"] = @{ aspectRatio = "3:2" }
        }

        $payloadObj = @{
          contents         = @(
            @{
              role  = "user"
              parts = $parts.ToArray()
            }
          )
          generationConfig = $genCfg
        }

        $endpoint = "https://generativelanguage.googleapis.com/v1beta/models/${safeModel}:generateContent"
        $apiResult = Invoke-GeminiPost $endpoint $apiKey $payloadObj

        # Se 400 reclamar de imageConfig em algum modelo específico, tenta novamente sem imageConfig
        if (-not $apiResult.ok -and $apiResult.status -eq 400 -and $apiResult.error -match "imageConfig|aspectRatio") {
          $payloadObj["generationConfig"] = @{ responseModalities = @("TEXT", "IMAGE") }
          $apiResult = Invoke-GeminiPost $endpoint $apiKey $payloadObj
        }

        if (-not $apiResult.ok) {
          Write-JsonResponse $res 502 @{
            ok    = $false
            error = "Erro da API Gemini ($safeModel, HTTP $($apiResult.status)): $($apiResult.error)"
          }
          $res.OutputStream.Close()
          continue
        }

        # Extrai a imagem retornada (inlineData ou inline_data)
        $apiResp = $apiResult.data
        $imgData = $null
        $imgMime = "image/png"
        $textFallback = ""

        if ($apiResp -and $apiResp["candidates"]) {
          foreach ($cand in $apiResp["candidates"]) {
            if ($cand["content"] -and $cand["content"]["parts"]) {
              foreach ($pt in $cand["content"]["parts"]) {
                if ($pt["text"]) { $textFallback += $pt["text"] + " " }
                if ($pt["inlineData"] -and $pt["inlineData"]["data"]) {
                  $imgData = $pt["inlineData"]["data"]
                  if ($pt["inlineData"]["mimeType"]) { $imgMime = $pt["inlineData"]["mimeType"] }
                  break
                }
                if ($pt["inline_data"] -and $pt["inline_data"]["data"]) {
                  $imgData = $pt["inline_data"]["data"]
                  if ($pt["inline_data"]["mime_type"]) { $imgMime = $pt["inline_data"]["mime_type"] }
                  break
                }
              }
            }
            if ($imgData) { break }
          }
        }

        if (-not $imgData) {
          $extra = if ($textFallback.Trim().Length -gt 0) { " Resposta do modelo: $($textFallback.Trim().Substring(0, [Math]::Min(180, $textFallback.Trim().Length)))" } else { "" }
          Write-JsonResponse $res 502 @{
            ok    = $false
            error = "O modelo '$safeModel' respondeu sem imagem.$extra"
          }
          $res.OutputStream.Close()
          continue
        }

        $ext = "png"
        if ($imgMime -match "jpeg|jpg") { $ext = "jpg" }
        elseif ($imgMime -match "webp") { $ext = "webp" }

        $stamp = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
        $fileName = "${safeBuildingId}_${stamp}.${ext}"
        $outPath = Join-Path $facadesDir $fileName
        $imgBytes = [Convert]::FromBase64String($imgData)
        [System.IO.File]::WriteAllBytes($outPath, $imgBytes)

        Write-JsonResponse $res 200 @{
          ok       = $true
          imageUrl = "data/facades/$fileName"
          mimeType = $imgMime
          model    = $safeModel
        }
        $res.OutputStream.Close()
        continue
      }

      # ---- Arquivos Estáticos ----
      $relPath = $urlPath.TrimStart('/')
      if ([string]::IsNullOrWhiteSpace($relPath)) { $relPath = "index.html" }
      $relPath = $relPath.Replace('/', '\')
      $fileNameOnly = [System.IO.Path]::GetFileName($relPath).ToLowerInvariant()

      if ($blockedFiles -contains $fileNameOnly) {
        $res.StatusCode = 403
        $msg = [System.Text.Encoding]::UTF8.GetBytes("403 Forbidden")
        $res.OutputStream.Write($msg, 0, $msg.Length)
        $res.OutputStream.Close()
        continue
      }

      $fullPath = [System.IO.Path]::GetFullPath((Join-Path $root $relPath))
      if ($fullPath.StartsWith($root, [System.StringComparison]::OrdinalIgnoreCase) -and (Test-Path $fullPath -PathType Leaf)) {
        $ext = [System.IO.Path]::GetExtension($fullPath).ToLowerInvariant()
        $res.ContentType = if ($mimeTypes.ContainsKey($ext)) { $mimeTypes[$ext] } else { "application/octet-stream" }
        $bytes = [System.IO.File]::ReadAllBytes($fullPath)
        $res.ContentLength64 = $bytes.Length
        $res.OutputStream.Write($bytes, 0, $bytes.Length)
      } else {
        $res.StatusCode = 404
        $msg = [System.Text.Encoding]::UTF8.GetBytes("404 Not Found")
        $res.OutputStream.Write($msg, 0, $msg.Length)
      }
    } catch {
      try {
        Write-JsonResponse $res 500 @{ ok = $false; error = $_.Exception.Message }
      } catch {}
    } finally {
      try { $res.OutputStream.Close() } catch {}
    }
  }
} finally {
  $listener.Stop()
}
