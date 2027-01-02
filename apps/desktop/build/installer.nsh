# What BobbyFilm adds to electron-builder's Windows installer and uninstaller (nsis.include in scripts/release.mjs).
#
# The folder BobbyFilm is installed in can hold more than BobbyFilm: people pick it themselves, and some keep projects,
# media or other files in it. So installing, updating and uninstalling remove BobbyFilm's own program files and nothing
# else. They never ask anyone to move a file first and never stop because of what else is in the folder.
#
# - The uninstaller deletes the program files named below (customRemoveFiles), where electron-builder's own deletes
#   the whole folder.
# - The installer puts this uninstaller in place of the one a previous version registered, before electron-builder
#   runs it for the update: BobbyFilm 0.4.0 and earlier registered one that deletes the whole folder, and 0.4.1 one
#   that stops when the folder holds anything else. A registered uninstaller that is gone (the folder was copied over
#   by hand) is dropped from the registry instead: electron-builder would retry running it and wait on a message box
#   that a silent update never shows.
# - On an update the old program files are moved aside inside $INSTDIR (same volume): electron-builder's own
#   atomicRMDir renames $INSTDIR into the installer's temp folder, which fails when the app is installed on another
#   drive from %TEMP%, and a failed rename aborts silent updates. The installer removes the set-aside folder once
#   its own files are in place.

# BobbyFilm's program files, by their path in the installation folder. A name stays here after a version stops shipping
# it: this uninstaller removes the versions before it too. scripts/release.mjs fails when a package has a file that
# neither list covers.
!macro BobbyFilmProgramFiles DO
  !insertmacro ${DO} "${APP_EXECUTABLE_FILENAME}"
  !insertmacro ${DO} "chrome_100_percent.pak"
  !insertmacro ${DO} "chrome_200_percent.pak"
  !insertmacro ${DO} "d3dcompiler_47.dll"
  !insertmacro ${DO} "dxcompiler.dll"
  !insertmacro ${DO} "dxil.dll"
  !insertmacro ${DO} "electron_wer.dll"
  !insertmacro ${DO} "ffmpeg.dll"
  !insertmacro ${DO} "icudtl.dat"
  !insertmacro ${DO} "libEGL.dll"
  !insertmacro ${DO} "libGLESv2.dll"
  !insertmacro ${DO} "LICENSE.electron.txt"
  !insertmacro ${DO} "LICENSES.chromium.html"
  !insertmacro ${DO} "resources.pak"
  !insertmacro ${DO} "snapshot_blob.bin"
  !insertmacro ${DO} "v8_context_snapshot.bin"
  !insertmacro ${DO} "vk_swiftshader.dll"
  !insertmacro ${DO} "vk_swiftshader_icd.json"
  !insertmacro ${DO} "vulkan-1.dll"
  # the CLI and the templates' seeding, written beside the program by scripts/extract-cli.mjs
  !insertmacro ${DO} "bobbyfilm.cmd"
  !insertmacro ${DO} "seed-projects.cmd"
  !insertmacro ${DO} "resources\黑屏诊断.cmd"
  !insertmacro ${DO} "resources\app.asar"
  !insertmacro ${DO} "resources\editor-ui.sha256"
  !insertmacro ${DO} "community-url.txt"
  !insertmacro ${DO} "resources\app-update.yml"
  !insertmacro ${DO} "resources\elevate.exe"
!macroend

# Folders that hold program files only: removed with everything in them. Every other folder (the installation folder,
# resources, resources\runtime) is removed only once it is empty.
!macro BobbyFilmProgramFolders DO
  !insertmacro ${DO} "locales"
  !insertmacro ${DO} "resources\app.asar.unpacked"
  !insertmacro ${DO} "resources\cli"
  !insertmacro ${DO} "resources\runtime\ffmpeg"
  !insertmacro ${DO} "resources\runtime\ms-playwright"
  !insertmacro ${DO} "resources\runtime\node"
  !insertmacro ${DO} "resources\runtime\git"
  !insertmacro ${DO} "resources\templates"
  !insertmacro ${DO} "resources\community"
!macroend

!ifndef BOBBYFILM_OLD_DIR
  !define BOBBYFILM_OLD_DIR ".bobbyfilm-old"
!endif

# Reject links in every directory leading to a UI asset. FileExists alone follows junctions.
!macro BobbyFilmCheckUiPath PATH
  System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR\${PATH}") i .r1'
  ${If} $1 <> -1
    IntOp $1 $1 & 0x410
    ${If} $1 <> 0x10
      Abort "Unsafe UI folder: $INSTDIR\${PATH}"
    ${EndIf}
  ${EndIf}
!macroend

!macro BobbyFilmCheckUiRoot NAME
  !insertmacro BobbyFilmCheckUiPath "${NAME}"
  !insertmacro BobbyFilmCheckUiPath "${NAME}\node_modules"
  !insertmacro BobbyFilmCheckUiPath "${NAME}\node_modules\bobbyfilm"
  !insertmacro BobbyFilmCheckUiPath "${NAME}\node_modules\bobbyfilm\editor"
  !insertmacro BobbyFilmCheckUiPath "${NAME}\node_modules\bobbyfilm\editor\ui"
  !insertmacro BobbyFilmCheckUiPath "${NAME}\node_modules\bobbyfilm\editor\ui\dist"
  !insertmacro BobbyFilmCheckUiPath "${NAME}\node_modules\bobbyfilm\editor\ui\dist\assets"
!macroend

!macro BobbyFilmCheckUiFolders
  Push $1
  !insertmacro BobbyFilmCheckUiPath "."
  !insertmacro BobbyFilmCheckUiPath "resources"
  !insertmacro BobbyFilmCheckUiRoot "resources\app.asar.unpacked"
  !insertmacro BobbyFilmCheckUiRoot "resources\cli"
  Pop $1
!macroend

!macro BobbyFilmRetireAsset NAME HASH
  Push "${NAME}"
  Push "${HASH}"
  Call BobbyFilmRetireIfUnchanged
!macroend

!ifdef BUILD_UNINSTALLER
  # Moves a program file out of the way before an update: a file that is still in use stops the update here ($R0 names
  # it) before anything is deleted. The stash is inside $INSTDIR so the rename stays on the same volume even when the
  # app is installed on another drive from %TEMP%.
  !macro BobbyFilmSetAsideFile NAME
    ${If} $R0 == 0
    ${AndIf} ${FileExists} "$INSTDIR\${NAME}"
      ClearErrors
      Rename "$INSTDIR\${NAME}" "$INSTDIR\${BOBBYFILM_OLD_DIR}\${NAME}"
      ${If} ${Errors}
        StrCpy $R0 "$INSTDIR\${NAME}"
      ${EndIf}
    ${EndIf}
  !macroend

  !macro BobbyFilmSetAsideFolder NAME
    # On an update the shipped templates are left in place: the new version writes its own files over them, and a
    # template the person opened there keeps its chats, history and settings (opened again, projects.mjs copies it into
    # the library, with that data, before using it).
    !if "${NAME}" != "resources\templates"
      ${If} $R0 == 0
        Push "$INSTDIR\${NAME}"
        Call un.BobbyFilmIsOwnFolder
        Pop $R1
        ${If} $R1 == 1
          ClearErrors
          Rename "$INSTDIR\${NAME}" "$INSTDIR\${BOBBYFILM_OLD_DIR}\${NAME}"
          ${If} ${Errors}
            StrCpy $R0 "$INSTDIR\${NAME}"
          ${EndIf}
          !if "${NAME}" == "resources\app.asar.unpacked"
          !define BOBBYFILM_RESTORE_UI
          !else if "${NAME}" == "resources\cli"
          !define BOBBYFILM_RESTORE_UI
          !endif
          !ifdef BOBBYFILM_RESTORE_UI
            # Put the prior UI back before extraction. Only the named, unchanged retired files
            # may go after extraction. Do not throw away a locally modified or unknown asset.
            !define BF_UI_PARENT "${NAME}\node_modules\bobbyfilm\editor\ui"
            ${If} $R0 == 0
            ${AndIf} ${FileExists} "$INSTDIR\${BOBBYFILM_OLD_DIR}\${BF_UI_PARENT}\dist\*.*"
              ClearErrors
              CreateDirectory "$INSTDIR\${BF_UI_PARENT}"
              Rename "$INSTDIR\${BOBBYFILM_OLD_DIR}\${BF_UI_PARENT}\dist" "$INSTDIR\${BF_UI_PARENT}\dist"
              ${If} ${Errors}
                StrCpy $R0 "$INSTDIR\${BF_UI_PARENT}\dist"
              ${EndIf}
            ${EndIf}
            !undef BF_UI_PARENT
            !undef BOBBYFILM_RESTORE_UI
          !endif
        ${EndIf}
      ${EndIf}
    !endif
  !macroend

  !macro BobbyFilmDeleteFile NAME
    Delete "$INSTDIR\${NAME}"
  !macroend

  !macro BobbyFilmDeleteFolder NAME
    Push "$INSTDIR\${NAME}"
    Call un.BobbyFilmIsOwnFolder
    Pop $R1
    !if "${NAME}" == "resources\templates"
      ${If} $R1 == 1
        ${If} ${isUpdated}
          # an update leaves the templates where they are (see BobbyFilmSetAsideFolder)
          StrCpy $R1 0
        ${Else}
          # an uninstall takes the shipped templates with the program, but leaves them whole when one holds the
          # person's data (a .bobbyfilm folder: chats, history, settings) for them to keep or open again
          Push "$INSTDIR\${NAME}"
          Call un.BobbyFilmTemplatesHoldUserData
          Pop $R2
          ${If} $R2 == 1
            StrCpy $R1 0
          ${EndIf}
        ${EndIf}
      ${EndIf}
    !endif
    !if "${NAME}" == "resources\app.asar.unpacked"
      ${If} ${isUpdated}
        StrCpy $R1 0
      ${EndIf}
    !else if "${NAME}" == "resources\cli"
      ${If} ${isUpdated}
        StrCpy $R1 0
      ${EndIf}
    !endif
    ${If} $R1 == 1
      RMDir /r "$INSTDIR\${NAME}"
    ${EndIf}
  !macroend

  # Removes a folder BobbyFilm shares with whatever else was put in it, once nothing is left there.
  !macro BobbyFilmDeleteFolderIfEmpty PATH
    Push "${PATH}"
    Call un.BobbyFilmIsOwnFolder
    Pop $R1
    ${If} $R1 == 1
      RMDir "${PATH}"
    ${EndIf}
  !macroend

  # In place of electron-builder's `RMDir /r $INSTDIR`.
  !macro customRemoveFiles
    InitPluginsDir
    ${If} ${isUpdated}
      !insertmacro BobbyFilmCheckUiFolders
      StrCpy $R0 0
      CreateDirectory "$INSTDIR\${BOBBYFILM_OLD_DIR}\resources"
      CreateDirectory "$INSTDIR\${BOBBYFILM_OLD_DIR}\resources\runtime"
      !insertmacro BobbyFilmProgramFiles BobbyFilmSetAsideFile
      !insertmacro BobbyFilmProgramFolders BobbyFilmSetAsideFolder
      ${If} $R0 != 0
        StrCpy $R1 "$R0"
        DetailPrint "File is busy, aborting: $R1"
        ClearErrors
        FileOpen $R2 "$TEMP\bobbyfilm-update.log" a
        ${IfNot} ${Errors}
          FileWrite $R2 "Can't set aside: $R1$\r$\n"
          FileClose $R2
        ${EndIf}
        Push ""
        Call un.BobbyFilmRestoreFiles
        Pop $R0
        Abort `Can't set aside "$R1".`
      ${EndIf}
    ${EndIf}

    # $INSTDIR is the current folder until here, and Windows keeps the current folder.
    SetOutPath $TEMP
    !insertmacro BobbyFilmProgramFiles BobbyFilmDeleteFile
    !insertmacro BobbyFilmProgramFolders BobbyFilmDeleteFolder
    Delete "$INSTDIR\uninstallerIcon.ico"
    Delete "$INSTDIR\${UNINSTALL_FILENAME}"
    !insertmacro BobbyFilmDeleteFolderIfEmpty "$INSTDIR\resources\runtime"
    !insertmacro BobbyFilmDeleteFolderIfEmpty "$INSTDIR\resources"
    # An update installs into the same folder next: it stays as it is, a link to another disk included.
    ${IfNot} ${isUpdated}
      !insertmacro BobbyFilmDeleteFolderIfEmpty "$INSTDIR"
    ${EndIf}
    ClearErrors
  !macroend
!endif

!ifndef BUILD_UNINSTALLER
  !macro BobbyFilmUseThisUninstaller ROOT
    ReadRegStr $0 ${ROOT} "${UNINSTALL_REGISTRY_KEY}" "UninstallString"
    !ifdef UNINSTALL_REGISTRY_KEY_2
      ${If} $0 == ""
        ReadRegStr $0 ${ROOT} "${UNINSTALL_REGISTRY_KEY_2}" "UninstallString"
      ${EndIf}
    !endif
    Push $0
    Call BobbyFilmReplaceUninstaller
    Pop $0
    # A previous uninstaller that could not be replaced must not run: without its UninstallString electron-builder
    # installs over the previous version's files. Without the rights to replace it (an installation for all users,
    # before this installer is elevated) the registry cannot be written either, and nothing changes.
    ${If} $0 == 0
      DeleteRegValue ${ROOT} "${UNINSTALL_REGISTRY_KEY}" "UninstallString"
      !ifdef UNINSTALL_REGISTRY_KEY_2
        DeleteRegValue ${ROOT} "${UNINSTALL_REGISTRY_KEY_2}" "UninstallString"
      !endif
    ${EndIf}
  !macroend
!endif

!macro customHeader
  !ifdef BUILD_UNINSTALLER
    # "1" for a folder of its own, "0" for anything else: no folder there, a file, or a link to a folder kept
    # somewhere else (a junction), whose contents are not this installation's to delete.
    Function un.BobbyFilmIsOwnFolder
      Exch $0
      System::Call 'kernel32::GetFileAttributesW(w r0) i .r0'
      # FILE_ATTRIBUTE_DIRECTORY without FILE_ATTRIBUTE_REPARSE_POINT; no file at all reads as every bit set
      IntOp $0 $0 & 0x410
      ${If} $0 = 0x10
        StrCpy $0 1
      ${Else}
        StrCpy $0 0
      ${EndIf}
      Exch $0
    FunctionEnd

    # "1" when a template under resources\templates holds the person's data (a .bobbyfilm folder: chats, history,
    # settings), "0" otherwise. The stack takes the templates folder; "1" or "0" is left on it.
    Function un.BobbyFilmTemplatesHoldUserData
      Exch $0
      Push $1
      Push $2
      Push $3
      StrCpy $3 0
      FindFirst $1 $2 "$0\*.*"
      ${Do}
        ${If} $2 == ""
          ${ExitDo}
        ${EndIf}
        ${If} $2 != "."
        ${AndIf} $2 != ".."
        ${AndIf} ${FileExists} "$0\$2\.bobbyfilm\*.*"
          StrCpy $3 1
          ${ExitDo}
        ${EndIf}
        FindNext $1 $2
      ${Loop}
      FindClose $1
      StrCpy $0 $3
      Pop $3
      Pop $2
      Pop $1
      Exch $0
    FunctionEnd

    # Puts the files moved aside back if a set-aside or later removal failed, so an aborted update leaves the old
    # version working. The stack takes the subpath inside the stash; "0" is left on it.
    Function un.BobbyFilmRestoreFiles
      Exch $0
      Push $1
      Push $2
      Push $3
      Push "$INSTDIR\${BOBBYFILM_OLD_DIR}$0"
      Call un.BobbyFilmIsOwnFolder
      Pop $3
      StrCmp $3 "1" 0 restore_return
      StrCpy $3 "$INSTDIR\${BOBBYFILM_OLD_DIR}$0\*.*"
      FindFirst $1 $2 $3
      restore_loop:
        StrCmp $2 "" restore_done
        StrCmp $2 "." restore_next
        StrCmp $2 ".." restore_next
        IfFileExists "$INSTDIR\${BOBBYFILM_OLD_DIR}$0\$2\*.*" restore_dir restore_file
        restore_dir:
          CreateDirectory "$INSTDIR$0\$2"
          Push "$0\$2"
          Call un.BobbyFilmRestoreFiles
          Pop $3
          Goto restore_next
        restore_file:
          Rename "$INSTDIR\${BOBBYFILM_OLD_DIR}$0\$2" "$INSTDIR$0\$2"
        restore_next:
          FindNext $1 $2
          Goto restore_loop
      restore_done:
        FindClose $1
        # Only empty, non-redirected folders created by this attempt can go. A failed restore
        # leaves a non-empty stash, so the next installer stops before touching its contents.
        RMDir "$INSTDIR\${BOBBYFILM_OLD_DIR}$0"
      restore_return:
        StrCpy $0 0
        Pop $3
        Pop $2
        Pop $1
        Exch $0
    FunctionEnd
  !else
    # Puts this version's uninstaller where the registered UninstallString (on the stack) says the previous one is.
    # Leaves "1" on the stack when electron-builder will find this uninstaller there, and "0" when the registered
    # record has to go: what was registered is still there, or what it names is gone (the folder was copied over by
    # hand, or an uninstaller removed itself). electron-builder would otherwise try to run the missing file, fail,
    # and wait on a message box nobody sees in a silent update (uninstallOldVersion's retry loop).
    SetOverwrite try
    Function BobbyFilmReplaceUninstaller
      Exch $0
      Push $1
      Push $2
      Push $0
      Call GetInQuotes
      Pop $0
      StrCpy $1 1
      ${If} $0 != ""
        ${If} ${FileExists} "$0"
          StrCpy $1 0
          # only a file with the uninstaller's own name is ever deleted or written
          StrLen $2 "\${UNINSTALL_FILENAME}"
          StrCpy $2 $0 "" -$2
          ${If} $2 == "\${UNINSTALL_FILENAME}"
            StrCpy $2 0
            ${Do}
              Delete "$0"
              ${IfNot} ${FileExists} "$0"
                File "/oname=$0" "${UNINSTALLER_OUT_FILE}"
                StrCpy $1 1
                ${ExitDo}
              ${EndIf}
              IntOp $2 $2 + 1
              ${If} $2 > 2
                ${ExitDo}
              ${EndIf}
              # a virus scanner reading the file lets go of it within moments
              Sleep 300
            ${Loop}
          ${EndIf}
        ${Else}
          StrCpy $1 0
        ${EndIf}
      ${EndIf}
      ClearErrors
      StrCpy $0 $1
      Pop $2
      Pop $1
      Exch $0
    FunctionEnd
    SetOverwrite lastused

    # $0 holds one of the two fixed asset roots. The names and SHA-256 values are compiled into
    # Setup from reviewed releases, never read from the writable installation.
    !ifmacrodef BobbyFilmRetiredAssets
      Function BobbyFilmRetireIfUnchanged
        Pop $2
        Pop $3
        StrCpy $3 "$0\$3"
        System::Call 'kernel32::GetFileAttributesW(w r3) i .r1'
        IntOp $1 $1 & 0x410
        ${If} $1 == 0
          ${StdUtils.HashFile} $1 "SHA2-256" "$3"
          ${If} $1 == $2
            ClearErrors
            Delete "$3"
            ${If} ${Errors}
              DetailPrint "Old UI file still in use: $3"
            ${EndIf}
          ${EndIf}
        ${EndIf}
      FunctionEnd

      Function BobbyFilmRetireUiAssets
        !insertmacro BobbyFilmRetiredAssets
      FunctionEnd
    !endif

    # Runs before the install section, where electron-builder runs the registered uninstaller of the version it
    # replaces, for this person and (elevated) for an installation for all users.
    Section "-Keep what is beside BobbyFilm"
      SectionIn RO
      !insertmacro BobbyFilmCheckUiFolders
      # Never erase a previous interrupted update or follow a link in its place.
      Push $1
      System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR\${BOBBYFILM_OLD_DIR}") i .r1'
      ${If} $1 <> -1
        Abort "Previous update still present in $INSTDIR\${BOBBYFILM_OLD_DIR}"
      ${EndIf}
      # The distribution contains a default community URL. A configured URL belongs to this installation.
      System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR\community-url.txt") i .r1'
      ${If} $1 <> -1
        IntOp $1 $1 & 0x410
        ${If} $1 <> 0
          Abort "Unsafe community-url.txt"
        ${EndIf}
        InitPluginsDir
        System::Call 'kernel32::CopyFileW(w "$INSTDIR\community-url.txt", w "$PLUGINSDIR\bf-community-url.txt", i 1) i .r1'
        ${If} $1 = 0
          Abort "Could not preserve community-url.txt"
        ${EndIf}
      ${EndIf}
      Pop $1
      Push $0
      !insertmacro BobbyFilmUseThisUninstaller HKCU
      !insertmacro BobbyFilmUseThisUninstaller HKLM
      Pop $0
      ClearErrors
    SectionEnd

  !endif
!macroend

!ifndef BUILD_UNINSTALLER
  # Once the new files are in place, the old version set aside by the uninstaller is no longer needed.
  !macro customInstall
    ${If} ${FileExists} "$PLUGINSDIR\bf-community-url.txt"
      Push $1
      System::Call 'kernel32::CopyFileW(w "$PLUGINSDIR\bf-community-url.txt", w "$INSTDIR\community-url.txt", i 0) i .r1'
      ${If} $1 = 0
        Abort "Could not restore community-url.txt"
      ${EndIf}
      Pop $1
    ${EndIf}
    !ifmacrodef BobbyFilmRetiredAssets
      !insertmacro BobbyFilmCheckUiFolders
      Push $0
      Push $1
      Push $2
      Push $3
      StrCpy $0 "$INSTDIR\resources\app.asar.unpacked\node_modules\bobbyfilm\editor\ui\dist\assets"
      Call BobbyFilmRetireUiAssets
      StrCpy $0 "$INSTDIR\resources\cli\node_modules\bobbyfilm\editor\ui\dist\assets"
      Call BobbyFilmRetireUiAssets
      Pop $3
      Pop $2
      Pop $1
      Pop $0
    !endif
    IfFileExists "$INSTDIR\${BOBBYFILM_OLD_DIR}\*.*" 0 +2
      RMDir /r "$INSTDIR\${BOBBYFILM_OLD_DIR}"
    ClearErrors
  !macroend
!endif
