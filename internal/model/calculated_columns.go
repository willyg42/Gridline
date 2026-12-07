package model

import ()

const maximumCalculatedColumns = 50

type CalculatedColumnSpec struct {
	Key        string `json:"key"`
	Name       string `json:"name"`
	Expression string `json:"expression"`
	Type       string `json:"type"`
}
