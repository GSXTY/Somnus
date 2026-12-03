!include "FileFunc.nsh"
!include "WordFunc.nsh"
!include "LogicLib.nsh"

; wait-parent-pid-v1: wait only; never terminate a process or accept a command/path.
; This customInit runs before application files are installed. A normal manual
; first installation has no wait argument and follows the assisted installer.
Function SomnusWaitForParent
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "--somnus-wait-pid=" $R1
  IfErrors somnus_wait_done
  StrCmp $R1 "" somnus_wait_invalid
  ${StrFilter} "$R1" "1" "" "" $R2
  StrCmp $R1 $R2 0 somnus_wait_invalid
  StrCpy $R2 $R1 1
  StrCmp $R2 "0" somnus_wait_invalid
  StrLen $R2 $R1
  IntCmp $R2 10 somnus_wait_range somnus_wait_open somnus_wait_invalid
somnus_wait_range:
  System::Call 'kernel32::lstrcmpW(w R1, w "2147483647") i.R2'
  IntCmp $R2 0 somnus_wait_open somnus_wait_open somnus_wait_invalid
somnus_wait_open:
  ; SYNCHRONIZE is the only requested access right.
  System::Call 'kernel32::OpenProcess(i 0x00100000, i 0, i R1) p.R2 ?e'
  Pop $R3
  StrCmp $R2 0 somnus_wait_open_failed
  System::Call 'kernel32::WaitForSingleObject(p R2, i 120000) i.R3'
  System::Call 'kernel32::CloseHandle(p R2)'
  StrCmp $R3 0 somnus_wait_done
  MessageBox MB_OK|MB_ICONSTOP "Somnus has not finished closing. No application files were changed. Close Somnus and run this installer again."
  SetErrorLevel 2
  Quit
somnus_wait_open_failed:
  ; System's ?e captured GetLastError immediately after OpenProcess.
  ; ERROR_INVALID_PARAMETER: the validated parent PID has already exited.
  StrCmp $R3 87 somnus_wait_done
  MessageBox MB_OK|MB_ICONSTOP "The installer could not verify that Somnus has closed. No application files were changed."
  SetErrorLevel 2
  Quit
somnus_wait_invalid:
  MessageBox MB_OK|MB_ICONSTOP "Invalid Somnus installer wait argument."
  SetErrorLevel 2
  Quit
somnus_wait_done:
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
FunctionEnd

!macro customInit
  Call SomnusWaitForParent
!macroend
