param([string]$PortName = "COM9", [int]$Limit = 0, [switch]$Stop)
$ErrorActionPreference = "Stop"
$signal = [Threading.EventWaitHandle]::new($false, "ManualReset", "Local\AquaSenseUSB-$PortName")
if ($Stop) { $signal.Set() | Out-Null; $signal.Dispose(); return }
$port = [System.IO.Ports.SerialPort]::new($PortName,115200)
$port.ReadTimeout = 1500
$count = 0
try {
    $port.Open()
    $port.DiscardInBuffer()
    while (!$signal.WaitOne(0)) {
        try { $line = $port.ReadLine().Trim() } catch [TimeoutException] { continue }
        $data = @{device_id="AQUASENSE_001";connection_type="serial"}
        $packet = $null
        if ($line -match '^A:\s*(?<a>--|-?\d+(?:\.\d+)?)\s*(?:cm)?\s*\|\s*B:\s*(?<b>--|-?\d+(?:\.\d+)?)\s*(?:cm)?\s*\|\s*pH(?:\s*\(est\.\))?\s*:\s*(?<ph>--|\d+(?:\.\d+)?)$') {
            if ($Matches.a -ne "--" -and [double]$Matches.a -gt 0) { $data.distance_1_cm=[double]$Matches.a }
            if ($Matches.b -ne "--" -and [double]$Matches.b -gt 0) { $data.distance_2_cm=[double]$Matches.b }
            if ($Matches.ph -ne "--") { $data.ph=[double]$Matches.ph }
            $valid=@($data.distance_1_cm,$data.distance_2_cm | Where-Object { $null -ne $_ })
            $data.distance_cm=($valid | Measure-Object -Average).Average
            $data.sensor_valid=$valid.Count -gt 0
            $data.sensor_status=if ($valid.Count -eq 2) { "healthy" } elseif ($valid.Count) { "partial_sensor_failure" } else { "timeout_no_echo" }
        } elseif ($line -match '^\[SENSOR\] dist=(?<distance>\d+(?:\.\d+)?) cm') {
            $data.distance_cm=[double]$Matches.distance
            $data.sensor_valid=$true
        } elseif ($line -match '^\[SENSOR\] INVALID status=(?<status>[\w-]+) raw=(?<distance>-?\d+(?:\.\d+)?) cm') {
            $data.distance_cm=[double]$Matches.distance
            $data.sensor_valid=$false
            $data.sensor_status=$Matches.status
        } else {
            $jsonStart = $line.LastIndexOf("{")
            if ($jsonStart -lt 0) { continue }
            try { $packet = ConvertFrom-Json $line.Substring($jsonStart) } catch { continue }
            $fields = @($packet.PSObject.Properties.Name)
            if ($fields -notcontains "distance_1_cm" -and $fields -notcontains "distance_2_cm" -and
                $fields -notcontains "distance_cm" -and $fields -notcontains "raw_distance_cm" -and
                $fields -notcontains "d") { continue }
            if ($fields -contains "device_id") { $data.device_id=$packet.device_id }
            if ($fields -contains "sensor_type") { $data.sensor_type=$packet.sensor_type }
            foreach ($field in "distance_1_cm","distance_2_cm","ph","ph_mv") {
                if ($fields -contains $field) { $data[$field]=$packet.$field }
            }
            if ($fields -contains "a_cm" -and $fields -notcontains "distance_1_cm") { $data.distance_1_cm=$packet.a_cm }
            elseif ($fields -contains "d" -and $fields -notcontains "distance_1_cm") { $data.distance_1_cm=$packet.d }
            if ($fields -contains "b_cm" -and $fields -notcontains "distance_2_cm") { $data.distance_2_cm=$packet.b_cm }
            elseif ($fields -contains "d2" -and $fields -notcontains "distance_2_cm") { $data.distance_2_cm=$packet.d2 }
            if ($fields -contains "distance_cm") { $data.distance_cm=$packet.distance_cm }
            elseif ($fields -contains "d") {
                if ($fields -contains "d2" -and $null -ne $packet.d -and $null -ne $packet.d2) {
                    $data.distance_cm=($packet.d + $packet.d2) / 2
                } else {
                    $data.distance_cm=$packet.d
                }
                if ($fields -notcontains "sensor_valid") {
                    $data.sensor_valid=($null -ne $packet.d -and $packet.d -gt 0)
                }
            }
            if ($fields -contains "distance_1_cm" -or $fields -contains "distance_2_cm" -or
                $fields -contains "a_cm" -or $fields -contains "b_cm" -or $fields -contains "d2") {
                if ($fields -notcontains "sensor_valid") {
                    $data.sensor_valid=($null -ne $data.distance_1_cm -and $data.distance_1_cm -gt 0) -or
                        ($null -ne $data.distance_2_cm -and $data.distance_2_cm -gt 0)
                }
                if ($null -eq $data.distance_cm) {
                    $channels=@($data.distance_1_cm,$data.distance_2_cm) | Where-Object { $null -ne $_ -and $_ -gt 0 }
                    if ($channels.Count -gt 0) { $data.distance_cm=($channels | Measure-Object -Average).Average }
                }
            }
            if ($fields -contains "raw_distance_cm") { $data.raw_distance_cm=$packet.raw_distance_cm }
            if ($fields -contains "sensor_valid") { $data.sensor_valid=$packet.sensor_valid }
            if ($fields -contains "sensor_status") { $data.sensor_status=$packet.sensor_status }
        }
        $body = $data | ConvertTo-Json -Compress
        $result = Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8000/api/readings/serial-bridge -Body $body -ContentType application/json -TimeoutSec 5
        [pscustomobject]@{
            Sensor1=$data.distance_1_cm
            Sensor2=$data.distance_2_cm
            pH=$data.ph
            Level=$result.reading.water_percentage
            ReadingId=$result.reading.id
        }
        if ($Limit -gt 0) {
            if (++$count -ge $Limit) { break }
        }
    }
} finally { $port.Dispose(); $signal.Dispose() }

