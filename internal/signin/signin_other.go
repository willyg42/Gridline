//go:build !windows && !darwin && !linux

package signin

func systemRegistrar() Registrar { return nil }
