# ad-video-engineering - release gate
#
# Exits 0 only when every assertion passes. Exits 1 when any assertion fails.
# Exits 2 when ffmpeg/ffprobe cannot be found.
#
# Usage:
#   powershell -File scripts/gate.ps1 -Video out\film.mp4 -TargetDuration 30
#   powershell -File scripts/gate.ps1 -Video out\film.mp4 -Anchors anchors.csv -SrtPath out\film.srt -SignoffPath OWNER_SIGNOFF.md
#
# Nothing here trusts the container's reported duration: the video stream's frames are counted
# and compared with duration x fps, and the audio duration is compared with the video duration.

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$Video,
    [double]$TargetDuration = 0,
    [int]$MinWidth = 1920,
    [int]$MinHeight = 1080,
    [int]$CaptureMinWidth = 2560,
    [int]$CaptureMinHeight = 1440,
    [string]$Capture = "",
    [string]$Concept = "",
    [string]$Timings = "",
    [string]$AssPath = "",
    [string]$Poster = "",
    [string]$CompFramesDir = "",
    [string]$OcrFramesDir = "",
    [string]$AnchorsCsv = "",
    [string]$SrtPath = "",
    [string]$SignoffPath = "",
    [string]$HeroPath = "",
    [double]$LoudnessTarget = -14.0,
    [double]$LoudnessTolerance = 0.5,
    [double]$TruePeakMax = -1.0,
    [string]$FFmpegPath = "",
    [switch]$Json
)

$script:results = New-Object System.Collections.ArrayList
$script:failed = 0

function Add-Result {
    param([string]$Name, [bool]$Pass, [string]$Detail)
    [void]$script:results.Add([pscustomobject]@{ check = $Name; pass = $Pass; detail = $Detail })
    if (-not $Pass) { $script:failed++ }
}

# Native tools write diagnostics to stderr; with ErrorActionPreference=Stop that becomes a
# terminating NativeCommandError in Windows PowerShell. Run every native call under Continue
# and return the text plus the exit code.
function Invoke-Native {
    param([string]$Exe, [string[]]$Arguments)
    $old = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    $text = ""
    $code = 1
    try {
        $text = (& $Exe @Arguments 2>&1) | Out-String
        $code = $LASTEXITCODE
    } catch {
        $text = "$text`n$($_.Exception.Message)"
        $code = 1
    } finally {
        $ErrorActionPreference = $old
    }
    return [pscustomobject]@{ Output = $text; ExitCode = $code }
}

function Resolve-Tool {
    param([string]$Name, [string]$Override)
    if ($Override -ne "" -and (Test-Path -LiteralPath $Override)) { return $Override }
    $cmd = Get-Command $Name -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    $candidates = @("C:\Program Files\ffmpeg\bin\$Name.exe", "C:\ffmpeg\bin\$Name.exe")
    foreach ($c in $candidates) { if (Test-Path -LiteralPath $c) { return $c } }
    $wingetRoot = Join-Path $env:LOCALAPPDATA "Microsoft\WinGet\Packages"
    if (Test-Path -LiteralPath $wingetRoot) {
        $hit = Get-ChildItem -LiteralPath $wingetRoot -Recurse -Filter "$Name.exe" -ErrorAction SilentlyContinue |
               Where-Object { $_.FullName -match 'ffmpeg' } | Select-Object -First 1
        if ($hit) { return $hit.FullName }
    }
    return $null
}

$ffprobe = Resolve-Tool -Name "ffprobe" -Override $FFmpegPath
if ($null -eq $ffprobe -or $ffprobe -eq "") {
    Write-Host "FAIL  tool                     ffprobe not found. Install: winget install --id Gyan.FFmpeg --source winget"
    exit 2
}
$ffmpeg = Join-Path (Split-Path $ffprobe -Parent) "ffmpeg.exe"
if (-not (Test-Path -LiteralPath $ffmpeg)) {
    $ffmpeg = Resolve-Tool -Name "ffmpeg" -Override $FFmpegPath
    if ($null -eq $ffmpeg -or $ffmpeg -eq "") {
        Write-Host "FAIL  tool                     ffmpeg not found. Install: winget install --id Gyan.FFmpeg --source winget"
        exit 2
    }
}

# ---------------------------------------------------------------- input
if (-not (Test-Path -LiteralPath $Video)) {
    Write-Host ("FAIL  input.exists             not found: {0}" -f $Video)
    exit 1
}
$videoFull = (Resolve-Path -LiteralPath $Video).Path
Add-Result "input.exists" $true $videoFull

# ---------------------------------------------------------------- probe
$pr = Invoke-Native -Exe $ffprobe -Arguments @("-v","error","-count_frames","-show_entries","stream=codec_type,codec_name,width,height,avg_frame_rate,duration,nb_read_frames,sample_rate,channels","-of","json",$videoFull)
if ($pr.ExitCode -ne 0) {
    Write-Host ("FAIL  probe                    ffprobe could not read {0}" -f $videoFull)
    exit 1
}
$probe = $pr.Output | ConvertFrom-Json
$v = $probe.streams | Where-Object { $_.codec_type -eq "video" } | Select-Object -First 1
$a = $probe.streams | Where-Object { $_.codec_type -eq "audio" } | Select-Object -First 1

if ($null -eq $v) {
    Write-Host "FAIL  video.stream             no video stream"
    exit 1
}
if ($null -eq $a) { Add-Result "audio.stream" $false "no audio stream (the ad needs a voice track)" }

$fps = 0.0
if ("$($v.avg_frame_rate)" -match '^(\d+)/(\d+)$') {
    $num = [double]$matches[1]; $den = [double]$matches[2]
    if ($den -gt 0) { $fps = $num / $den }
}
Add-Result "video.fps" ($fps -gt 0) ("avg_frame_rate={0} -> {1:N3} fps" -f $v.avg_frame_rate, $fps)

$frames = 0
if ($null -ne $v.nb_read_frames) { [void][int]::TryParse([string]$v.nb_read_frames, [ref]$frames) }
$vDur = 0.0
if ($null -ne $v.duration) { [void][double]::TryParse([string]$v.duration, [ref]$vDur) }

$expected = 0
if ($fps -gt 0 -and $vDur -gt 0) { $expected = [int][math]::Round($vDur * $fps) }
$frameDelta = [math]::Abs($frames - $expected)
Add-Result "frames.vs.duration" ($expected -gt 0 -and $frameDelta -le 1) ("counted={0} expected={1} delta={2}" -f $frames, $expected, $frameDelta)

if ($null -ne $a) {
    $aDur = 0.0
    if ($null -ne $a.duration) { [void][double]::TryParse([string]$a.duration, [ref]$aDur) }
    if ($aDur -eq 0 -and $vDur -gt 0) { $aDur = $vDur }
    $durDelta = [math]::Abs($vDur - $aDur)
    Add-Result "av.duration.delta" ($durDelta -le 0.05) ("video={0:N3}s audio={1:N3}s delta={2:N4}s" -f $vDur, $aDur, $durDelta)
    Add-Result "audio.params" ("$($a.sample_rate)" -eq "48000" -and "$($a.channels)" -eq "2") ("{0} Hz {1} ch" -f $a.sample_rate, $a.channels)
}

if ($TargetDuration -gt 0) {
    Add-Result "duration.target" ($vDur -le $TargetDuration) ("{0:N3}s <= target {1:N3}s" -f $vDur, $TargetDuration)
}

Add-Result "source.resolution" ($v.width -ge $MinWidth -and $v.height -ge $MinHeight) ("{0}x{1} (min {2}x{3})" -f $v.width, $v.height, $MinWidth, $MinHeight)
Add-Result "codec.video" ("$($v.codec_name)" -eq "h264") ("codec={0}" -f $v.codec_name)

$pf = Invoke-Native -Exe $ffprobe -Arguments @("-v","error","-select_streams","v:0","-show_entries","stream=pix_fmt","-of","default=nw=1:nk=1",$videoFull)
$pixFmt = ($pf.Output -replace '\s','')
Add-Result "pixfmt.yuv420p" ($pixFmt -eq "yuv420p") ("pix_fmt={0}" -f $pixFmt)

$pp = Invoke-Native -Exe $ffprobe -Arguments @("-v","error","-select_streams","v:0","-show_entries","stream=profile","-of","default=nw=1:nk=1",$videoFull)
$prof = ($pp.Output -replace '\s','')
Add-Result "profile.high" ($prof -match "High") ("profile={0}" -f $prof)

$evenDims = (($v.width % 2) -eq 0) -and (($v.height % 2) -eq 0)
Add-Result "dimensions.even" $evenDims ("{0}x{1}" -f $v.width, $v.height)

# faststart: the moov atom must sit in the first 64 KiB. Read the head only.
$buffer = New-Object byte[] 65536
$read = 0
$fs = [System.IO.File]::OpenRead($videoFull)
try { $read = $fs.Read($buffer, 0, $buffer.Length) } finally { $fs.Close() }
$moovPos = -1
for ($i = 0; $i -lt ($read - 4); $i++) {
    if ($buffer[$i] -eq 0x6D -and $buffer[$i+1] -eq 0x6F -and $buffer[$i+2] -eq 0x6F -and $buffer[$i+3] -eq 0x76) { $moovPos = $i; break }
}
Add-Result "faststart" ($moovPos -ge 0) ("moov offset={0} (needs +faststart)" -f $moovPos)

# ---------------------------------------------------------------- black / freeze
$bd = Invoke-Native -Exe $ffmpeg -Arguments @("-nostats","-i",$videoFull,"-vf","blackdetect=d=0.2:pix_th=0.10","-f","null","-")
$blackHits = ([regex]::Matches($bd.Output, "black_start")).Count
Add-Result "blackdetect" ($blackHits -eq 0) ("{0} black segment(s)" -f $blackHits)

$fd = Invoke-Native -Exe $ffmpeg -Arguments @("-nostats","-i",$videoFull,"-vf","freezedetect=d=2.5","-f","null","-")
$freezeHits = ([regex]::Matches($fd.Output, "freeze_start")).Count
Add-Result "freezedetect" ($freezeHits -eq 0) ("{0} frozen segment(s)" -f $freezeHits)

# ---------------------------------------------------------------- loudness
if ($null -ne $a) {
    $ln = Invoke-Native -Exe $ffmpeg -Arguments @("-nostats","-i",$videoFull,"-af","loudnorm=I=-14:TP=-1:LRA=11:print_format=json","-f","null","-")
    $mi = [regex]::Match($ln.Output, '"input_i"\s*:\s*"(-?[0-9.]+)"')
    $mtp = [regex]::Match($ln.Output, '"input_tp"\s*:\s*"(-?[0-9.]+)"')
    if ($mi.Success -and $mtp.Success) {
        $ii = [double]$mi.Groups[1].Value
        $tp = [double]$mtp.Groups[1].Value
        Add-Result "loudness.integrated" ([math]::Abs($ii - $LoudnessTarget) -le $LoudnessTolerance) ("input_i={0} (target {1} +/-{2})" -f $ii, $LoudnessTarget, $LoudnessTolerance)
        Add-Result "loudness.truepeak" ($tp -le $TruePeakMax) ("input_tp={0} (max {1})" -f $tp, $TruePeakMax)
    } else {
        Add-Result "loudness.integrated" $false "loudnorm produced no measurement"
    }
}

# ---------------------------------------------------------------- anchors
if ($AnchorsCsv -ne "") {
    if (-not (Test-Path -LiteralPath $AnchorsCsv)) {
        Add-Result "anchors.csv" $false "not found: $AnchorsCsv"
    } else {
        $rows = @(Import-Csv -LiteralPath $AnchorsCsv)
        $header = @()
        if ($rows.Count -gt 0) { $header = @($rows[0].PSObject.Properties | ForEach-Object { $_.Name }) }
        $required = @("line_id","word","word_start_s","action","shot_id","expected_state")
        $missing = @($required | Where-Object { $header -notcontains $_ })
        Add-Result "anchors.schema" ($missing.Count -eq 0) ("missing columns: " + ($missing -join ","))
        Add-Result "anchors.rows" ($rows.Count -ge 1) ("{0} row(s)" -f $rows.Count)

        if ($header -contains "word_start_s") {
            $bad = @($rows | Where-Object { $_.word_start_s -ne "" -and [double]$_.word_start_s -gt $vDur })
            Add-Result "anchors.inRange" ($bad.Count -eq 0) ("{0} anchor(s) past the end" -f $bad.Count)
        }
        if ($header -contains "action") {
            $repeats = 0
            for ($k = 1; $k -lt $rows.Count; $k++) { if ($rows[$k].action -eq $rows[$k-1].action) { $repeats++ } }
            Add-Result "anchors.noRepeat" ($repeats -eq 0) ("{0} repeated consecutive action(s)" -f $repeats)
        }
        $shaFile = $AnchorsCsv + ".sha256"
        if (Test-Path -LiteralPath $shaFile) {
            $want = (Get-Content -LiteralPath $shaFile -Raw).Trim().Split(" ")[0].ToLower()
            $got = (Get-FileHash -LiteralPath $AnchorsCsv -Algorithm SHA256).Hash.ToLower()
            Add-Result "anchors.frozen" ($want -eq $got) ("recorded={0} actual={1}" -f $want.Substring(0,[math]::Min(12,$want.Length)), $got.Substring(0,12))
        } else {
            Add-Result "anchors.frozen" $false "missing $shaFile - record the hash before capture"
        }
    }
}

# ---------------------------------------------------------------- captions
$srtText = ""
if ($SrtPath -ne "") {
    if (-not (Test-Path -LiteralPath $SrtPath)) {
        Add-Result "srt.exists" $false "not found: $SrtPath"
    } else {
        $srtText = Get-Content -LiteralPath $SrtPath -Raw
        Add-Result "srt.exists" $true ("{0} chars" -f $srtText.Length)
        Add-Result "srt.hasTiming" ($srtText -match '\d\d:\d\d:\d\d,\d\d\d\s*-->\s*\d\d:\d\d:\d\d,\d\d\d') "cue timing present"
    }
}

$banned = @("Welcome to","Let's get started","Let's dive in","As you can see","And that's it","Click here","In this video","Powerful","Seamless","Revolutionary","Game-changer")
if ($srtText -ne "") {
    $hits = @()
    foreach ($b in $banned) { if ($srtText -match [regex]::Escape($b)) { $hits += $b } }
    Add-Result "copy.noBannedPhrases" ($hits.Count -eq 0) ("hits: " + ($hits -join ", "))
}

# ---------------------------------------------------------------- owner signoff
if ($SignoffPath -ne "") {
    if (-not (Test-Path -LiteralPath $SignoffPath)) {
        Add-Result "signoff.file" $false "not found: $SignoffPath"
    } else {
        $so = Get-Content -LiteralPath $SignoffPath -Raw
        Add-Result "signoff.listen" ($so -match '(?m)^\s*listen:\s*\S+') "owner listen recorded"
        Add-Result "signoff.look" ($so -match '(?m)^\s*look:\s*\S+') "owner visual signoff recorded"
    }
}

# ---------------------------------------------------------------- hero asset guard
if ($HeroPath -ne "") {
    $tracked = $false
    $git = Get-Command git -ErrorAction SilentlyContinue
    if ($git) {
        $old = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        try { $gt = & git ls-files --error-unmatch $HeroPath 2>&1; if ($LASTEXITCODE -eq 0) { $tracked = $true } } catch { }
        $ErrorActionPreference = $old
    }
    Add-Result "hero.notTracked" (-not $tracked) ("{0} tracked={1} (never overwrite a tracked hero asset)" -f $HeroPath, $tracked)
}

# ---------------------------------------------------------------- optional creative gates
# A gate that is documented in SKILL.md but not implemented here is the defect this
# script exists to remove, so every documented gate has a branch.

function Get-GrayBytes {
    param([string]$Path, [int]$CropW = 0, [int]$CropH = 0, [int]$CropX = 0, [int]$CropY = 0)
    # Binary stdout cannot go through the pipeline (PowerShell turns bytes into a string),
    # so write the raw frame to a temp file and read it back as bytes.
    $tmp = Join-Path $env:TEMP ([guid]::NewGuid().ToString("N") + ".gray")
    $vf = "scale=64:36"
    if ($CropW -gt 0 -and $CropH -gt 0) {
        $vf = ("crop={0}:{1}:{2}:{3},scale=64:36" -f $CropW, $CropH, $CropX, $CropY)
    }
    $old = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try { & $ffmpeg -v error -y -i $Path -vf $vf -frames:v 1 -f rawvideo -pix_fmt gray $tmp 2>$null | Out-Null } finally { $ErrorActionPreference = $old }
    if (-not (Test-Path -LiteralPath $tmp)) { return ,([byte[]]@()) }
    $bytes = [System.IO.File]::ReadAllBytes($tmp)
    Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
    return ,$bytes
}

function Get-MeanAbsDiff {
    param([byte[]]$A, [byte[]]$B)
    $n = [math]::Min($A.Length, $B.Length)
    if ($n -eq 0) { return -1 }
    $sum = 0L
    for ($i = 0; $i -lt $n; $i++) { $sum += [math]::Abs([int]$A[$i] - [int]$B[$i]) }
    return [double]$sum / $n
}

$tmpDir = Join-Path $env:TEMP ("advgate-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force -Path $tmpDir | Out-Null

# CONCEPT.md: all eight slots, and no banned line in the CTA.
if ($Concept -ne "") {
    if (-not (Test-Path -LiteralPath $Concept)) {
        Add-Result "concept.file" $false "not found: $Concept"
    } else {
        $ct = Get-Content -LiteralPath $Concept -Raw
        $slots = @("product","audience","one_promise","differentiator","proof","cta","tone","banned_claims")
        $missingSlots = @()
        foreach ($s in $slots) {
            if (-not ($ct -match ("(?im)^\s*\|\s*" + [regex]::Escape($s) + "\s*\|") -or $ct -match ("(?im)^\s*" + [regex]::Escape($s) + "\s*:"))) {
                $missingSlots += $s
            }
        }
        Add-Result "concept.slots" ($missingSlots.Count -eq 0) ("missing: " + ($missingSlots -join ","))
        $ctaLine = ""
        $m = [regex]::Match($ct, "(?im)^\s*\|\s*cta\s*\|\s*(.+?)\s*\|")
        if ($m.Success) { $ctaLine = $m.Groups[1].Value }
        if ($ctaLine -eq "") { $m = [regex]::Match($ct, "(?im)^\s*cta\s*:\s*(.+)$"); if ($m.Success) { $ctaLine = $m.Groups[1].Value } }
        $bannedHits = @()
        foreach ($b in $banned) { if ($ctaLine -match [regex]::Escape($b)) { $bannedHits += $b } }
        Add-Result "concept.cta.clean" ($bannedHits.Count -eq 0) ("cta: " + $ctaLine.Substring(0, [math]::Min(60, $ctaLine.Length)) + " hits: " + ($bannedHits -join ","))
    }
}

# timings.json: the single timing source must exist and carry words.
$timingLines = 0
if ($Timings -ne "") {
    if (-not (Test-Path -LiteralPath $Timings)) {
        Add-Result "timings.file" $false "not found: $Timings"
    } else {
        $tj = Get-Content -LiteralPath $Timings -Raw | ConvertFrom-Json
        $timingLines = @($tj.lines).Count
        Add-Result "timings.lines" ($timingLines -ge 1) ("{0} line(s), {1} word(s)" -f $timingLines, $tj.word_count)
        Add-Result "timings.words" (($tj.word_count -as [int]) -ge 1) ("word_count={0}" -f $tj.word_count)
    }
}

# anchors.csv must cover every VO line, not merely be non-empty.
if ($AnchorsCsv -ne "" -and $Timings -ne "" -and (Test-Path -LiteralPath $AnchorsCsv) -and $timingLines -gt 0) {
    $arows = @(Import-Csv -LiteralPath $AnchorsCsv)
    $anchorLines = @($arows | ForEach-Object { $_.line_id } | Sort-Object -Unique).Count
    Add-Result "anchors.perLine" ($anchorLines -ge $timingLines) ("{0} line(s) anchored, {1} VO line(s)" -f $anchorLines, $timingLines)
}

# captions: the .ass and the .srt must say the same thing.
if ($AssPath -ne "" -and $SrtPath -ne "") {
    if (-not (Test-Path -LiteralPath $AssPath)) {
        Add-Result "ass.exists" $false "not found: $AssPath"
    } else {
        $assRaw = Get-Content -LiteralPath $AssPath -Raw
        $assText = @()
        foreach ($line in ($assRaw -split "`r?`n")) {
            if ($line.StartsWith("Dialogue:")) {
                $parts = $line -split ',', 10
                if ($parts.Length -eq 10) { $assText += ($parts[9] -replace '\{[^}]*\}', '' -replace '\\N', ' ').Trim() }
            }
        }
        $srtParts = @()
        if (Test-Path -LiteralPath $SrtPath) {
            foreach ($block in ((Get-Content -LiteralPath $SrtPath -Raw) -split "`r?`n`r?`n")) {
                $bl = @($block -split "`r?`n" | Where-Object { $_.Trim() -ne "" })
                if ($bl.Count -ge 3) { $srtParts += (($bl[2..($bl.Count-1)]) -join ' ').Trim() }
            }
        }
        $a = ($assText -join ' ') -replace '\s+', ' '
        $s = ($srtParts -join ' ') -replace '\s+', ' '
        Add-Result "captions.identical" ($a -eq $s) ("ass={0} chars, srt={1} chars" -f $a.Length, $s.Length)
    }
}

# poster must not be frame 0.
if ($Poster -ne "") {
    if (-not (Test-Path -LiteralPath $Poster)) {
        Add-Result "poster.exists" $false "not found: $Poster"
    } else {
        $f0 = Join-Path $tmpDir "frame0.png"
        $ex = Invoke-Native -Exe $ffmpeg -Arguments @("-v","error","-y","-i",$videoFull,"-frames:v","1",$f0)
        $diff = -1
        if (Test-Path -LiteralPath $f0) {
            $diff = Get-MeanAbsDiff -A (Get-GrayBytes -Path $Poster) -B (Get-GrayBytes -Path $f0)
        }
        Add-Result "poster.notFrame0" ($diff -ge 2.0) ("mean |diff| vs frame 0 = {0:N2} (needs >= 2)" -f $diff)
    }
}

# the compositor must have produced one frame per captured frame.
if ($CompFramesDir -ne "" -and $Capture -ne "") {
    if (-not (Test-Path -LiteralPath $CompFramesDir)) {
        Add-Result "comp.frames" $false "not found: $CompFramesDir"
    } elseif (-not (Test-Path -LiteralPath $Capture)) {
        Add-Result "comp.frames" $false "capture not found: $Capture"
    } else {
        $cp = Invoke-Native -Exe $ffprobe -Arguments @("-v","error","-show_entries","format=duration","-of","default=nw=1:nk=1",$Capture)
        $cd = 0.0
        [void][double]::TryParse(($cp.Output -replace '\s',''), [ref]$cd)
        $pngs = @(Get-ChildItem -LiteralPath $CompFramesDir -Filter "frame-*.png" -File).Count
        $want = [int][math]::Round($cd * $fps)
        Add-Result "comp.frames" ($pngs -eq $want) ("{0} composed, {1} expected" -f $pngs, $want)
    }
}

# capture resolution: the source must be big enough for the zoom to stay sharp.
if ($Capture -ne "") {
    if (-not (Test-Path -LiteralPath $Capture)) {
        Add-Result "capture.exists" $false "not found: $Capture"
    } else {
        $cj = Invoke-Native -Exe $ffprobe -Arguments @("-v","error","-select_streams","v:0","-show_entries","stream=width,height","-of","csv=p=0",$Capture)
        $dims = ($cj.Output -replace '\s','').Split(",")
        $cw = 0; $ch = 0
        if ($dims.Length -ge 2) { [void][int]::TryParse($dims[0], [ref]$cw); [void][int]::TryParse($dims[1], [ref]$ch) }
        Add-Result "capture.resolution" ($cw -ge $CaptureMinWidth -and $ch -ge $CaptureMinHeight) ("{0}x{1} (min {2}x{3})" -f $cw, $ch, $CaptureMinWidth, $CaptureMinHeight)
    }
}

# anchor frames: the expected state must be absent before the word and present after it.
if ($AnchorsCsv -ne "" -and (Test-Path -LiteralPath $AnchorsCsv)) {
    $arows2 = @(Import-Csv -LiteralPath $AnchorsCsv)
    $checked = 0; $badAnchors = 0; $diffs = @()
    foreach ($row in $arows2) {
        $wst = 0.0
        if (-not [double]::TryParse([string]$row.word_start_s, [ref]$wst)) { continue }
        $pre = Join-Path $tmpDir ("pre-" + $checked + ".png")
        $post = Join-Path $tmpDir ("post-" + $checked + ".png")
        $preT = $wst - 0.2
        if ($preT -lt 0) { $preT = 0.0 }
        $postT = $wst + 0.2
        $preTxt = [string]::Format([System.Globalization.CultureInfo]::InvariantCulture, "{0:0.###}", $preT)
        $postTxt = [string]::Format([System.Globalization.CultureInfo]::InvariantCulture, "{0:0.###}", $postT)
        # -ss AFTER -i: accurate seek. Before -i it is a keyframe seek, which made two
        # anchors compare the same frame and pass for the wrong reason.
        [void](Invoke-Native -Exe $ffmpeg -Arguments @("-v","error","-y","-i",$videoFull,"-ss",$preTxt,"-frames:v","1",$pre))
        [void](Invoke-Native -Exe $ffmpeg -Arguments @("-v","error","-y","-i",$videoFull,"-ss",$postTxt,"-frames:v","1",$post))
        $checked++
        if ((Test-Path -LiteralPath $pre) -and (Test-Path -LiteralPath $post)) {
            # Compare the region around the anchor, not the whole frame: a button highlight
            # is invisible in a whole-frame mean.
            $vw = [int]$v.width; $vh = [int]$v.height
            $cropW = [math]::Min(480, $vw)
            $cropH = [math]::Min(270, $vh)
            $ax = 0; $ay = 0
            [void][int]::TryParse([string]$row.cursor_x, [ref]$ax)
            [void][int]::TryParse([string]$row.cursor_y, [ref]$ay)
            $cx0 = [math]::Min([math]::Max(0, $ax - [int]($cropW / 2)), $vw - $cropW)
            $cy0 = [math]::Min([math]::Max(0, $ay - [int]($cropH / 2)), $vh - $cropH)
            $d = Get-MeanAbsDiff -A (Get-GrayBytes -Path $pre -CropW $cropW -CropH $cropH -CropX $cx0 -CropY $cy0) -B (Get-GrayBytes -Path $post -CropW $cropW -CropH $cropH -CropX $cx0 -CropY $cy0)
            $diffs += ("{0}:{1:N1}" -f ([string]$row.word), $d)
            if ($d -lt 2.0) { $badAnchors++ }
        } else { $badAnchors++ }
    }
    Add-Result "anchors.framesChanged" ($badAnchors -eq 0) ("{0} anchor(s) checked, {1} with no visible change across the word [{2}]" -f $checked, $badAnchors, ($diffs -join ' '))
}

# secrets on camera: needs OCR. Absent tool = the gate cannot pass, it does not skip.
if ($OcrFramesDir -ne "") {
    $tess = Get-Command tesseract -ErrorAction SilentlyContinue
    if (-not $tess) {
        Add-Result "ocr.secrets" $false "tesseract not installed - OCR gate cannot pass. Install: winget install --id UB-Mannheim.TesseractOCR"
    } elseif (-not (Test-Path -LiteralPath $OcrFramesDir)) {
        Add-Result "ocr.secrets" $false "not found: $OcrFramesDir"
    } else {
        $patterns = @("sk-","Bearer ","API_KEY=","C:\\Users\\","@gmail")
        $hits = @()
        foreach ($png in (Get-ChildItem -LiteralPath $OcrFramesDir -Filter "*.png" -File | Select-Object -First 400)) {
            $ocr = Invoke-Native -Exe $tess.Source -Arguments @($png.FullName, "stdout")
            foreach ($p in $patterns) { if ($ocr.Output -match [regex]::Escape($p)) { $hits += ("{0}: {1}" -f $png.Name, $p) } }
        }
        Add-Result "ocr.secrets" ($hits.Count -eq 0) ("{0} hit(s): {1}" -f $hits.Count, (($hits | Select-Object -First 3) -join "; "))
    }
}

Remove-Item -LiteralPath $tmpDir -Recurse -Force -ErrorAction SilentlyContinue

# ---------------------------------------------------------------- report
if ($Json) {
    $script:results | ConvertTo-Json -Depth 3
} else {
    foreach ($r in $script:results) {
        $word = "PASS"
        if (-not $r.pass) { $word = "FAIL" }
        "{0}  {1,-26} {2}" -f $word, $r.check, $r.detail
    }
    ""
    if ($script:failed -gt 0) {
        "GATE FAILED - {0} of {1} assertion(s) failed. Release is blocked." -f $script:failed, $script:results.Count
    } else {
        "GATE PASSED - {0} assertion(s)." -f $script:results.Count
    }
}

if ($script:failed -gt 0) { exit 1 }
exit 0
