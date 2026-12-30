; SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
; HawserDesk per-user / no-UAC NSIS hooks.
; Tauri's currentUser installMode targets %LocalAppData%\Programs\HawserDesk.

!macro NSIS_HOOK_PREINSTALL
  ; Ensure a per-user install context without elevation.
  SetShellVarContext current
!macroend

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr HKCU "Software\HawserDesk" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\HawserDesk" "InstallMode" "currentUser"
  WriteRegDWORD HKCU "Software\HawserDesk" "PortableHint" 1
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ; Keep user config/peers unless the user explicitly chooses portable cleanup.
  DeleteRegKey HKCU "Software\HawserDesk"
!macroend
