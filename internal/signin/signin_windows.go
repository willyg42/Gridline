package signin

import (
	"errors"

	"golang.org/x/sys/windows/registry"
)

const (
	runKeyPath      = `Software\Microsoft\Windows\CurrentVersion\Run`
	approvedKeyPath = `Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run`
	runValueName    = "Gridline"
)

func systemRegistrar() Registrar { return runKey{} }

// runKey keeps the entry in the signed-in user's own Run key.
type runKey struct{}

func (runKey) Status() (Status, error) {
	key, err := registry.OpenKey(registry.CURRENT_USER, runKeyPath, registry.QUERY_VALUE)
	if errors.Is(err, registry.ErrNotExist) {
		return Status{}, nil
	}
	if err != nil {
		return Status{}, err
	}
	defer key.Close()
	command, _, err := key.GetStringValue(runValueName)
	if errors.Is(err, registry.ErrNotExist) {
		return Status{}, nil
	}
	if err != nil {
		return Status{}, err
	}
	return Status{Found: true, Program: windowsProgram(command), Disabled: startupDisabled()}, nil
}

// startupDisabled says whether the entry is turned off under Startup apps in
// Windows' settings, which keeps an odd first byte for one that is. It is only
// read: that choice is changed there.
func startupDisabled() bool {
	key, err := registry.OpenKey(registry.CURRENT_USER, approvedKeyPath, registry.QUERY_VALUE)
	if err != nil {
		return false
	}
	defer key.Close()
	value, _, err := key.GetBinaryValue(runValueName)
	return err == nil && len(value) > 0 && value[0]&1 == 1
}

func (runKey) TurnOn(program string) error {
	command, err := windowsCommand(program)
	if err != nil {
		return err
	}
	key, _, err := registry.CreateKey(registry.CURRENT_USER, runKeyPath, registry.SET_VALUE)
	if err != nil {
		return err
	}
	defer key.Close()
	return key.SetStringValue(runValueName, command)
}

func (runKey) TurnOff() error {
	key, err := registry.OpenKey(registry.CURRENT_USER, runKeyPath, registry.SET_VALUE)
	if errors.Is(err, registry.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	defer key.Close()
	if err := key.DeleteValue(runValueName); err != nil && !errors.Is(err, registry.ErrNotExist) {
		return err
	}
	return nil
}
