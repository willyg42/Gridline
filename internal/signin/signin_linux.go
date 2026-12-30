package signin

import (
	"os"
	"path/filepath"
)

// systemRegistrar is nil without a desktop session, as on a server or in a
// container: nothing would read an autostart entry there.
func systemRegistrar() Registrar {
	if os.Getenv("XDG_CURRENT_DESKTOP") == "" && os.Getenv("DISPLAY") == "" && os.Getenv("WAYLAND_DISPLAY") == "" {
		return nil
	}
	dir, err := os.UserConfigDir()
	if err != nil {
		return nil
	}
	return folderEntry{dir: filepath.Join(dir, "autostart"), format: formats["linux"]}
}
