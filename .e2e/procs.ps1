Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Select-Object ProcessId, ParentProcessId, @{ n = 'cmd'; e = { $_.CommandLine } } |
  Format-List
