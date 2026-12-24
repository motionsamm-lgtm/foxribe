; The app was called Whale Local until 0.3.0. People who update keep "Whale Local.exe" as a second name for the same file
; (a hard link: no extra space), so Claude connections and taskbar pins made back then still work. New installations do not get it.
!ifndef BUILD_UNINSTALLER
Var oldNameAll
Var oldNameUser

!macro customInit
  ReadRegStr $oldNameAll HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${ifNot} ${FileExists} "$oldNameAll\Whale Local.exe"
    StrCpy $oldNameAll "none"
  ${endIf}
  ReadRegStr $oldNameUser HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${ifNot} ${FileExists} "$oldNameUser\Whale Local.exe"
    StrCpy $oldNameUser "none"
  ${endIf}
!macroend

!macro customInstall
  ${if} $INSTDIR == $oldNameAll
  ${orIf} $INSTDIR == $oldNameUser
    System::Call 'kernel32::CreateHardLinkW(w "$INSTDIR\Whale Local.exe", w "$INSTDIR\${APP_EXECUTABLE_FILENAME}", p 0) i .r0'
    ${if} $0 == 0
      CopyFiles /SILENT "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "$INSTDIR\Whale Local.exe"
    ${endIf}
  ${endIf}
!macroend
!endif
