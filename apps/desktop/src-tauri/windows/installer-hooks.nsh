; Smart Retail OS — NSIS installer hooks.
;
; The installer carries everything the machine needs: mongod.exe, node.exe and
; the provisioning bundle. Nothing is downloaded and nothing has to be installed
; first, because the person installing this is a shopkeeper, not an administrator.
;
; Order of operations:
;   PREINSTALL   pre-flight only: path, write access, free space. Nothing is
;                written. A failure aborts the install with the exact message.
;   POSTINSTALL  provisioning: instance, database, collections, indexes,
;                encryption key, configuration, Windows service.
;   PREUNINSTALL stops the database service.
;   POSTUNINSTALL keeps the data folder and says so.

!define SROS_DATA_ROOT "C:\SmartRetailOS"
!define SROS_SERVICE "SmartRetailOS-MongoDB"

!macro SROS_RUN_PROVISIONER ARGS
  DetailPrint "Smart Retail OS: provisioning the local database..."
  nsExec::ExecToStack '"$INSTDIR\binaries\runtime\node.exe" "$INSTDIR\binaries\provisioner\provision.cjs" --root "${SROS_DATA_ROOT}" --mongod "$INSTDIR\binaries\runtime\mongod.exe" --migrations "$INSTDIR\binaries\provisioner\migrations" --schema "$INSTDIR\binaries\provisioner\schema\expected-schema.json" --message-file "$TEMP\sros-provision.txt" ${ARGS}'
  Pop $0
!macroend

!macro SROS_SHOW_MESSAGE
  StrCpy $1 "Smart Retail OS could not be installed.${NL}${NL}See $TEMP\sros-provision.txt for the full message."
  IfFileExists "$TEMP\sros-provision.txt" 0 +3
    FileOpen $2 "$TEMP\sros-provision.txt" r
    FileRead $2 $1
    FileClose $2
  MessageBox MB_ICONSTOP "$1"
!macroend

; Optional signed licence file shipped next to the setup executable. A shop with
; no internet must be able to sell from day one, so the licence travels with the
; installer and is verified against the platform public key at install time.
!macro SROS_LICENSE_ARGS
  StrCpy $3 ""
  IfFileExists "$EXEDIR\license.json" 0 +2
    StrCpy $3 '--license "$EXEDIR\license.json"'
!macroend

!macro NSIS_HOOK_PREINSTALL
  ; Exit code 3 is the pre-flight refusal: not enough space, no write access or a
  ; path that cannot hold a database. Nothing has been written at this point.
  !insertmacro SROS_RUN_PROVISIONER "--dry-run"
  ${If} $0 != 0
    !insertmacro SROS_SHOW_MESSAGE
    Abort "Smart Retail OS pre-flight check failed."
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro SROS_LICENSE_ARGS
  !insertmacro SROS_RUN_PROVISIONER "--service $3"
  ${If} $0 != 0
    !insertmacro SROS_SHOW_MESSAGE
    SetErrorLevel 1
  ${EndIf}
  DetailPrint "Smart Retail OS: data folder is ${SROS_DATA_ROOT}"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  DetailPrint "Smart Retail OS: stopping the database service..."
  nsExec::Exec 'net stop "${SROS_SERVICE}"'
  Pop $0
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; The shop's takings live in the data folder. An uninstall removes the program,
  ; never the data, unless the owner deletes the folder deliberately.
  MessageBox MB_ICONINFORMATION|MB_OK "Smart Retail OS has been removed.${NL}${NL}Your data was kept in ${SROS_DATA_ROOT}.${NL}Delete that folder only if you have a backup and are sure you no longer need it."
!macroend
