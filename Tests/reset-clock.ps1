# Run with PowerShell 7 on Windows after building the app. Pass the path to the built DLL.
param([Parameter(Mandatory)][string]$AssemblyPath)
$ErrorActionPreference = 'Stop'
$assembly = [Reflection.Assembly]::LoadFrom((Resolve-Path -LiteralPath $AssemblyPath).Path)
$format = $assembly.GetType('ResetClock').GetMethod('Format', [Reflection.BindingFlags]'NonPublic,Static')

function Test-ResetClock {
    param([string]$Instant, [string]$Zone, [string]$Pattern, [string]$Expected)
    $id = [DateTimeOffset]::Parse($Instant).ToUnixTimeMilliseconds()
    $culture = [CultureInfo]::new('en-US', $false)
    $culture.DateTimeFormat.ShortTimePattern = $Pattern
    $culture.DateTimeFormat.ShortDatePattern = 'yyyy-MM-dd'
    $location = [TimeZoneInfo]::FindSystemTimeZoneById($Zone)
    $values = [long[]]@(-1, 0, $id, $id, 253402300800000)
    $map = $format.Invoke($null, @($values, $location, $culture))
    if ($map.Count -ne 1) { throw 'Duplicate or invalid times were included' }
    $stamp = $map[$id]
    $actual = "$($stamp.day) $($stamp.date) $($stamp.time)"
    if ($actual -cne $Expected) { throw "Expected $Expected in $Zone, got $actual" }
}

Test-ResetClock '2026-12-31T18:03:00Z' 'Bangladesh Standard Time' 'h:mm tt' 'Fri 2027-01-01 12:03 AM'
Test-ResetClock '2026-12-31T17:59:42Z' 'Bangladesh Standard Time' 'HH:mm:ss' 'Thu 2026-12-31 23:59:42'
Test-ResetClock '2026-03-08T06:59:00Z' 'Eastern Standard Time' 'HH:mm' 'Sun 2026-03-08 01:59'
Test-ResetClock '2026-03-08T07:01:00Z' 'Eastern Standard Time' 'HH:mm' 'Sun 2026-03-08 03:01'
Test-ResetClock '2026-11-01T06:02:00Z' 'Eastern Standard Time' 'HH:mm' 'Sun 2026-11-01 01:02'
Test-ResetClock '2026-12-31T06:15:00Z' 'Nepal Standard Time' 'h:mm tt' 'Thu 2026-12-31 12:00 PM'

$instant = [DateTimeOffset]::Parse('2026-12-31T18:03:42Z')
$ms = $instant.ToUnixTimeMilliseconds()
$map = $format.Invoke($null, @([long[]]@($ms), [TimeZoneInfo]::Local, [CultureInfo]::CurrentCulture))
if ($map[$ms].time -cne $instant.LocalDateTime.ToString('t')) { throw 'Windows short-time mismatch' }
'PASS — Windows local clock, midnight, noon, offsets, DST, 12/24-hour formats and invalid inputs'
