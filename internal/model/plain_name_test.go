package model

import "testing"

func TestAPlainNameIsOneVisibleLine(t *testing.T) {
	for text, want := range map[string]string{
		"Q4\r\n\r\nAPPROVE: evil.example":  "Q4 APPROVE: evil.example",
		"Line\u2028Para\u2029RLO\u202eend": "Line Para RLO end",
		"zero\u200bwidth\ufeff\u2066x":     "zerowidth x",
		"  Monday   pack \a\t ":            "Monday pack",
		"Zoë · Q4 2026":                    "Zoë · Q4 2026",
		"می\u200cخواهم":                    "می\u200cخواهم",
		"👩\u200d💻 team":                    "👩\u200d💻 team",
		"edge\u200c \u200dx":               "edge x",
	} {
		if got := PlainName(text); got != want {
			t.Errorf("PlainName(%q) = %q, want %q", text, got, want)
		}
	}
}
