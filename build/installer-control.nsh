; DigiSign Control Center: let displays and browsers on the LAN reach the
; admin site / socket server (TCP 7845) and discovery (UDP 41234).
!macro customInstall
  nsExec::Exec 'netsh advfirewall firewall delete rule name="DigiSign Control Center"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="DigiSign Control Center" dir=in action=allow program="$INSTDIR\${APP_EXECUTABLE_FILENAME}" enable=yes profile=any'
!macroend

!macro customUnInstall
  nsExec::Exec 'netsh advfirewall firewall delete rule name="DigiSign Control Center"'
!macroend
