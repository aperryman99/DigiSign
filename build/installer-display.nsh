; DigiSign Display: allow the master's UDP discovery broadcast in, and start
; the display automatically for whoever logs in to this PC.
!macro customInstall
  nsExec::Exec 'netsh advfirewall firewall delete rule name="DigiSign Display"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="DigiSign Display" dir=in action=allow program="$INSTDIR\${APP_EXECUTABLE_FILENAME}" enable=yes profile=any'
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Run" "DigiSign Display" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}"'
!macroend

!macro customUnInstall
  nsExec::Exec 'netsh advfirewall firewall delete rule name="DigiSign Display"'
  DeleteRegValue HKLM "Software\Microsoft\Windows\CurrentVersion\Run" "DigiSign Display"
!macroend
