package signin

import (
	"os"
	"path/filepath"
)

func systemRegistrar() Registrar {
	home, err := os.UserHomeDir()
	if err != nil {
		return nil
	}
	return folderEntry{dir: filepath.Join(home, "Library", "LaunchAgents"), format: formats["darwin"]}
}
