package model

import "testing"

func TestRankRequestValidation(t *testing.T) {
	good := RankRequest{Rules: []RankRule{{Column: " sales ", Kind: "range", Count: 5}, {Column: "sales", Kind: "top", Count: 10}}}
	if err := good.Validate(); err != nil || good.Rules[0].Column != "sales" || good.Rules[0].Count != 0 {
		t.Fatalf("%v %+v", err, good)
	}
	for _, bad := range []RankRequest{
		{},
		{Rules: []RankRule{{Column: "", Kind: "range"}}},
		{Rules: []RankRule{{Column: "a", Kind: "median"}}},
		{Rules: []RankRule{{Column: "a", Kind: "top", Count: 0}}},
		{Rules: []RankRule{{Column: "a", Kind: "bottom", Count: 1001}}},
		{Rules: make([]RankRule, 21)},
	} {
		if bad.Validate() == nil {
			t.Fatalf("accepted %+v", bad)
		}
	}
}
