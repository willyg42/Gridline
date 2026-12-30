package main

import (
	"unsafe"

	"golang.org/x/sys/windows"
)

// leaveConsole closes the console window Windows opened for this process when
// it started it at sign-in. One started from a terminal shares that terminal's
// and leaves it alone.
func leaveConsole() {
	kernel := windows.NewLazySystemDLL("kernel32.dll")
	list, free := kernel.NewProc("GetConsoleProcessList"), kernel.NewProc("FreeConsole")
	if list.Find() != nil || free.Find() != nil {
		return
	}
	var ids [2]uint32
	if count, _, _ := list.Call(uintptr(unsafe.Pointer(&ids[0])), uintptr(len(ids))); count == 1 {
		_, _, _ = free.Call()
	}
}
