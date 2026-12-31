; Frozen list from the last Windows bundle that used APP_ASSOCIATE.
!define TIDE_LEGACY_EXTENSIONS "txt text md markdown mdx rst adoc asciidoc log csv tsv ini cfg conf config properties env clj cljs cljc edn rb rake gemspec swift sh bash zsh fish bat cmd ps1 psm1 lua pl pm ex exs erl hrl hs elm dart r tex bib lock json jsonc json5 ipynb yaml yml toml xml html htm css scss sass less js mjs cjs jsx ts mts cts tsx vue svelte astro rs py pyi pyx go mod sum java kt kts scala sc c h cc cpp cxx hpp hxx cs sql php phtml"
!define TIDE_LEGACY_PROGID "Tide Text Document"

!macro NSIS_HOOK_POSTINSTALL
  !if "${BUNDLEID}" == "com.aitify.tide"
    Var /GLOBAL TideIndex
    Var /GLOBAL TideExt
    Var /GLOBAL TideCurrent
    Var /GLOBAL TideBackup
    Var /GLOBAL TideChanged

    StrCpy $TideIndex 0
    ${Do}
      IntOp $TideIndex $TideIndex + 1
      ClearErrors
      ${WordFind} "${TIDE_LEGACY_EXTENSIONS}" " " "E+$TideIndex" $TideExt
      ${If} ${Errors}
        ${ExitDo}
      ${EndIf}

      ; The per-extension backup is the installer's ownership marker. It can
      ; be empty, or point back to Tide after repeated in-place upgrades.
      ReadRegStr $TideBackup HKCU "Software\Classes\.$TideExt" "${TIDE_LEGACY_PROGID}_backup"
      ${If} ${Errors}
        ${Continue}
      ${EndIf}
      ReadRegStr $TideCurrent HKCU "Software\Classes\.$TideExt" ""
      ${IfNot} ${Errors}
        ${If} $TideCurrent == "${TIDE_LEGACY_PROGID}"
          ${If} $TideBackup == ""
          ${OrIf} $TideBackup == "${TIDE_LEGACY_PROGID}"
            DeleteRegValue HKCU "Software\Classes\.$TideExt" ""
          ${Else}
            WriteRegStr HKCU "Software\Classes\.$TideExt" "" "$TideBackup"
          ${EndIf}
        ${ElseIf} $TideCurrent == ""
        ${AndIf} $TideBackup == ""
          ; APP_UNASSOCIATE wrote an empty override when uninstalling first.
          DeleteRegValue HKCU "Software\Classes\.$TideExt" ""
        ${EndIf}
        ${If} ${Errors}
          ; Keep the backup if the restore failed so a later install can retry.
          ${Continue}
        ${EndIf}
      ${EndIf}

      ; Keep the shared ProgID available to explicit Windows UserChoice entries.
      DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.$TideExt\OpenWithProgids" "${TIDE_LEGACY_PROGID}"
      DeleteRegValue HKCU "Software\Classes\.$TideExt" "${TIDE_LEGACY_PROGID}_backup"
      DeleteRegKey /ifempty HKCU "Software\Classes\.$TideExt"
      StrCpy $TideChanged 1
    ${Loop}
    ClearErrors
    ${If} $TideChanged == 1
      !insertmacro UPDATEFILEASSOC
    ${EndIf}
  !endif
!macroend

; Only remove this installation's private ProgID and Default apps listing.
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode != 1
    ReadRegStr $R0 HKCU "Software\Classes\${BUNDLEID}.Editor\shell\open\command" ""
    ${If} $R0 == '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
      ReadRegStr $R0 HKCU "Software\RegisteredApplications" "${PRODUCTNAME}"
      ${If} $R0 == "Software\Classes\${BUNDLEID}.Editor\Capabilities"
        DeleteRegValue HKCU "Software\RegisteredApplications" "${PRODUCTNAME}"
      ${EndIf}
      DeleteRegKey HKCU "Software\Classes\${BUNDLEID}.Editor"
      !insertmacro UPDATEFILEASSOC
    ${EndIf}
    ClearErrors
  ${EndIf}
!macroend
