package server

import "testing"

func TestATextWithLeadingZerosIsNotANumberInAFile(t *testing.T) {
	for _, text := range []string{"03", "0042", "-01"} {
		if number, ok := fileNumber(text); ok {
			t.Errorf("%q was read as %v", text, number)
		}
	}
	for text, want := range map[string]float64{"0": 0, "0.5": 0.5, "30": 30, "-0.25": -0.25} {
		if number, ok := fileNumber(text); !ok || number != want {
			t.Errorf("%q = %v %v", text, number, ok)
		}
	}
}
