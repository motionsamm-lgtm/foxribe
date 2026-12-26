; The app was called Whale Local until 0.3.0. People who update keep "Whale Local.exe" as a second name for the same file
; (a hard link: no extra space), so Claude connections and taskbar pins made back then still work. New installations do not get it.
!ifndef BUILD_UNINSTALLER
; An update that the app started itself asks nothing: it stays installed the way it is, shows the progress and opens the app again.
; Only when it is installed twice, for everyone and for one person, does it still ask which one is meant.
!macro customInstallMode
  ${if} ${isUpdated}
    ${if} $hasPerMachineInstallation == "1"
    ${andIf} $hasPerUserInstallation == "0"
      StrCpy $isForceMachineInstall "1"
    ${elseIf} $hasPerUserInstallation == "1"
    ${andIf} $hasPerMachineInstallation == "0"
      StrCpy $isForceCurrentInstall "1"
    ${endIf}
  ${endIf}
!macroend

!macro customFinishPage
  Function StartApp
    ${if} ${isUpdated}
      StrCpy $1 "--updated"
    ${else}
      StrCpy $1 ""
    ${endif}
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
  FunctionEnd

  Function openAfterUpdate
    ${if} ${isUpdated}
      Call StartApp
      Quit
    ${endif}
  FunctionEnd

  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_FUNCTION "StartApp"
  !define MUI_PAGE_CUSTOMFUNCTION_PRE openAfterUpdate
  !insertmacro MUI_PAGE_FINISH
!macroend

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
