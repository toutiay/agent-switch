!macro customInstall
  ; Chromium 134+ (Electron 35) AppContainer GPU & Renderer sandboxes require
  ; ALL APPLICATION PACKAGES (S-1-15-2-1) RX access on per-user install directories.
  nsExec::ExecToLog 'icacls "$INSTDIR" /grant "*S-1-15-2-1:(OI)(CI)(RX)" /T /C /Q'
!macroend
