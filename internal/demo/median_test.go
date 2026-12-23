package demo

import "testing"

func TestWeightedMedianIsTheMiddleRow(t *testing.T) {
	cases := []struct {
		numbers []weightedNumber
		want    any
	}{
		{nil, nil},
		{[]weightedNumber{{value: 5, rows: 1}}, 5.0},
		{[]weightedNumber{{value: 9, rows: 1}, {value: 1, rows: 1}, {value: 4, rows: 1}}, 4.0},
		{[]weightedNumber{{value: 1, rows: 1}, {value: 3, rows: 1}}, 2.0},
		// 1 stands for three rows and 10 for one: the rows are 1, 1, 1, 10.
		{[]weightedNumber{{value: 10, rows: 1}, {value: 1, rows: 3}}, 1.0},
		{[]weightedNumber{{value: 10, rows: 2}, {value: 1, rows: 2}}, 5.5},
	}
	for _, c := range cases {
		if got := weightedMedian(c.numbers); got != c.want {
			t.Errorf("weightedMedian(%v) = %v, want %v", c.numbers, got, c.want)
		}
	}
}
