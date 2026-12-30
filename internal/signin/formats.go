package signin

import (
	"encoding/xml"
	"errors"
	"io"
	"strings"
)

// entryFormat writes and reads one system's entry. All of them are here,
// whatever this computer runs, so that each is tested everywhere.
type entryFormat struct {
	file   string
	render func(program string) (string, error)
	parse  func(content string) (program string, disabled bool)
}

var formats = map[string]entryFormat{
	"windows": {file: "Gridline.txt", render: windowsCommand, parse: func(content string) (string, bool) { return windowsProgram(content), false }},
	"darwin":  {file: launchAgentLabel + ".plist", render: launchAgent, parse: launchAgentProgram},
	"linux":   {file: "gridline.desktop", render: desktopEntry, parse: desktopEntryProgram},
}

var errUnusablePath = errors.New("the path of this program has characters that cannot be registered")

// maximumRunCommand is the longest command Windows starts from the Run key.
const maximumRunCommand = 260

func checkProgram(program string) error {
	if program == "" || strings.ContainsFunc(program, func(r rune) bool { return r < ' ' || r == 0x7f }) {
		return errUnusablePath
	}
	return nil
}

// windowsCommand is the Run key's command. The path is always quoted: without
// quotes, C:\Program Files\x.exe could start C:\Program.exe.
func windowsCommand(program string) (string, error) {
	if err := checkProgram(program); err != nil {
		return "", err
	}
	if strings.Contains(program, `"`) {
		return "", errUnusablePath
	}
	command := `"` + program + `" ` + BackgroundFlag
	if len(command) > maximumRunCommand {
		return "", errors.New("the path of this program is too long for Windows to start it at sign-in; move it to a shorter one")
	}
	return command, nil
}

func windowsProgram(command string) string {
	command = strings.TrimSpace(command)
	if rest, quoted := strings.CutPrefix(command, `"`); quoted {
		program, _, _ := strings.Cut(rest, `"`)
		return program
	}
	return strings.TrimSpace(strings.TrimSuffix(command, BackgroundFlag))
}

const launchAgentLabel = "com.github.willyg42.gridline"

// launchAgent is a property list launchd reads at the next sign-in to the
// desktop, where the password store is open.
func launchAgent(program string) (string, error) {
	if err := checkProgram(program); err != nil {
		return "", err
	}
	var path strings.Builder
	if err := xml.EscapeText(&path, []byte(program)); err != nil {
		return "", err
	}
	return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key>
	<string>` + launchAgentLabel + `</string>
	<key>ProgramArguments</key>
	<array>
		<string>` + path.String() + `</string>
		<string>` + BackgroundFlag + `</string>
	</array>
	<key>RunAtLoad</key>
	<true/>
	<key>LimitLoadToSessionType</key>
	<string>Aqua</string>
	<key>ProcessType</key>
	<string>Interactive</string>
</dict>
</plist>
`, nil
}

// launchAgentProgram is the first string of ProgramArguments.
func launchAgentProgram(content string) (string, bool) {
	decoder := xml.NewDecoder(strings.NewReader(content))
	arguments := false
	for {
		token, err := decoder.Token()
		if errors.Is(err, io.EOF) || err != nil {
			return "", false
		}
		start, ok := token.(xml.StartElement)
		if !ok || start.Name.Local != "key" && start.Name.Local != "string" {
			continue
		}
		var text string
		if err := decoder.DecodeElement(&text, &start); err != nil {
			return "", false
		}
		if arguments && start.Name.Local == "string" {
			return text, false
		}
		if start.Name.Local == "key" {
			arguments = text == "ProgramArguments"
		}
	}
}

// The Exec key is escaped twice: once inside its quotes, and once as a string
// of the file. A percent sign would start a field code.
var (
	execQuote   = strings.NewReplacer(`\`, `\\`, `"`, `\"`, "`", "\\`", `$`, `\$`, `%`, `%%`)
	entryString = strings.NewReplacer(`\`, `\\`)
)

func desktopEntry(program string) (string, error) {
	if err := checkProgram(program); err != nil {
		return "", err
	}
	return `[Desktop Entry]
Type=Application
Name=Gridline
Comment=Runs scheduled exports and emails
Exec=` + entryString.Replace(`"`+execQuote.Replace(program)+`"`) + ` ` + BackgroundFlag + `
Terminal=false
X-GNOME-Autostart-enabled=true
`, nil
}

func desktopEntryProgram(content string) (program string, disabled bool) {
	for line := range strings.Lines(content) {
		key, value, _ := strings.Cut(strings.TrimSpace(line), "=")
		switch strings.TrimSpace(key) {
		case "Exec":
			program = execProgram(strings.TrimSpace(value))
		case "Hidden":
			disabled = disabled || strings.TrimSpace(value) == "true"
		case "X-GNOME-Autostart-enabled":
			disabled = disabled || strings.TrimSpace(value) == "false"
		}
	}
	return program, disabled
}

func execProgram(value string) string {
	value = strings.ReplaceAll(value, `\\`, `\`)
	rest, quoted := strings.CutPrefix(value, `"`)
	if !quoted {
		program, _, _ := strings.Cut(value, " ")
		return strings.ReplaceAll(program, "%%", "%")
	}
	var program strings.Builder
	for index := 0; index < len(rest); index++ {
		switch rest[index] {
		case '"':
			return strings.ReplaceAll(program.String(), "%%", "%")
		case '\\':
			if index+1 < len(rest) {
				index++
			}
		}
		program.WriteByte(rest[index])
	}
	return strings.ReplaceAll(program.String(), "%%", "%")
}
