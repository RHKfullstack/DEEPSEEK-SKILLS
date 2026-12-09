# check-schema.ps1 - the schema gate for senior-database-design (class B artifact gate).
#
# Reads two artifacts:
#   -Record  docs/schema/<date>-<slug>-decision-record.md   (templates/SCHEMA-DECISION-RECORD.md)
#   -Ddl     docs/schema/<date>-<slug>-schema.sql           (templates/CHANGE-SCHEMA.sql)
#
# Verifies schema, required fields, sourcing and internal consistency, and refuses the default schema:
# no primary key, FLOAT money, VARCHAR(255) with no measured bound, nullable foreign key without a stated
# meaning, a boolean/status column that should be an enum, a unique key that includes a nullable soft-delete
# marker (NULLs are distinct, so it constrains nothing), an index with no query, a redundant prefix index,
# a denormalised value with no named writer, a projected row count past the INT ceiling or past the stated
# breaking point with no response, utf8 instead of utf8mb4, and an ACCEPT verdict that contradicts findings.
#
# Exit codes: 0 = every check passed, 1 = one or more checks failed, 2 = input unreadable.
#
# Windows PowerShell 5.1 compatible. ASCII output only.

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$Record,
    [Parameter(Mandatory = $true)][string]$Ddl
)

$ErrorActionPreference = 'Stop'
$GateVersion = '1.1.0'

$script:Fail = @{}
$script:Note = @()

function Add-Fail([string]$id, [string]$msg) {
    if (-not $script:Fail.ContainsKey($id)) { $script:Fail[$id] = New-Object System.Collections.ArrayList }
    [void]$script:Fail[$id].Add($msg)
}

function Add-Note([string]$msg) {
    [void]$script:Note.Add($msg)
}

function Cell($row, [string]$name) {
    if ($null -eq $row) { return '' }
    if ($row.ContainsKey($name)) { return ([string]$row[$name]).Trim() }
    return ''
}

function Norm-Type([string]$t) {
    $n = ($t -replace '\s+', ' ').Trim().ToUpperInvariant()
    $n = $n -replace '\s*\(\s*', '('
    $n = $n -replace '\s*\)', ')'
    $n = $n -replace '\s*,\s*', ','
    return $n
}

function Norm-Name([string]$s) {
    $x = $s.Trim().Trim('`', '"', '[', ']')
    if ($x.Contains('.')) { $x = $x.Substring($x.LastIndexOf('.') + 1).Trim('`', '"', '[', ']') }
    return $x.ToLowerInvariant()
}

function Get-Words([string]$s) {
    return @($s -split '\s+' | Where-Object { $_ -ne '' })
}

function Test-Date([string]$s) {
    return ($s -match '^\d{4}-\d{2}-\d{2}$')
}

# ---------------------------------------------------------------- markdown record

function Split-MdRow([string]$line) {
    $s = $line.Trim()
    if ($s.StartsWith('|')) { $s = $s.Substring(1) }
    if ($s.EndsWith('|')) { $s = $s.Substring(0, $s.Length - 1) }
    $sentinel = [string][char]1
    $s = $s.Replace('\|', $sentinel)
    $parts = $s -split '\|'
    $out = @()
    foreach ($p in $parts) { $out += $p.Replace($sentinel, '|').Trim() }
    return , $out
}

function Get-MdTables([string[]]$lines) {
    $result = @()
    $i = 0
    while ($i -lt $lines.Count) {
        if ($lines[$i].TrimStart().StartsWith('|')) {
            $start = $i
            $block = @()
            while ($i -lt $lines.Count -and $lines[$i].TrimStart().StartsWith('|')) {
                $block += $lines[$i]
                $i++
            }
            if ($block.Count -ge 2) {
                $header = Split-MdRow $block[0]
                $rows = @()
                for ($j = 1; $j -lt $block.Count; $j++) {
                    $cells = Split-MdRow $block[$j]
                    $isSep = $true
                    foreach ($c in $cells) { if ($c -notmatch '^:?-{3,}:?$') { $isSep = $false; break } }
                    if ($isSep) { continue }
                    $row = @{ __line = ($start + $j + 1) }
                    for ($k = 0; $k -lt $header.Count; $k++) {
                        $key = ([string]$header[$k]).ToLowerInvariant()
                        if ($k -lt $cells.Count) { $row[$key] = $cells[$k] } else { $row[$key] = '' }
                    }
                    $rows += , $row
                }
                $result += [pscustomobject]@{ Header = $header; Rows = $rows; Line = ($start + 1) }
            }
        }
        else {
            $i++
        }
    }
    return $result
}

function Get-Section($tables, [string[]]$required) {
    $hits = @()
    foreach ($t in @($tables)) {
        $hdrs = @($t.Header | ForEach-Object { ([string]$_).ToLowerInvariant() })
        $ok = $true
        foreach ($r in $required) { if ($hdrs -notcontains $r) { $ok = $false; break } }
        if ($ok) { $hits += $t }
    }
    if ($hits.Count -eq 1) { return $hits[0] }
    if ($hits.Count -gt 1) { return $hits[0] }
    return $null
}

function Section-Rows($sec) {
    if ($null -eq $sec) { return @() }
    return @($sec.Rows)
}

# ---------------------------------------------------------------- DDL

function Find-MatchingParen([string]$s, [int]$open) {
    $depth = 0
    $quote = [char]0
    for ($i = $open; $i -lt $s.Length; $i++) {
        $ch = $s[$i]
        if ($quote -ne [char]0) {
            if ($ch -eq $quote) { $quote = [char]0 }
            continue
        }
        if ($ch -eq [char]39 -or $ch -eq [char]34 -or $ch -eq [char]96) { $quote = $ch; continue }
        if ($ch -eq [char]40) { $depth++ }
        elseif ($ch -eq [char]41) {
            $depth--
            if ($depth -eq 0) { return $i }
        }
    }
    return -1
}

function Split-TopLevel([string]$s, [char]$sep) {
    $list = @()
    $depth = 0
    $quote = [char]0
    $cur = New-Object System.Text.StringBuilder
    for ($i = 0; $i -lt $s.Length; $i++) {
        $ch = $s[$i]
        if ($quote -ne [char]0) {
            [void]$cur.Append($ch)
            if ($ch -eq $quote) { $quote = [char]0 }
            continue
        }
        if ($ch -eq [char]39 -or $ch -eq [char]34 -or $ch -eq [char]96) { $quote = $ch; [void]$cur.Append($ch); continue }
        if ($ch -eq [char]40) { $depth++; [void]$cur.Append($ch); continue }
        if ($ch -eq [char]41) { $depth--; [void]$cur.Append($ch); continue }
        if ($ch -eq $sep -and $depth -eq 0) {
            $list += $cur.ToString()
            [void]$cur.Clear()
            continue
        }
        [void]$cur.Append($ch)
    }
    $tail = $cur.ToString()
    if ($tail.Trim().Length -gt 0) { $list += $tail }
    return $list
}

function Split-ColumnList([string]$s) {
    $out = @()
    foreach ($c in @(Split-TopLevel $s ',')) {
        $x = $c.Trim() -replace '\(\d+\)$', '' -replace '\s+(ASC|DESC)$', ''
        $x = $x.Trim().Trim('`', '"', '[', ']')
        if ($x.Length -gt 0) { $out += $x }
    }
    return $out
}

function Add-IndexTo($tbl, [string]$name, [string[]]$cols, [bool]$unique, [bool]$partial) {
    if ($null -eq $tbl) { return }
    $idxName = $name.Trim().Trim('`', '"', '[', ']')
    if ([string]::IsNullOrWhiteSpace($idxName)) { $idxName = 'idx_' + ($cols -join '_') }
    $entry = @{ Name = $idxName; Columns = @($cols); Unique = $unique; Partial = $partial }
    if ($unique) { $tbl.Unique += , $entry } else { $tbl.Indexes += , $entry }
}

function New-DdlTable([string]$name) {
    return @{
        Name       = $name
        Columns    = @()
        PrimaryKey = @()
        Unique     = @()
        Indexes    = @()
        FKs        = @()
        Checks     = @()
    }
}

function Get-DdlTables([string]$text) {
    $tables = @{}
    $stmts = @()
    $clean = [regex]::Replace($text, '/\*[\s\S]*?\*/', ' ')
    $clean = [regex]::Replace($clean, '(?m)--[^\r\n]*', ' ')
    $stmts = @(Split-TopLevel $clean ';')

    foreach ($stmtRaw in $stmts) {
        $stmt = $stmtRaw.Trim()
        if ($stmt.Length -eq 0) { continue }

        # top-level CREATE [UNIQUE] INDEX ... ON <table> (<cols>) [WHERE ...]
        $ci = [regex]::Match($stmt, '^(?is)CREATE\s+(?<u>UNIQUE\s+)?INDEX\s+(?<name>\S+)\s+ON\s+(?<t>[^\s(]+)\s*\((?<cols>[^)]*)\)(?<rest>.*)$')
        if ($ci.Success) {
            $tn = Norm-Name $ci.Groups['t'].Value
            if ($tables.ContainsKey($tn)) {
                $partial = $false
                if ($ci.Groups['rest'].Value -match '(?i)\bWHERE\b' -and $ci.Groups['rest'].Value -match '(?i)\bIS\s+NULL\b') { $partial = $true }
                $uniq = ($ci.Groups['u'].Value -match 'UNIQUE')
                Add-IndexTo $tables[$tn] $ci.Groups['name'].Value (Split-ColumnList $ci.Groups['cols'].Value) $uniq $partial
            }
            continue
        }

        $ct = [regex]::Match($stmt, '^(?is)CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?<name>[^\s(]+)\s*\(')
        if (-not $ct.Success) { continue }

        $tn = Norm-Name $ct.Groups['name'].Value
        if (-not $tables.ContainsKey($tn)) { $tables[$tn] = New-DdlTable $tn }
        $tbl = $tables[$tn]

        $open = $stmt.IndexOf('(', $ct.Index + $ct.Length - 1)
        if ($open -lt 0) { continue }
        $close = Find-MatchingParen $stmt $open
        if ($close -lt 0) { continue }
        $body = $stmt.Substring($open + 1, $close - $open - 1)

        foreach ($itemRaw in @(Split-TopLevel $body ',')) {
            $item = $itemRaw.Trim()
            if ($item.Length -eq 0) { continue }

            $mpk = [regex]::Match($item, '^(?is)(?:CONSTRAINT\s+\S+\s+)?PRIMARY\s+KEY\s*\((?<cols>[^)]*)\)')
            if ($mpk.Success) {
                $tbl.PrimaryKey = @(Split-ColumnList $mpk.Groups['cols'].Value)
                continue
            }

            $mck = [regex]::Match($item, '^(?is)(?:CONSTRAINT\s+\S+\s+)?CHECK\b')
            if ($mck.Success) { $tbl.Checks += , $item; continue }

            $mfk = [regex]::Match($item, '^(?is)(?:CONSTRAINT\s+\S+\s+)?FOREIGN\s+KEY\s*\((?<cols>[^)]*)\)\s+REFERENCES\s+(?<rt>[^\s(]+)\s*\((?<rc>[^)]*)\)(?<rest>.*)$')
            if ($mfk.Success) {
                $onDelete = ''
                if ($mfk.Groups['rest'].Value -match '(?i)\bON\s+DELETE\s+(CASCADE|RESTRICT|SET\s+NULL|SET\s+DEFAULT|NO\s+ACTION)') {
                    $onDelete = ($Matches[1] -replace '\s+', ' ').ToUpperInvariant()
                }
                $fk = @{
                    Columns  = @(Split-ColumnList $mfk.Groups['cols'].Value)
                    RefTable = Norm-Name $mfk.Groups['rt'].Value
                    RefCols  = @(Split-ColumnList $mfk.Groups['rc'].Value)
                    OnDelete = $onDelete
                }
                $tbl.FKs += , $fk
                continue
            }

            $mun = [regex]::Match($item, '^(?is)(?:CONSTRAINT\s+\S+\s+)?UNIQUE(?:\s+(?:KEY|INDEX))?(?:\s+(?<name>[^\s(]+))?\s*\((?<cols>[^)]*)\)')
            if ($mun.Success) {
                Add-IndexTo $tbl $mun.Groups['name'].Value (Split-ColumnList $mun.Groups['cols'].Value) $true $false
                continue
            }

            $mki = [regex]::Match($item, '^(?is)(?:CONSTRAINT\s+\S+\s+)?(?:KEY|INDEX)\s+(?<name>\S+)\s*\((?<cols>[^)]*)\)')
            if ($mki.Success) {
                Add-IndexTo $tbl $mki.Groups['name'].Value (Split-ColumnList $mki.Groups['cols'].Value) $false $false
                continue
            }

            # column definition
            $mc = [regex]::Match($item, '^(?s)(?<name>`?[A-Za-z_][A-Za-z0-9_$]*`?)\s+(?<rest>.+)$')
            if (-not $mc.Success) { continue }
            $colName = $mc.Groups['name'].Value.Trim('`', '"', '[', ']')
            $rest = $mc.Groups['rest'].Value

            $tm = [regex]::Match($rest, '^(?<base>[A-Za-z][A-Za-z0-9_]*)')
            if (-not $tm.Success) { continue }
            $typeLen = $tm.Length
            $tail = $rest.Substring($typeLen)

            $md = [regex]::Match($tail, '^\s+(PRECISION|VARYING)\b')
            if ($md.Success) { $typeLen += $md.Length; $tail = $rest.Substring($typeLen) }

            if ($tail -match '^\s*\(') {
                $openIdx = $typeLen + ($tail.Length - $tail.TrimStart().Length)
                $closeIdx = Find-MatchingParen $rest $openIdx
                if ($closeIdx -gt $openIdx) { $typeLen = $closeIdx + 1; $tail = $rest.Substring($typeLen) }
            }

            $mz = [regex]::Match($tail, '^\s+(WITH|WITHOUT)\s+(LOCAL\s+)?TIME\s+ZONE\b')
            if ($mz.Success) { $typeLen += $mz.Length; $tail = $rest.Substring($typeLen) }

            $mu = [regex]::Match($tail, '^\s+(UNSIGNED|SIGNED|ZEROFILL)\b')
            if ($mu.Success) { $typeLen += $mu.Length; $tail = $rest.Substring($typeLen) }

            $type = Norm-Type ($rest.Substring(0, $typeLen))
            $attrs = $rest.Substring($typeLen)

            $nullable = -not ($attrs -match '(?i)\bNOT\s+NULL\b')
    if ($attrs -match '(?i)\bGENERATED\s+ALWAYS\s+AS\s+(IDENTITY|\(\s*IDENTITY)') { $nullable = $false }
            $inlinePk = ($attrs -match '(?i)\bPRIMARY\s+KEY\b')
            if ($inlinePk) {
                $nullable = $false
                if ($tbl.PrimaryKey.Count -eq 0) { $tbl.PrimaryKey = @($colName) }
            }
            if ($attrs -match '(?i)\bUNIQUE\b') {
                Add-IndexTo $tbl ('ux_' + $tn + '_' + $colName.ToLowerInvariant()) @($colName) $true $false
            }
            $mref = [regex]::Match($attrs, '(?is)\bREFERENCES\s+(?<rt>[^\s(]+)\s*\((?<rc>[^)]*)\)(?<rest>.*)$')
            if ($mref.Success) {
                $onDelete = ''
                if ($mref.Groups['rest'].Value -match '(?i)\bON\s+DELETE\s+(CASCADE|RESTRICT|SET\s+NULL|SET\s+DEFAULT|NO\s+ACTION)') {
                    $onDelete = ($Matches[1] -replace '\s+', ' ').ToUpperInvariant()
                }
                $tbl.FKs += , @{
                    Columns  = @($colName)
                    RefTable = Norm-Name $mref.Groups['rt'].Value
                    RefCols  = @(Split-ColumnList $mref.Groups['rc'].Value)
                    OnDelete = $onDelete
                }
            }
            if ($attrs -match '(?i)\bCHECK\s*\(') { $tbl.Checks += , $item }

            $tbl.Columns += , @{ Name = $colName; Type = $type; Nullable = $nullable }
        }
    }

    # primary-key columns are never nullable
    foreach ($tn in @($tables.Keys)) {
        $tbl = $tables[$tn]
        foreach ($col in $tbl.Columns) {
            if ($tbl.PrimaryKey -contains $col.Name) { $col.Nullable = $false }
        }
    }
    return $tables
}

function Get-Column($tbl, [string]$name) {
    foreach ($c in @($tbl.Columns)) { if ($c.Name.ToLowerInvariant() -eq $name.ToLowerInvariant()) { return $c } }
    return $null
}

function Col-Set([string[]]$cols) {
    $x = @($cols | ForEach-Object { $_.Trim().ToLowerInvariant() } | Sort-Object)
    return ($x -join ',')
}

function Test-IndexHasColumn($idx, [string]$col) {
    foreach ($c in @($idx.Columns)) { if ($c.ToLowerInvariant() -eq $col.ToLowerInvariant()) { return $true } }
    return $false
}

function Get-NamedIndex($tbl, [string]$name) {
    foreach ($i in @($tbl.Unique) + @($tbl.Indexes)) {
        if ($i.Name.ToLowerInvariant() -eq $name.ToLowerInvariant()) { return $i }
    }
    return $null
}

function Get-AllIndexes($tbl) {
    $out = @()
    foreach ($i in @($tbl.Unique)) { $out += , $i }
    foreach ($i in @($tbl.Indexes)) { $out += , $i }
    return $out
}

# ---------------------------------------------------------------- inputs

$checkList = @(
    @{ Id = 'C01'; Name = 'input files and header fields' },
    @{ Id = 'C02'; Name = 'no placeholder residue' },
    @{ Id = 'C03'; Name = 'nine record sections present' },
    @{ Id = 'C04'; Name = 'DDL and inventory name the same tables' },
    @{ Id = 'C05'; Name = 'every table has one primary key' },
    @{ Id = 'C06'; Name = 'key type is a decision, not a default' },
    @{ Id = 'C07'; Name = 'every column has a type row and it matches the DDL' },
    @{ Id = 'C08'; Name = 'nullability in the record matches the DDL' },
    @{ Id = 'C09'; Name = 'money is exact and carries its currency' },
    @{ Id = 'C10'; Name = 'text has a measured bound; time states UTC' },
    @{ Id = 'C11'; Name = 'status is an enum, check or lookup, not a boolean' },
    @{ Id = 'C12'; Name = 'boolean flags are two-valued' },
    @{ Id = 'C13'; Name = 'uniqueness is declared both sides' },
    @{ Id = 'C14'; Name = 'unique keys actually constrain live rows' },
    @{ Id = 'C15'; Name = 'business-identifying columns are unique or exempted' },
    @{ Id = 'C16'; Name = 'every *_id resolves to a foreign key or a named substitute' },
    @{ Id = 'C17'; Name = 'every index names a query that touches it' },
    @{ Id = 'C18'; Name = 'indexes are not redundant or too low-cardinality' },
    @{ Id = 'C19'; Name = 'denormalised values name their source and writer' },
    @{ Id = 'C20'; Name = 'growth projection meets the breaking point and the type ceiling' },
    @{ Id = 'C21'; Name = 'charset is utf8mb4' },
    @{ Id = 'C22'; Name = 'verdict agrees with the findings' }
)

if (-not (Test-Path -LiteralPath $Record)) {
    Write-Output "ERROR: record not found: $Record"
    exit 2
}
if (-not (Test-Path -LiteralPath $Ddl)) {
    Write-Output "ERROR: DDL not found: $Ddl"
    exit 2
}

$recText = Get-Content -LiteralPath $Record -Raw -Encoding UTF8
$ddlText = Get-Content -LiteralPath $Ddl -Raw -Encoding UTF8

if ([string]::IsNullOrWhiteSpace($recText)) { Write-Output "ERROR: record is empty: $Record"; exit 2 }
if ([string]::IsNullOrWhiteSpace($ddlText)) { Write-Output "ERROR: DDL is empty: $Ddl"; exit 2 }

$recLines = @($recText -split "\r?\n")
$md = @(Get-MdTables $recLines)
$schema = Get-DdlTables $ddlText

# header fields
$hdr = @{}
foreach ($line in $recLines) {
    if ($line -match '^\s*(ENGINE|SCOPE|REVIEWED|OWNER|VERDICT)\s*:\s*(.+?)\s*$') {
        $hdr[$Matches[1].ToUpperInvariant()] = $Matches[2]
    }
}

$recInv       = Get-Section $md @('table', 'purpose', 'pk', 'pk_type', 'pk_deviation', 'rows_now', 'rows_36mo', 'rows_basis', 'break_at', 'response')
$recCols      = Get-Section $md @('table', 'column', 'type', 'null', 'bound', 'bound_src', 'why')
$recUniq      = Get-Section $md @('table', 'columns', 'kind', 'why')
$recQueries   = Get-Section $md @('id', 'table', 'sql', 'freq', 'returns', 'plan')
$recIndexes   = Get-Section $md @('index', 'table', 'columns', 'query', 'card', 'plan')
$recRels      = Get-Section $md @('table', 'column', 'references', 'on_delete', 'null', 'null_why', 'why_db')
$recDenorm    = Get-Section $md @('table', 'column', 'source', 'maintained_by')
$recInvariants = Get-Section $md @('table', 'invariant', 'ddl_fragment', 'why_db')
$recFindings  = Get-Section $md @('check', 'action', 'owner')

# ---------------------------------------------------------------- C01 inputs and header

$engine = Cell @{ 'engine' = $hdr['ENGINE'] } 'engine'
if ($null -eq $hdr['ENGINE']) { $engine = '' }
$engineNorm = ($engine -replace '^postgresql$', 'postgres').ToLowerInvariant()
if (@('mysql', 'mariadb', 'postgres') -notcontains $engineNorm) {
    Add-Fail 'C01' "ENGINE must be mysql, mariadb or postgres (got '$engine')"
}
if ($null -eq $hdr['SCOPE'] -or (Get-Words ([string]$hdr['SCOPE'])).Count -lt 5) {
    Add-Fail 'C01' 'SCOPE must be a sentence naming the change and its tables (five words or more)'
}
if ($null -eq $hdr['REVIEWED'] -or -not (Test-Date ([string]$hdr['REVIEWED']))) {
    Add-Fail 'C01' 'REVIEWED must be an ISO date (YYYY-MM-DD)'
}
if ($null -eq $hdr['OWNER'] -or ([string]$hdr['OWNER']).Trim().Length -lt 2) {
    Add-Fail 'C01' 'OWNER must name a person'
}
if ($schema.Count -lt 1) {
    Add-Fail 'C01' 'the DDL file contains no CREATE TABLE statement'
}

# ---------------------------------------------------------------- C02 residue

$residue = '^(?i)(todo|tbd|tbc|fixme|xxx|n/a|na|unknown|placeholder|example|sample|\?+|_*example.*|<.*>)$'
foreach ($sec in $md) {
    foreach ($row in @($sec.Rows)) {
        foreach ($k in @($row.Keys)) {
            if ($k -eq '__line') { continue }
            $v = ([string]$row[$k]).Trim()
            if ($v -match $residue) {
                Add-Fail 'C02' ("L{0}: value for '{1}' is residue ('{2}')" -f $row['__line'], $k, $v)
            }
        }
    }
}

# ---------------------------------------------------------------- C03 sections

$sections = @(
    @{ Name = 'table inventory'; Sec = $recInv },
    @{ Name = 'column types'; Sec = $recCols },
    @{ Name = 'uniqueness'; Sec = $recUniq },
    @{ Name = 'queries'; Sec = $recQueries },
    @{ Name = 'indexes'; Sec = $recIndexes },
    @{ Name = 'relationships'; Sec = $recRels },
    @{ Name = 'denormalised values'; Sec = $recDenorm },
    @{ Name = 'invariants'; Sec = $recInvariants },
    @{ Name = 'findings'; Sec = $recFindings }
)
foreach ($s in $sections) {
    if ($null -eq $s.Sec) { Add-Fail 'C03' ("missing table: {0}" -f $s.Name) }
}

$invRows = @(Section-Rows $recInv)
$colRows = @(Section-Rows $recCols)
$uniqRows = @(Section-Rows $recUniq)
$queryRows = @(Section-Rows $recQueries)
$indexRows = @(Section-Rows $recIndexes)
$relRows = @(Section-Rows $recRels)
$denormRows = @(Section-Rows $recDenorm)
$invariantRows = @(Section-Rows $recInvariants)
$findingRows = @(Section-Rows $recFindings)

# ---------------------------------------------------------------- C04 table set

$ddlNames = @($schema.Keys | Sort-Object)
$invNames = @()
foreach ($r in $invRows) {
    $t = Norm-Name (Cell $r 'table')
    if ($t.Length -eq 0) { Add-Fail 'C04' ("L{0}: empty table name" -f $r['__line']); continue }
    if ($invNames -contains $t) { Add-Fail 'C04' ("L{0}: table '{1}' appears twice in the inventory" -f $r['__line'], $t) }
    $invNames += $t
}
foreach ($t in $invNames) {
    if (-not $schema.ContainsKey($t)) { Add-Fail 'C04' "inventory names '$t' but the DDL does not create it" }
}
foreach ($t in $ddlNames) {
    if ($invNames -notcontains $t) { Add-Fail 'C04' "the DDL creates '$t' but the inventory has no row for it" }
}

# ---------------------------------------------------------------- helpers over the record

$recordByKey = @{}
foreach ($r in $colRows) {
    $key = (Norm-Name (Cell $r 'table')) + '|' + ((Cell $r 'column').ToLowerInvariant())
    if ($recordByKey.ContainsKey($key)) { Add-Fail 'C07' ("L{0}: duplicate column row for {1}" -f $r['__line'], $key) }
    $recordByKey[$key] = $r
}

function Rec-Col($table, $column) {
    $key = $table.ToLowerInvariant() + '|' + $column.ToLowerInvariant()
    if ($script:recordByKey.ContainsKey($key)) { return $script:recordByKey[$key] }
    return $null
}

# ---------------------------------------------------------------- C05 primary keys

foreach ($tn in $ddlNames) {
    $tbl = $schema[$tn]
    $pk = @($tbl.PrimaryKey)
    if ($pk.Count -eq 0) {
        Add-Fail 'C05' "table '$tn' has no PRIMARY KEY in the DDL"
        continue
    }
    foreach ($c in $pk) {
        if (-not (Get-Column $tbl $c)) { Add-Fail 'C05' "table '$tn' primary key names '$c', which is not a column" }
    }
    $inv = $invRows | Where-Object { (Norm-Name (Cell $_ 'table')) -eq $tn } | Select-Object -First 1
    if ($null -ne $inv) {
        $recPk = @(Cell $inv 'pk' -split ',' | ForEach-Object { $_.Trim().Trim('`') } | Where-Object { $_ -ne '' })
        if (($recPk -join ',') -ne ($pk -join ',')) {
            Add-Fail 'C05' ("inventory pk for '{0}' is '{1}' but the DDL primary key is '{2}'" -f $tn, ($recPk -join ', '), ($pk -join ', '))
        }
    }
}

# ---------------------------------------------------------------- C06 key type

$keyTypes = @('bigint-identity', 'bigint-manual', 'composite', 'natural', 'uuid-v4', 'uuid-v7', 'ulid')
foreach ($r in $invRows) {
    $tn = Norm-Name (Cell $r 'table')
    if (-not $schema.ContainsKey($tn)) { continue }
    $tbl = $schema[$tn]
    $pkType = (Cell $r 'pk_type').ToLowerInvariant()
    $line = $r['__line']
    if ($keyTypes -notcontains $pkType) {
        Add-Fail 'C06' ("L{0}: pk_type '{1}' is not one of {2}" -f $line, (Cell $r 'pk_type'), ($keyTypes -join ', '))
        continue
    }
    if ($pkType -eq 'composite' -and @($tbl.PrimaryKey).Count -lt 2) {
        Add-Fail 'C06' ("L{0}: pk_type composite but the DDL primary key is one column" -f $line)
    }
    if ($pkType -ne 'composite' -and @($tbl.PrimaryKey).Count -gt 1) {
        Add-Fail 'C06' ("L{0}: composite primary key declared as '{1}'" -f $line, $pkType)
    }
    if ($pkType -ne 'bigint-identity' -and $pkType -ne 'bigint-manual' -and $pkType -ne 'composite') {
        $dev = Cell $r 'pk_deviation'
        if ($dev -eq '-' -or (Get-Words $dev).Count -lt 5) {
            Add-Fail 'C06' ("L{0}: pk_type '{1}' needs pk_deviation explaining the trade (five words or more)" -f $line, $pkType)
        }
    }
    $firstPk = @($tbl.PrimaryKey)[0]
    $col = Get-Column $tbl $firstPk
    if ($null -ne $col) {
        $family = ''
        $tnorm = Norm-Type $col.Type
        if ($tnorm -match '^BIGINT\b|^BIGSERIAL\b') { $family = 'bigint' }
        elseif ($tnorm -match '^(INT|INTEGER|MEDIUMINT|SMALLINT)\b') { $family = 'int' }
        elseif ($tnorm -match '^CHAR\(36\)|^BINARY\(16\)|^UUID') { $family = 'uuid' }
        elseif ($tnorm -match '^CHAR\(26\)') { $family = 'ulid' }
        if ($pkType -eq 'bigint-identity' -or $pkType -eq 'bigint-manual') {
            if ($family -ne 'bigint') { Add-Fail 'C06' ("table '{0}' is declared {1} but its primary key '{2}' is {3}" -f $tn, $pkType, $firstPk, $col.Type) }
        }
        if ($pkType -eq 'uuid-v4' -or $pkType -eq 'uuid-v7') {
            if ($family -ne 'uuid' -and $family -ne 'ulid') { Add-Fail 'C06' ("table '{0}' is declared {1} but its primary key '{2}' is {3}" -f $tn, $pkType, $firstPk, $col.Type) }
        }
        if ($pkType -eq 'ulid' -and $family -ne 'ulid') {
            Add-Fail 'C06' ("table '{0}' is declared ulid but its primary key '{1}' is {2} (expected CHAR(26) or BINARY(16))" -f $tn, $firstPk, $col.Type)
        }
    }
}

# ---------------------------------------------------------------- C07 column coverage and type parity

$ddlColCount = 0
foreach ($tn in $ddlNames) {
    $tbl = $schema[$tn]
    foreach ($col in @($tbl.Columns)) {
        $ddlColCount++
        $rec = Rec-Col $tn $col.Name
        if ($null -eq $rec) {
            Add-Fail 'C07' ("column '{0}.{1}' ({2}) has no row in the column table" -f $tn, $col.Name, $col.Type)
            continue
        }
        $recType = Norm-Type (Cell $rec 'type')
        if ($recType -ne $col.Type) {
            Add-Fail 'C07' ("L{0}: {1}.{2} is {3} in the DDL but {4} in the record" -f $rec['__line'], $tn, $col.Name, $col.Type, (Cell $rec 'type'))
        }
    }
}
foreach ($r in $colRows) {
    $tn = Norm-Name (Cell $r 'table')
    $cn = (Cell $r 'column')
    if ($cn.Length -eq 0) { Add-Fail 'C07' ("L{0}: empty column name" -f $r['__line']); continue }
    if (-not $schema.ContainsKey($tn)) { continue }
    if ($null -eq (Get-Column $schema[$tn] $cn)) {
        Add-Fail 'C07' ("L{0}: record describes {1}.{2}, which the DDL does not create" -f $r['__line'], $tn, $cn)
    }
}

# ---------------------------------------------------------------- C08 nullability

foreach ($tn in $ddlNames) {
    $tbl = $schema[$tn]
    foreach ($col in @($tbl.Columns)) {
        $rec = Rec-Col $tn $col.Name
        if ($null -eq $rec) { continue }
        $v = (Cell $rec 'null').ToUpperInvariant()
        if ($v -ne 'NOT NULL' -and $v -ne 'NULL') {
            Add-Fail 'C08' ("L{0}: {1}.{2} null cell must be NOT NULL or NULL (got '{3}')" -f $rec['__line'], $tn, $col.Name, (Cell $rec 'null'))
            continue
        }
        if ($v -eq 'NULL' -and -not $col.Nullable) {
            Add-Fail 'C08' ("L{0}: {1}.{2} is NOT NULL in the DDL but NULL in the record" -f $rec['__line'], $tn, $col.Name)
        }
        if ($v -eq 'NOT NULL' -and $col.Nullable) {
            Add-Fail 'C08' ("L{0}: {1}.{2} is nullable in the DDL but NOT NULL in the record" -f $rec['__line'], $tn, $col.Name)
        }
    }
}

# ---------------------------------------------------------------- C09 money

$moneyRx = '(?i)(^|_)(amount|price|total|subtotal|balance|cost|fee|tax|discount|payment|refund|payout|salary|commission|charge)($|_)'
foreach ($tn in $ddlNames) {
    $tbl = $schema[$tn]
    $hasCurrency = $false
    foreach ($col in @($tbl.Columns)) {
        if ($col.Name -match '(?i)^currency(_code|_id)?$') { $hasCurrency = $true }
    }
    foreach ($col in @($tbl.Columns)) {
        if ($col.Name -notmatch $moneyRx) { continue }
        $rec = Rec-Col $tn $col.Name
        $why = ''
        if ($null -ne $rec) { $why = Cell $rec 'why' }
        $type = Norm-Type $col.Type
        if ($type -match '^(FLOAT|DOUBLE|REAL)\b') {
            Add-Fail 'C09' ("{0}.{1} is {2}: floating point money is a wrong balance (0.1 + 0.2 != 0.3)" -f $tn, $col.Name, $col.Type)
        }
        elseif ($type -match '^(VAR)?CHAR|TEXT|BLOB') {
            Add-Fail 'C09' ("{0}.{1} stores money as {2}; use DECIMAL/NUMERIC (or BIGINT minor units with a stated exponent)" -f $tn, $col.Name, $col.Type)
        }
        elseif ($type -match '^(BIGINT|INT|INTEGER|MEDIUMINT|SMALLINT|TINYINT)\b') {
            if ($why -notmatch '(?i)minor unit|cents|no decimals') {
                Add-Fail 'C09' ("{0}.{1} is integer money; the why must state the minor-unit exponent" -f $tn, $col.Name)
            }
        }
        elseif ($type -notmatch '^(DECIMAL|NUMERIC)') {
            Add-Fail 'C09' ("{0}.{1} is {2}; money must be fixed-precision decimal or integer minor units" -f $tn, $col.Name, $col.Type)
        }
        if (-not $hasCurrency -and $why -notmatch '(?i)currency') {
            Add-Fail 'C09' ("table '{0}' has money column '{1}' with no currency column; the why must state the currency decision (e.g. single-currency EUR)" -f $tn, $col.Name)
        }
    }
}

# ---------------------------------------------------------------- C10 text bounds and time semantics

foreach ($tn in $ddlNames) {
    $tbl = $schema[$tn]
    foreach ($col in @($tbl.Columns)) {
        $type = Norm-Type $col.Type
        $rec = Rec-Col $tn $col.Name
        if ($null -eq $rec) { continue }
        $line = $rec['__line']
        if ($type -match '^(N)?(VAR)?CHAR(ACTER VARYING)?\((\d+)\)$') {
            $declared = [int]$Matches[4]
            $boundRaw = (Cell $rec 'bound').Replace(',', '')
            $bound = 0
            if (-not [int]::TryParse($boundRaw, [ref]$bound)) {
                Add-Fail 'C10' ("L{0}: {1}.{2} is {3} and needs a numeric bound (measured or specified), got '{4}'" -f $line, $tn, $col.Name, $col.Type, (Cell $rec 'bound'))
                continue
            }
            if ($bound -gt $declared) {
                Add-Fail 'C10' ("L{0}: {1}.{2} bound {3} exceeds the declared length {4}" -f $line, $tn, $col.Name, $bound, $declared)
            }
            if ($declared -eq 255 -and $bound -ge 255) {
                Add-Fail 'C10' ("L{0}: {1}.{2} is VARCHAR(255) with bound 255 -- the default length is not a decision" -f $line, $tn, $col.Name)
            }
            $src = Cell $rec 'bound_src'
            if ($src -notmatch '^(spec|validation|observed):\S') {
                Add-Fail 'C10' ("L{0}: {1}.{2} bound_src must be spec:<path>, validation:<rule> or observed:<n> (got '{3}')" -f $line, $tn, $col.Name, $src)
            }
        }
        elseif ($type -match '^(TINY|MEDIUM|LONG)?TEXT$') {
            $src = Cell $rec 'bound_src'
            if ($src -notmatch '^(spec|validation|observed):\S') {
                Add-Fail 'C10' ("L{0}: {1}.{2} is unbounded text; the bound_src must name the cap that keeps it honest" -f $line, $tn, $col.Name)
            }
        }
        if ($type -match '^(TIMESTAMP|DATETIME|TIMESTAMPTZ)\b') {
            if ((Cell $rec 'why') -notmatch '(?i)\butc\b|timestamptz') {
                Add-Fail 'C10' ("L{0}: {1}.{2} is {3} and the why does not state UTC; a local-time write is a defect once a year" -f $line, $tn, $col.Name, $col.Type)
            }
        }
    }
}

# ---------------------------------------------------------------- C11 status / enum

$statusRx = '(?i)(^|_)(status|state|type|kind)$'
foreach ($tn in $ddlNames) {
    $tbl = $schema[$tn]
    $checksBlob = (@($tbl.Checks) -join ' ')
    foreach ($col in @($tbl.Columns)) {
        if ($col.Name -notmatch $statusRx) { continue }
        $type = Norm-Type $col.Type
        $hasFk = $false
        foreach ($fk in @($tbl.FKs)) { if (@($fk.Columns) -contains $col.Name) { $hasFk = $true } }
        $hasCheck = $false
        if ($checksBlob -match ('(?i)\b' + [regex]::Escape($col.Name) + '\b') -and $checksBlob -match '(?i)\bIN\s*\(') { $hasCheck = $true }
        if ($type -match '^(BOOLEAN|BOOL|TINYINT\(1\)|BIT\(1\))$') {
            Add-Fail 'C11' ("{0}.{1} is {2}: a two-valued column cannot carry a lifecycle; use ENUM, CHECK or a lookup FK" -f $tn, $col.Name, $col.Type)
        }
        elseif ($type -match '^ENUM\(') {
            $inner = $type.Substring(5, $type.Length - 6)
            $vals = @($inner -split ',' | Where-Object { $_.Trim() -ne '' })
            if ($vals.Count -lt 2) { Add-Fail 'C11' ("{0}.{1} is an ENUM with fewer than two values" -f $tn, $col.Name) }
        }
        elseif ($type -match '^(TINYINT|SMALLINT|MEDIUMINT|INT|INTEGER|BIGINT)\b' -or $type -match '^(N)?(VAR)?CHAR\b') {
            if (-not $hasCheck -and -not $hasFk) {
                Add-Fail 'C11' ("{0}.{1} is {2} with no CHECK ... IN (...) and no lookup foreign key; the database does not constrain the state set" -f $tn, $col.Name, $col.Type)
            }
        }
        else {
            Add-Fail 'C11' ("{0}.{1} is {2}: status must be ENUM, CHECK-constrained or a lookup FK" -f $tn, $col.Name, $col.Type)
        }
    }
}

foreach ($r in $invariantRows) {
    $tn = Norm-Name (Cell $r 'table')
    $line = $r['__line']
    if (-not $schema.ContainsKey($tn)) { Add-Fail 'C11' ("L{0}: invariant row names table '{1}', which the DDL does not create" -f $line, (Cell $r 'table')); continue }
    $frag = (Cell $r 'ddl_fragment')
    $fragNorm = (($frag.Trim('`') -replace '\s', '')).ToLowerInvariant()
    $ddlNorm = (($ddlText -replace '\s', '')).ToLowerInvariant()
    if ($fragNorm.Length -lt 10 -or -not $ddlNorm.Contains($fragNorm)) {
        Add-Fail 'C11' ("L{0}: invariant '{1}' cites '{2}', which does not appear in the DDL" -f $line, (Cell $r 'invariant'), $frag)
    }
}

# ---------------------------------------------------------------- C12 booleans

foreach ($tn in $ddlNames) {
    $tbl = $schema[$tn]
    foreach ($col in @($tbl.Columns)) {
        $type = Norm-Type $col.Type
        if ($type -notmatch '^(BOOLEAN|BOOL|TINYINT\(1\)|BIT\(1\))$') { continue }
        if ($col.Name -match $statusRx) { continue }
        if ($col.Nullable) {
            Add-Fail 'C12' ("{0}.{1} is a nullable bool: three-valued flags produce rows nobody can classify; make it NOT NULL with a default" -f $tn, $col.Name)
        }
        if ($col.Name -notmatch '^(is|has|can|allow|enabled|active|verified|published|deleted)_?') {
            Add-Note ("C12 note: bool '{0}.{1}' does not use an is_/has_/can_ name" -f $tn, $col.Name)
        }
    }
}

# ---------------------------------------------------------------- C13 uniqueness declarations

$ddlUniqueSets = @{}
foreach ($tn in $ddlNames) {
    foreach ($u in @($schema[$tn].Unique)) {
        $set = Col-Set $u.Columns
        if (-not $ddlUniqueSets.ContainsKey($tn)) { $ddlUniqueSets[$tn] = @{} }
        $ddlUniqueSets[$tn][$set] = $u
    }
}
$recUniqueSets = @{}
foreach ($r in $uniqRows) {
    $tn = Norm-Name (Cell $r 'table')
    $cols = @((Cell $r 'columns') -split ',' | ForEach-Object { $_.Trim().Trim('`') } | Where-Object { $_ -ne '' })
    $set = Col-Set $cols
    $kind = (Cell $r 'kind').ToLowerInvariant()
    $line = $r['__line']
    if ($kind -ne 'unique' -and $kind -ne 'not-unique-by-design') {
        Add-Fail 'C13' ("L{0}: kind must be unique or not-unique-by-design (got '{1}')" -f $line, (Cell $r 'kind'))
        continue
    }
    if ($recUniqueSets.ContainsKey($tn) -and $recUniqueSets[$tn].ContainsKey($set)) {
        Add-Fail 'C13' ("L{0}: duplicate uniqueness row {1}({2})" -f $line, $tn, (Cell $r 'columns'))
    }
    if (-not $recUniqueSets.ContainsKey($tn)) { $recUniqueSets[$tn] = @{} }
    $recUniqueSets[$tn][$set] = $r
    if ($kind -eq 'unique') {
        if (-not $schema.ContainsKey($tn)) { continue }
        if (-not $ddlUniqueSets.ContainsKey($tn) -or -not $ddlUniqueSets[$tn].ContainsKey($set)) {
            Add-Fail 'C13' ("L{0}: record declares {1}({2}) unique but the DDL has no UNIQUE with that column set" -f $line, $tn, (Cell $r 'columns'))
        }
    }
}
foreach ($tn in $ddlNames) {
    foreach ($u in @($schema[$tn].Unique)) {
        $set = Col-Set $u.Columns
        if (-not $recUniqueSets.ContainsKey($tn) -or -not $recUniqueSets[$tn].ContainsKey($set)) {
            Add-Fail 'C13' ("unique index '{0}' on '{1}' ({2}) has no row in the uniqueness table" -f $u.Name, $tn, ($u.Columns -join ', '))
        }
    }
}

# ---------------------------------------------------------------- C14 unique keys vs NULL and soft delete

$deletedMarkerRx = '(?i)^(deleted_at|deleted_on|removed_at|archived_at)$'
$discriminatorRx = '(?i)^(deleted_key|live_key|deleted_seq|live_flag|deleted_flag|live_value)$'
foreach ($tn in $ddlNames) {
    $tbl = $schema[$tn]
    $hasMarkerCol = $false
    foreach ($c in @($tbl.Columns)) { if ($c.Name -match $deletedMarkerRx) { $hasMarkerCol = $true } }
    foreach ($u in @($tbl.Unique)) {
        $set = Col-Set $u.Columns
        $nullableCols = @()
        $markerInKey = $false
        $markerNullable = $false
        $hasDiscriminator = $false
        foreach ($cname in @($u.Columns)) {
            if ($cname -match $discriminatorRx) { $hasDiscriminator = $true }
            $col = Get-Column $tbl $cname
            if ($null -eq $col) { continue }
            if ($col.Nullable) { $nullableCols += $cname }
            if ($cname -match $deletedMarkerRx) {
                $markerInKey = $true
                if ($col.Nullable) { $markerNullable = $true }
            }
        }
        if ($markerNullable -and -not $u.Partial) {
            Add-Fail 'C14' ("unique '{0}' on {1} includes the nullable soft-delete marker '{2}': NULLs are distinct to a unique index, so live duplicates are allowed. Use a NOT NULL discriminator (0 live, row id deleted) or a PostgreSQL partial unique index (WHERE{3})" -f $u.Name, $tn, (($u.Columns | Where-Object { $_ -match $deletedMarkerRx }) -join ', '), ' deleted_at IS NULL')
            continue
        }
        if ($hasMarkerCol -and -not $hasDiscriminator -and -not $markerInKey -and -not $u.Partial) {
            $recU = $null
            if ($recUniqueSets.ContainsKey($tn) -and $recUniqueSets[$tn].ContainsKey($set)) { $recU = $recUniqueSets[$tn][$set] }
            $why = ''
            if ($null -ne $recU) { $why = Cell $recU 'why' }
            if ($why -notmatch '(?i)soft|partial|deleted|discriminator|sentinel') {
                Add-Fail 'C14' ("unique '{0}' on {1} sits on a soft-deleted table but says nothing about re-creation; the why must state the soft-delete policy" -f $u.Name, $tn)
            }
        }
        if ($nullableCols.Count -gt 0 -and -not $markerNullable) {
            $recU = $null
            if ($recUniqueSets.ContainsKey($tn) -and $recUniqueSets[$tn].ContainsKey($set)) { $recU = $recUniqueSets[$tn][$set] }
            $why = ''
            if ($null -ne $recU) { $why = Cell $recU 'why' }
            if ($why -notmatch '(?i)\bnull') {
                Add-Fail 'C14' ("unique '{0}' on {1} includes nullable column(s) {2}; the why must say how NULL rows are constrained" -f $u.Name, $tn, ($nullableCols -join ', '))
            }
        }
    }
}

# ---------------------------------------------------------------- C15 business uniqueness heuristic

$identRx = '(?i)^(email|username|handle|sku|external_id|idempotency_key|slug)$'
foreach ($tn in $ddlNames) {
    $tbl = $schema[$tn]
    foreach ($col in @($tbl.Columns)) {
        if ($col.Name -notmatch $identRx) { continue }
        $isFk = $false
        foreach ($fk in @($tbl.FKs)) { if (@($fk.Columns) -contains $col.Name) { $isFk = $true } }
        if ($isFk) { continue }
        $covered = $false
        foreach ($u in @($tbl.Unique)) { if (Test-IndexHasColumn $u $col.Name) { $covered = $true } }
        if ($covered) { continue }
        $exempt = $false
        foreach ($r in $uniqRows) {
            if ((Norm-Name (Cell $r 'table')) -ne $tn) { continue }
            if ((Cell $r 'kind').ToLowerInvariant() -ne 'not-unique-by-design') { continue }
            $cols = @((Cell $r 'columns') -split ',' | ForEach-Object { $_.Trim().ToLowerInvariant() })
            if ($cols -contains $col.Name.ToLowerInvariant() -and (Get-Words (Cell $r 'why')).Count -ge 4) { $exempt = $true }
        }
        if (-not $exempt) {
            Add-Fail 'C15' ("{0}.{1} looks like a business identifier with no UNIQUE constraint; add one or a not-unique-by-design row with the dedupe policy" -f $tn, $col.Name)
        }
    }
}

# ---------------------------------------------------------------- C16 relationships

$ddlFks = @{}
foreach ($tn in $ddlNames) {
    foreach ($fk in @($schema[$tn].FKs)) {
        foreach ($c in @($fk.Columns)) { $ddlFks[($tn + '|' + $c.ToLowerInvariant())] = $fk }
    }
}
$recRel = @{}
foreach ($r in $relRows) {
    $key = (Norm-Name (Cell $r 'table')) + '|' + ((Cell $r 'column').ToLowerInvariant())
    if ($recRel.ContainsKey($key)) { Add-Fail 'C16' ("L{0}: duplicate relationship row for {1}" -f $r['__line'], $key) }
    $recRel[$key] = $r
}
foreach ($key in @($ddlFks.Keys)) {
    $fk = $ddlFks[$key]
    $parts = $key -split '\|'
    $tn = $parts[0]
    $cn = $parts[1]
    if (-not $recRel.ContainsKey($key)) {
        Add-Fail 'C16' ("{0}.{1} has a foreign key in the DDL but no relationship row" -f $tn, $cn)
        continue
    }
    $r = $recRel[$key]
    $want = ($fk.RefTable + '(' + (@($fk.RefCols) -join ',') + ')')
    $got = ((Cell $r 'references') -replace '\s+', '').ToLowerInvariant()
    if ($got -ne $want) {
        Add-Fail 'C16' ("L{0}: {1}.{2} references '{3}' but the DDL foreign key points at {4}" -f $r['__line'], $tn, $cn, (Cell $r 'references'), $want)
    }
    $od = (Cell $r 'on_delete').ToUpperInvariant()
    if ($od -ne 'RESTRICT' -and $od -ne 'CASCADE' -and $od -ne 'SET NULL' -and $od -ne 'NO ACTION') {
        Add-Fail 'C16' ("L{0}: on_delete must be RESTRICT, CASCADE, SET NULL or NO ACTION (got '{1}')" -f $r['__line'], (Cell $r 'on_delete'))
    }
    elseif ($fk.OnDelete -ne '' -and $od -ne $fk.OnDelete) {
        Add-Fail 'C16' ("L{0}: on_delete '{1}' does not match the DDL '{2}'" -f $r['__line'], $od, $fk.OnDelete)
    }
    $col = Get-Column $schema[$tn] $cn
    if ($null -ne $col -and $col.Nullable) {
        if ((Get-Words (Cell $r 'null_why')).Count -lt 3 -or (Cell $r 'null_why') -eq '-') {
            Add-Fail 'C16' ("L{0}: {1}.{2} is a nullable foreign key; null_why must say what a NULL means" -f $r['__line'], $tn, $cn)
        }
    }
}
foreach ($key in @($recRel.Keys)) {
    $r = $recRel[$key]
    $parts = $key -split '\|'
    $tn = $parts[0]
    $cn = $parts[1]
    if (-not $schema.ContainsKey($tn)) { Add-Fail 'C16' ("L{0}: relationship row names table '{1}', which the DDL does not create" -f $r['__line'], $tn); continue }
    if ($null -eq (Get-Column $schema[$tn] $cn)) { Add-Fail 'C16' ("L{0}: relationship row names {1}.{2}, which the DDL does not create" -f $r['__line'], $tn, $cn); continue }
    $ref = (Cell $r 'references')
    if ($ref.Length -eq 0) { Add-Fail 'C16' ("L{0}: {1}.{2} has an empty references cell" -f $r['__line'], $tn, $cn); continue }
    if ($ref -match '^[A-Za-z_][\w.]*\s*\(\s*[A-Za-z_][\w]*\s*\)$') {
        if (-not $ddlFks.ContainsKey($key)) {
            Add-Fail 'C16' ("L{0}: record claims {1}.{2} references {3} but the DDL creates no foreign key" -f $r['__line'], $tn, $cn, $ref)
        }
        continue
    }
    if ($ref.ToLowerInvariant() -eq 'none' -or $ref.ToLowerInvariant().StartsWith('external:')) {
        $why = Cell $r 'why_db'
        if ((Get-Words $why).Count -lt 4 -or $why -match '(?i)^(performance|for performance|speed|legacy|orm|no foreign key|the app)') {
            Add-Fail 'C16' ("L{0}: {1}.{2} has no foreign key and why_db does not name a real integrity mechanism (got '{3}')" -f $r['__line'], $tn, $cn, $why)
        }
        continue
    }
    if ($ref.Length -gt 0) {
        Add-Fail 'C16' ("L{0}: references '{1}' is not table(column), external:<system> or none" -f $r['__line'], $ref)
    }
}
foreach ($tn in $ddlNames) {
    $tbl = $schema[$tn]
    foreach ($col in @($tbl.Columns)) {
        if ($col.Name -notmatch '_id$') { continue }
        if (@($tbl.PrimaryKey) -contains $col.Name) { continue }
        $key = $tn + '|' + $col.Name.ToLowerInvariant()
        if (-not $recRel.ContainsKey($key)) {
            Add-Fail 'C16' ("{0}.{1} is a *_id with no relationship row: name the foreign key or the mechanism that replaces it" -f $tn, $col.Name)
        }
    }
}

# ---------------------------------------------------------------- C17 index to query

$queryById = @{}
foreach ($q in $queryRows) {
    $id = (Cell $q 'id').ToUpperInvariant()
    $line = $q['__line']
    if ($id -notmatch '^Q\d+$') { Add-Fail 'C17' ("L{0}: query id '{1}' must be Q<number>" -f $line, (Cell $q 'id')); continue }
    if ($queryById.ContainsKey($id)) { Add-Fail 'C17' ("L{0}: duplicate query id {1}" -f $line, $id) }
    $queryById[$id] = $q
    $sql = Cell $q 'sql'
    if ($sql.Length -lt 20 -or $sql -notmatch '(?i)\b(select|update|insert|delete)\b') {
        Add-Fail 'C17' ("L{0}: {1}.sql is not a query" -f $line, $id)
    }
    $freq = Cell $q 'freq'
    if ($freq -notmatch '^\d+(\.\d+)?\s*(/s|/sec|/min|/hour|/day)$') {
        Add-Fail 'C17' ("L{0}: {1}.freq must be a rate such as 120/min (got '{2}')" -f $line, $id, $freq)
    }
    $qTable = Norm-Name (Cell $q 'table')
    if (-not $schema.ContainsKey($qTable)) { Add-Fail 'C17' ("L{0}: query {1} names table '{2}', which the DDL does not create" -f $line, $id, (Cell $q 'table')) }
    $plan = Cell $q 'plan'
    if ($plan -notmatch '^(?i)(eq_ref|ref|range|index_merge|const|system|index|ALL|pk|seq scan|index scan|index only scan|bitmap heap scan|bitmap index scan|tid scan)\b') {
        Add-Fail 'C17' ("L{0}: {1}.plan must start with an access type (eq_ref, ref, range, const, index, ALL, pk:, seq scan, index scan) (got '{2}')" -f $line, $id, $plan)
    }
    if ($plan -match '^(?i)(ALL|seq scan)\b' -and $plan -notmatch '(?i)\(accepted:\s*[^)]{12,}\)') {
        Add-Fail 'C17' ("L{0}: {1} is a full scan; either add the index or write (accepted: <why>) in the plan" -f $line, $id)
    }
}

$registeredIndexes = @{}
foreach ($r in $indexRows) {
    $line = $r['__line']
    $iname = (Cell $r 'index')
    $tn = Norm-Name (Cell $r 'table')
    if (-not $schema.ContainsKey($tn)) { Add-Fail 'C17' ("L{0}: index row names table '{1}', which the DDL does not create" -f $line, (Cell $r 'table')); continue }
    $idx = Get-NamedIndex $schema[$tn] $iname
    if ($null -eq $idx) { Add-Fail 'C17' ("L{0}: index '{1}' does not exist on {2}" -f $line, $iname, $tn); continue }
    if ($registeredIndexes.ContainsKey(($tn + '|' + $iname.ToLowerInvariant()))) { Add-Fail 'C17' ("L{0}: duplicate index row for {1}" -f $line, $iname) }
    $registeredIndexes[($tn + '|' + $iname.ToLowerInvariant())] = $r
    $recCols = @((Cell $r 'columns') -split ',' | ForEach-Object { $_.Trim().Trim('`') } | Where-Object { $_ -ne '' })
    if ((Col-Set $recCols) -ne (Col-Set @($idx.Columns))) {
        Add-Fail 'C17' ("L{0}: index '{1}' columns are '{2}' in the record but '{3}' in the DDL" -f $line, $iname, ($recCols -join ', '), (@($idx.Columns) -join ', '))
    }
    $cardRaw = (Cell $r 'card').Replace(',', '')
    $card = 0
    if (-not [int]::TryParse($cardRaw, [ref]$card) -or $card -lt 1) {
        Add-Fail 'C17' ("L{0}: index '{1}' card must be a positive integer (got '{2}')" -f $line, $iname, (Cell $r 'card'))
    }
    $plan = Cell $r 'plan'
    if ($plan -notmatch '^(?i)(eq_ref|ref|range|index_merge|const|system|index|ALL|seq scan|index scan|index only scan|bitmap heap scan|bitmap index scan|tid scan)\b') {
        Add-Fail 'C17' ("L{0}: index '{1}' plan must start with an access type (got '{2}')" -f $line, $iname, $plan)
    }
    if ($plan -notmatch '(?i)rows=\d+') {
        Add-Fail 'C17' ("L{0}: index '{1}' plan must carry rows=<n> from the plan that was run (got '{2}')" -f $line, $iname, $plan)
    }
    $qid = (Cell $r 'query').ToUpperInvariant()
    if ($qid -eq 'PK') {
        Add-Note ("C17 note: index '{0}' is listed as served by the primary key" -f $iname)
    }
    elseif (-not $queryById.ContainsKey($qid)) {
        Add-Fail 'C17' ("L{0}: index '{1}' names query '{2}', which is not in the query register" -f $line, $iname, (Cell $r 'query'))
    }
    else {
        $sql = Cell $queryById[$qid] 'sql'
        $needle = $tn
        if ($sql.ToLowerInvariant() -notmatch ('[^a-z0-9_]' + [regex]::Escape($needle) + '[^a-z0-9_]')) {
            Add-Fail 'C17' ("L{0}: index '{1}' claims {2} but that SQL never names table '{3}'" -f $line, $iname, $qid, $tn)
        }
    }
}
foreach ($tn in $ddlNames) {
    $tbl = $schema[$tn]
    foreach ($i in @(Get-AllIndexes $tbl)) {
        $key = $tn + '|' + $i.Name.ToLowerInvariant()
        if (-not $registeredIndexes.ContainsKey($key)) {
            Add-Fail 'C17' ("index '{0}' on '{1}' ({2}) has no row in the index register" -f $i.Name, $tn, (@($i.Columns) -join ', '))
        }
    }
}
foreach ($qid in @($queryById.Keys)) {
    $q = $queryById[$qid]
    $plan = Cell $q 'plan'
    $cited = $false
    foreach ($r in $indexRows) { if ((Cell $r 'query').ToUpperInvariant() -eq $qid) { $cited = $true } }
    if (-not $cited -and $plan -notmatch '^(?i)pk:' -and $plan -notmatch '(?i)\(accepted:\s*[^)]{12,}\)') {
        Add-Fail 'C17' ("query {0} is served by no index in the register and its plan carries no accepted note" -f $qid)
    }
}

# ---------------------------------------------------------------- C18 index cost

foreach ($r in $indexRows) {
    $tn = Norm-Name (Cell $r 'table')
    if (-not $schema.ContainsKey($tn)) { continue }
    $iname = (Cell $r 'index')
    $idx = Get-NamedIndex $schema[$tn] $iname
    if ($null -eq $idx) { continue }
    $cardRaw = (Cell $r 'card').Replace(',', '')
    $card = 0
    if ([int]::TryParse($cardRaw, [ref]$card) -and $card -le 2) {
        $plan = Cell $r 'plan'
        if ($plan -notmatch '(?i)\(accepted:\s*[^)]{12,}\)') {
            Add-Fail 'C18' ("index '{0}' has card {1}: the optimiser reads the table instead; drop it or write (accepted: <why>) in the plan" -f $iname, $card)
        }
    }
}
foreach ($tn in $ddlNames) {
    $tbl = $schema[$tn]
    $all = @(Get-AllIndexes $tbl)
    $bySet = @{}
    foreach ($i in $all) {
        $set = Col-Set @($i.Columns)
        if ($bySet.ContainsKey($set)) {
            Add-Fail 'C18' ("table '{0}' has two indexes on the same columns ({1}): one is redundant" -f $tn, (@($i.Columns) -join ', '))
        }
        $bySet[$set] = $i
    }
    foreach ($a in $all) {
        if ($a.Unique) { continue }
        if ($a.Name.ToLowerInvariant() -eq 'primary') { continue }
        foreach ($b in $all) {
            if ([object]::ReferenceEquals($a, $b)) { continue }
            $ac = @($a.Columns)
            $bc = @($b.Columns)
            if ($ac.Count -ge $bc.Count) { continue }
            $isPrefix = $true
            for ($k = 0; $k -lt $ac.Count; $k++) {
                if ($ac[$k].ToLowerInvariant() -ne $bc[$k].ToLowerInvariant()) { $isPrefix = $false; break }
            }
            if ($isPrefix) {
                Add-Fail 'C18' ("index '{0}' ({1}) is a left prefix of '{2}' ({3}) on '{4}': the longer index serves every query the shorter one can" -f $a.Name, ($ac -join ', '), $b.Name, ($bc -join ', '), $tn)
                break
            }
        }
    }
}

# ---------------------------------------------------------------- C19 denormalised values

$denormRx = '(?i)(_count|_total|_sum|_balance|_avg|_cached|_cache)$|^(count|sum|balance)_'
$recDenormKeys = @{}
foreach ($r in $denormRows) {
    $tn = Norm-Name (Cell $r 'table')
    $cn = (Cell $r 'column').ToLowerInvariant()
    $line = $r['__line']
    $recDenormKeys[($tn + '|' + $cn)] = $r
    if (-not $schema.ContainsKey($tn)) { Add-Fail 'C19' ("L{0}: denormalised row names table '{1}', which the DDL does not create" -f $line, (Cell $r 'table')); continue }
    if ($null -eq (Get-Column $schema[$tn] $cn)) { Add-Fail 'C19' ("L{0}: denormalised row names column '{1}', which {2} does not have" -f $line, (Cell $r 'column'), $tn); continue }
    $src = (Cell $r 'source')
    if ($src -notmatch '^[A-Za-z_][\w]*\.[A-Za-z_][\w]*$') {
        Add-Fail 'C19' ("L{0}: source '{1}' must be table.column" -f $line, $src)
    }
    else {
        $parts = $src -split '\.'
        $st = $parts[0].ToLowerInvariant()
        $sc = $parts[1]
        if (-not $schema.ContainsKey($st)) { Add-Fail 'C19' ("L{0}: source table '{1}' is not in the scoped DDL" -f $line, $parts[0]) }
        elseif ($null -eq (Get-Column $schema[$st] $sc)) { Add-Fail 'C19' ("L{0}: source column '{1}' does not exist" -f $line, $src) }
    }
    $maint = (Cell $r 'maintained_by')
    if ($maint -notmatch '^(path|trigger|job|transaction):\S{3,}') {
        Add-Fail 'C19' ("L{0}: maintained_by '{1}' must name the writer as path:, trigger:, job: or transaction:" -f $line, $maint)
    }
}
foreach ($tn in $ddlNames) {
    foreach ($col in @($schema[$tn].Columns)) {
        if ($col.Name -notmatch $denormRx) { continue }
        if (-not $recDenormKeys.ContainsKey(($tn + '|' + $col.Name.ToLowerInvariant()))) {
            Add-Fail 'C19' ("{0}.{1} is a stored copy (denormalised) with no row: name the source of truth and the writer" -f $tn, $col.Name)
        }
    }
}

# ---------------------------------------------------------------- C20 growth and overflow

function Convert-Rows([string]$v) {
    $s = $v.Trim().ToLowerInvariant().Replace(',', '').Replace('_', '')
    if ($s -match '^(\d+(?:\.\d+)?)([kmb])?$') {
        $n = [double]$Matches[1]
        if ($Matches[2] -eq 'k') { $n = $n * 1000 }
        elseif ($Matches[2] -eq 'm') { $n = $n * 1000000 }
        elseif ($Matches[2] -eq 'b') { $n = $n * 1000000000 }
        return [long]$n
    }
    return $null
}

foreach ($r in $invRows) {
    $tn = Norm-Name (Cell $r 'table')
    $line = $r['__line']
    if (-not $schema.ContainsKey($tn)) { continue }
    $now = Convert-Rows (Cell $r 'rows_now')
    $future = Convert-Rows (Cell $r 'rows_36mo')
    if ($null -eq $now) { Add-Fail 'C20' ("L{0}: {1}.rows_now must be a number (k/m/b suffixes allowed)" -f $line, $tn) }
    if ($null -eq $future) { Add-Fail 'C20' ("L{0}: {1}.rows_36mo must be a number" -f $line, $tn) }
    $basis = (Cell $r 'rows_basis').ToLowerInvariant()
    if ($basis -notmatch '^(observed|owner-estimate)$|^model:\S{3,}') {
        Add-Fail 'C20' ("L{0}: {1}.rows_basis must be observed, owner-estimate or model:<assumption>" -f $line, $tn)
    }
    if ($null -ne $now -and $null -ne $future -and $future -lt $now) {
        Add-Fail 'C20' ("L{0}: {1}.rows_36mo is below rows_now" -f $line, $tn)
    }
    $breakRaw = (Cell $r 'break_at').ToLowerInvariant()
    $breakAt = $null
    if ($breakRaw -ne 'never') {
        $breakAt = Convert-Rows $breakRaw
        if ($null -eq $breakAt) { Add-Fail 'C20' ("L{0}: {1}.break_at must be a number or 'never'" -f $line, $tn) }
    }
    $response = (Cell $r 'response').ToLowerInvariant()
    if ($response -ne 'none' -and $response -notmatch '^(index|partition|archive|shard|summarise):\S+') {
        Add-Fail 'C20' ("L{0}: {1}.response must be none, index:<name>, partition:<columns>, archive:<rule>, shard:<key> or summarise:<rule>" -f $line, $tn)
    }
    if ($null -ne $future -and $null -ne $breakAt) {
        if ($breakAt -le $now) { Add-Fail 'C20' ("L{0}: {1}.break_at is at or below rows_now: the design is already at its breaking point" -f $line, $tn) }
        if ($future -ge $breakAt -and $response -eq 'none') {
            Add-Fail 'C20' ("L{0}: {1} is projected to reach its breaking point ({2}) before 36 months but response is none" -f $line, $tn, (Cell $r 'break_at'))
        }
    }
    if ($null -ne $future -and $future -gt 2147483647) {
        foreach ($col in @($schema[$tn].Columns)) {
            $t = Norm-Type $col.Type
            if ($t -match '^(INT|INTEGER|MEDIUMINT|SMALLINT)(\b|\()' -or $t -match '^SERIAL\b') {
                Add-Fail 'C20' ("table '{0}' is projected at {1} rows and column '{2}' is {3}: the signed INT ceiling is 2,147,483,647" -f $tn, $future, $col.Name, $col.Type)
            }
        }
    }
}

# ---------------------------------------------------------------- C21 charset

if ($ddlText -match '(?i)(character\s+set|charset)\s*=?\s*utf8(?![\w])' -or $ddlText -match '(?i)\butf8_') {
    Add-Fail 'C21' 'the DDL declares the 3-byte utf8 alias; use utf8mb4 (MySQL) so 4-byte characters survive'
}

# ---------------------------------------------------------------- C22 verdict and findings

$failingIds = @($script:Fail.Keys | Where-Object { $_ -ne 'C22' } | Sort-Object)
$verdict = ''
if ($null -ne $hdr['VERDICT']) { $verdict = ([string]$hdr['VERDICT']).Trim().ToUpperInvariant() }
if (@('ACCEPT', 'REVISE', 'REJECT') -notcontains $verdict) {
    Add-Fail 'C22' "VERDICT must be ACCEPT, REVISE or REJECT (got '$verdict')"
}
elseif ($failingIds.Count -gt 0 -and $verdict -eq 'ACCEPT') {
    Add-Fail 'C22' ("verdict ACCEPT but {0} check(s) failed: {1}" -f $failingIds.Count, ($failingIds -join ', '))
}
elseif ($failingIds.Count -eq 0 -and $verdict -ne 'ACCEPT') {
    Add-Fail 'C22' ("verdict {0} but no check failed: either the gate did not run on the final artifacts or the verdict was not updated" -f $verdict)
}
if ($verdict -eq 'REVISE' -or $verdict -eq 'REJECT') {
    if ($null -eq $recFindings) {
        Add-Fail 'C22' 'a REVISE/REJECT record needs the findings table'
    }
    else {
        $listed = @($findingRows | ForEach-Object { (Cell $_ 'check').ToUpperInvariant() })
        foreach ($fid in $failingIds) {
            if ($listed -notcontains $fid) { Add-Fail 'C22' ("failing check {0} has no row in the findings table" -f $fid) }
        }
        foreach ($r in $findingRows) {
            if ((Get-Words (Cell $r 'action')).Count -lt 4) { Add-Fail 'C22' ("L{0}: finding {1} needs a real action (four words or more)" -f $r['__line'], (Cell $r 'check')) }
            if ((Cell $r 'owner').Trim().Length -lt 2) { Add-Fail 'C22' ("L{0}: finding {1} needs an owner" -f $r['__line'], (Cell $r 'check')) }
        }
    }
}
if ($verdict -eq 'ACCEPT' -and $findingRows.Count -gt 0) {
    Add-Fail 'C22' 'verdict ACCEPT but the findings table has rows: accepted findings are not findings'
}

# ---------------------------------------------------------------- output

Write-Output ("schema-gate {0}  engine={1}" -f $GateVersion, $engineNorm)
Write-Output ("record : {0}" -f $Record)
Write-Output ("ddl    : {0}" -f $Ddl)
Write-Output ("tables : {0} (ddl) / {1} (record)   columns: {2} (ddl) / {3} (record)" -f $schema.Count, $invRows.Count, $ddlColCount, $colRows.Count)
Write-Output '--'

$passCount = 0
$failCount = 0
foreach ($c in $checkList) {
    $id = $c.Id
    if ($script:Fail.ContainsKey($id)) {
        $failCount++
        Write-Output ("{0} {1,-42} FAIL" -f $id, $c.Name)
        foreach ($msg in $script:Fail[$id]) { Write-Output ("      {0}" -f $msg) }
    }
    else {
        $passCount++
        Write-Output ("{0} {1,-42} PASS" -f $id, $c.Name)
    }
}
Write-Output '--'
if ($script:Note.Count -gt 0) {
    foreach ($n in $script:Note) { Write-Output ("NOTE  {0}" -f $n) }
    Write-Output '--'
}
Write-Output ("PASS {0}  FAIL {1}" -f $passCount, $failCount)
if ($failCount -gt 0) {
    Write-Output ("RESULT: FAIL ({0} checks, {1} findings)" -f $failCount, (($script:Fail.Values | ForEach-Object { $_.Count }) | Measure-Object -Sum).Sum)
    exit 1
}
Write-Output 'RESULT: PASS'
exit 0
