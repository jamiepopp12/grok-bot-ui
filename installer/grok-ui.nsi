; Grok Bot UI installer. Personal use. Same uninstall key as 1.2 so this upgrades in place.
Unicode True
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 32

!include "MUI2.nsh"

!define APPNAME "Popp Bot"
!define EXE "GrokBotUI.exe"
!define VERSION "2.0.0"
!define REGKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\GrokUI"

Name "${APPNAME}"
OutFile "..\release\GrokBotUI-Setup-${VERSION}.exe"
InstallDir "$LOCALAPPDATA\Grok UI"

!define MUI_ICON "..\build\icon.ico"
!define MUI_UNICON "..\build\icon.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "Install Grok Bot UI"
!define MUI_WELCOMEPAGE_TEXT "Popp Bot 2.0 for Jamie Popp. This copy is not for redistribution.$\r$\n$\r$\nIt is a silent overlay for Grok Bot voice calls. It upgrades the existing install in place and keeps the saved xAI key."
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Launch Popp Bot"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Section "Install"
  SetOutPath "$INSTDIR"
  Delete "$DESKTOP\Grok UI.lnk"
  Delete "$DESKTOP\Grok Bot UI.lnk"
  Delete "$INSTDIR\GrokUI.exe"
  RMDir /r "$SMPROGRAMS\Grok UI"
  RMDir /r "$SMPROGRAMS\Grok Bot UI"
  File /r "..\release\win-unpacked\*.*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$DESKTOP\${APPNAME}.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\${EXE}" 0
  CreateDirectory "$SMPROGRAMS\${APPNAME}"
  CreateShortcut "$SMPROGRAMS\${APPNAME}\${APPNAME}.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\${EXE}" 0
  CreateShortcut "$SMPROGRAMS\${APPNAME}\Uninstall.lnk" "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "${REGKEY}" "DisplayName" "${APPNAME}"
  WriteRegStr HKCU "${REGKEY}" "UninstallString" "$\"$INSTDIR\Uninstall.exe$\""
  WriteRegStr HKCU "${REGKEY}" "DisplayIcon" "$INSTDIR\${EXE}"
  WriteRegStr HKCU "${REGKEY}" "Publisher" "Jamie Popp"
  WriteRegStr HKCU "${REGKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${REGKEY}" "InstallLocation" "$INSTDIR"
  WriteRegDWORD HKCU "${REGKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${REGKEY}" "NoRepair" 1
  IfSilent 0 +2
  Exec '"$INSTDIR\${EXE}"'
SectionEnd

Section "Uninstall"
  Delete "$DESKTOP\Grok UI.lnk"
  Delete "$DESKTOP\Grok Bot UI.lnk"
  Delete "$DESKTOP\${APPNAME}.lnk"
  Delete "$SMPROGRAMS\${APPNAME}\${APPNAME}.lnk"
  Delete "$SMPROGRAMS\${APPNAME}\Uninstall.lnk"
  RMDir "$SMPROGRAMS\${APPNAME}"
  ; Install copies files in place and does not remove $INSTDIR, so an update
  ; leaves sidecar-venv alone. Uninstall must not delete it either.
  IfFileExists "$INSTDIR\sidecar-venv\Scripts\python.exe" 0 grok_wipe
    Rename "$INSTDIR\sidecar-venv" "$TEMP\GrokUI-sidecar-venv"
  grok_wipe:
  RMDir /r "$INSTDIR"
  IfFileExists "$TEMP\GrokUI-sidecar-venv\Scripts\python.exe" 0 grok_done
    CreateDirectory "$INSTDIR"
    Rename "$TEMP\GrokUI-sidecar-venv" "$INSTDIR\sidecar-venv"
  grok_done:
  DeleteRegKey HKCU "${REGKEY}"
SectionEnd
