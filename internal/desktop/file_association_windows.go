//go:build desktop && windows

package desktop

import (
	"log/slog"
	"os"
	"path/filepath"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

// workbookProgID names the file type in the registry.
const workbookProgID = "Gridline.Workbook"

// registerWorkbookFileType makes double-clicking a .gridline file open it in
// this executable. It writes under the current user's Software\Classes only,
// so no administrator rights are needed and other users are not affected.
// Failure is logged and otherwise ignored: the window works without it.
func registerWorkbookFileType(logger *slog.Logger) {
	executable, err := os.Executable()
	if err != nil {
		return
	}
	if resolved, err := filepath.EvalSymlinks(executable); err == nil {
		executable = resolved
	}
	classes := `Software\Classes\`
	registered := readRegistryDefault(classes + workbookProgID + `\shell\open\command`)
	if !shouldRegisterWorkbookFileType(registered, executable, os.TempDir()) {
		return
	}
	values := map[string]string{
		classes + workbookFileExtension:                  workbookProgID,
		classes + workbookProgID:                         "Gridline workbook",
		classes + workbookProgID + `\DefaultIcon`:        `"` + executable + `",0`,
		classes + workbookProgID + `\shell\open\command`: workbookOpenCommand(executable),
	}
	for path, value := range values {
		key, _, err := registry.CreateKey(registry.CURRENT_USER, path, registry.SET_VALUE)
		if err != nil {
			logger.Warn("could not register the workbook file type", "error", err)
			return
		}
		err = key.SetStringValue("", value)
		key.Close()
		if err != nil {
			logger.Warn("could not register the workbook file type", "error", err)
			return
		}
	}
	notifyFileTypesChanged()
	logger.Info("registered the workbook file type", "extension", workbookFileExtension)
}

func readRegistryDefault(path string) string {
	key, err := registry.OpenKey(registry.CURRENT_USER, path, registry.QUERY_VALUE)
	if err != nil {
		return ""
	}
	defer key.Close()
	value, _, err := key.GetStringValue("")
	if err != nil {
		return ""
	}
	return value
}

// notifyFileTypesChanged tells Explorer to pick up the new file type and icon.
func notifyFileTypesChanged() {
	const shcneAssocChanged = 0x08000000
	proc := windows.NewLazySystemDLL("shell32.dll").NewProc("SHChangeNotify")
	if proc.Find() == nil {
		_, _, _ = proc.Call(shcneAssocChanged, 0, 0, 0)
	}
}
