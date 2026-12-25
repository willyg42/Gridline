package server

import "testing"

func TestANumberIsWrittenAsItsFormatCodeShowsIt(t *testing.T) {
	millions := `"$"#,##0.0,,"M"_);("$"#,##0.0,,"M");"–"_)`
	for _, test := range []struct {
		value float64
		code  string
		want  string
	}{
		{3027305575672, millions, "$3,027,305.6M"},
		{-9785100000, millions, "($9,785.1M)"},
		{0, millions, "–"},
		{14.61, `"$"#,##0.00`, "$14.61"},
		{-14.61, `"$"#,##0.00`, "-$14.61"},
		{0.0123, `0.0%`, "1.2%"},
		{1234567, `#,##0`, "1,234,567"},
		{1234.5, `0.00`, "1234.50"},
		{20094000, `#,##0,"K"`, "20,094K"},
		{12.5, `[$€-407]#,##0.00`, "€12.50"},
		{-3, `#,##0;[Red]-#,##0`, "-3"},
	} {
		got, ok := codeNumber(test.value, test.code)
		if !ok || got != test.want {
			t.Errorf("%v as %s: %q %v, want %q", test.value, test.code, got, ok, test.want)
		}
	}
	for _, code := range []string{"yyyy-mm-dd", "mmm yyyy", "@", "0.00E+00", ""} {
		if got, ok := codeNumber(1, code); ok {
			t.Errorf("%s is not a number code it reads, got %q", code, got)
		}
	}
}
