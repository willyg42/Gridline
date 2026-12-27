package server

import (
	"image/color"
	"math"
	"strconv"
	"strings"
	"sync"
)

// The lettering of a chart drawn into an email. The standard library has no
// font, so each character is drawn as a pen draws it: lines and arcs of an
// even width with round ends, anti-aliased (chartCanvas.stroke), which reads
// smoothly at any size and at a slant.
//
// A character is its width and its strokes, separated by "|". A stroke is
// points "x,y" joined by straight lines, and arcs "@cx,cy,rx,ry,from,to" in
// degrees (0 right, 90 down), joined to what comes before. A capital is ten
// units tall: 0 is its top, 10 the baseline, 3 the top of a small letter and
// 13 the foot of a descender.

const (
	// letterHeight is a capital's height in those units, and letterGap the
	// space between two characters.
	letterHeight = 10.0
	letterGap    = 2.8
	// The pen's width, for plain and for bold text.
	letterPen     = 1.2
	letterBoldPen = 1.9
)

type penPoint struct{ x, y float64 }

// letter is a character ready to draw: its width and its strokes as points.
type letter struct {
	width   float64
	strokes [][]penPoint
}

// letterShapes holds the characters a chart's labels use. One it does not
// have is drawn as "?".
var letterShapes = map[rune]string{
	' ': "1.4", '!': "0 0,0 0,6.6|0,9.8 0,9.9", '"': "2.2 0,0 0,2.8|2.2,0 2.2,2.8",
	'#':  "6.2 2,0.4 1,10|5.2,0.4 4.2,10|0.4,3.4 6.2,3.4|0,7 5.8,7",
	'$':  "5.8 @2.9,2.9,2.6,2.1,-30,-270 @2.9,7.1,2.8,2.1,-90,150|2.9,-0.9 2.9,10.9",
	'%':  "8.6 @1.9,2.4,1.9,2.4,0,360|@6.7,7.6,1.9,2.4,0,360|7,0 1.6,10",
	'&':  "7 7,10 1.7,3.1 @3,1.9,1.7,1.9,140,385 1.3,6 @2.7,7.6,2.6,2.4,-140,-330 6.6,5.8",
	'\'': "0 0,0 0,2.8", '(': "2.2 @5,5,5,7.4,235,125", ')': "2.2 @-2.8,5,5,7.4,-55,55",
	'*': "4 2,0.2 2,4.2|0.3,1.2 3.7,3.2|3.7,1.2 0.3,3.2", '+': "6 3,2.6 3,8.6|0,5.6 6,5.6",
	',': "0.6 0.6,9.6 0,11.8", '-': "3.4 0,6 3.4,6", '.': "0 0,9.8 0,9.9", '/': "4 0,11 4,-0.6",
	'0': "5.8 @2.9,5,2.9,5,0,360", '1': "5.8 0.9,2 3.3,0 3.3,10",
	'2': "5.8 @2.9,2.9,2.7,2.9,-165,25 0.1,10 5.8,10",
	'3': "5.8 @2.8,2.4,2.5,2.4,-150,90|@2.8,7.4,3,2.6,-90,150",
	'4': "5.8 4.3,10 4.3,0 0,7.1 5.8,7.1", '5': "5.8 5.2,0 1,0 0.7,4.3 @2.7,6.7,3.1,3.3,-130,150",
	'6': "5.8 @2.9,6.8,2.9,3.2,0,360|0,6.8 @5,6.8,5,6.8,180,262", '7': "5.8 0,0 5.8,0 1.8,10",
	'8': "5.8 @2.9,2.4,2.4,2.4,0,360|@2.9,7.4,2.9,2.6,0,360",
	'9': "5.8 @2.9,3.2,2.9,3.2,0,360|5.8,3.2 @0.8,3.2,5,6.8,0,82",
	':': "0 0,4.2 0,4.3|0,9.8 0,9.9", ';': "0.6 0.6,4.2 0.6,4.3|0.6,9.6 0,11.8",
	'<': "5 5,2.4 0,5.6 5,8.8", '=': "5.6 0,4.2 5.6,4.2|0,7.2 5.6,7.2", '>': "5 0,2.4 5,5.6 0,8.8",
	'?': "5 @2.5,2.5,2.4,2.5,-170,60 2.5,6 2.5,6.9|2.5,9.8 2.5,9.9",
	'@': "9.6 @4.8,5.6,2.1,2.4,0,360|6.9,3.2 6.9,6.8 @8.2,6.8,1.3,1.2,180,0 @4.8,5.6,4.7,5.2,10,-300",
	'A': "7 0,10 3.5,0 7,10|1.2,6.6 5.8,6.6",
	'B': "6 3.2,4.8 0,4.8|0,0 3.2,0 @3.2,2.4,2.4,2.4,-90,90 @3.4,7.4,2.6,2.6,-90,90 0,10 0,0",
	'C': "7 @4,5,4,5,-48,-312", 'D': "7 0,0 2.6,0 @2.6,5,4.4,5,-90,90 0,10 0,0",
	'E': "5.4 5.4,0 0,0 0,10 5.4,10|0,4.8 4.8,4.8", 'F': "5.2 5.2,0 0,0 0,10|0,4.9 4.6,4.9",
	'G': "8 @4,5,4,5,-48,-360 4.6,5", 'H': "7 0,0 0,10|7,0 7,10|0,4.8 7,4.8", 'I': "0 0,0 0,10",
	'J': "4.4 4.4,0 4.4,7.6 @2.2,7.6,2.2,2.4,0,160", 'K': "6 0,0 0,10|5.8,0 0,6|2.2,4 6,10",
	'L': "5 0,0 0,10 5,10", 'M': "8.4 0,10 0,0 4.2,7 8.4,0 8.4,10", 'N': "7 0,10 0,0 7,10 7,0",
	'O': "8 @4,5,4,5,0,360", 'P': "6 0,10 0,0 3.2,0 @3.2,2.8,2.8,2.8,-90,90 0,5.6",
	'Q': "8 @4,5,4,5,0,360|5,7.4 8,10.8", 'R': "6.2 0,10 0,0 3.2,0 @3.2,2.8,2.8,2.8,-90,90 0,5.6|3.2,5.6 6.2,10",
	'S': "6 @3,2.5,2.8,2.5,-30,-270 @3,7.5,3,2.5,-90,150", 'T': "7 0,0 7,0|3.5,0 3.5,10",
	'U': "7 0,0 0,6.5 @3.5,6.5,3.5,3.5,180,0 7,0", 'V': "7.2 0,0 3.6,10 7.2,0",
	'W': "10.4 0,0 2.6,10 5.2,1 7.8,10 10.4,0", 'X': "6.6 0,0 6.6,10|6.6,0 0,10",
	'Y': "6.8 0,0 3.4,5 6.8,0|3.4,5 3.4,10", 'Z': "6.4 0,0 6.4,0 0,10 6.4,10",
	'[': "2.2 2.2,-1.4 0,-1.4 0,12 2.2,12", '\\': "4 0,-0.6 4,11", ']': "2.2 0,-1.4 2.2,-1.4 2.2,12 0,12",
	'^': "5 0,4 2.5,0 5,4", '_': "6 0,11.6 6,11.6", '`': "1.6 0,0 1.6,1.8",
	'a': "5.2 5.2,3 5.2,10|@2.6,6.5,2.6,3.5,0,360", 'b': "5.2 0,0 0,10|@2.6,6.5,2.6,3.5,0,360",
	'c': "4.7 @2.7,6.5,2.7,3.5,-45,-315", 'd': "5.2 5.2,0 5.2,10|@2.6,6.5,2.6,3.5,0,360",
	'e': "5.4 0,6.5 5.4,6.5 @2.7,6.5,2.7,3.5,0,-315", 'f': "3.2 @3.1,2,1.8,2,-75,-180 1.3,10|0,3.2 3.1,3.2",
	'g': "5.2 5.2,3 5.2,10.6 @2.7,10.6,2.5,2.6,0,145|@2.6,6.5,2.6,3.5,0,360",
	'h': "5 0,0 0,10|0,5.6 @2.5,5.6,2.5,2.6,180,360 5,10", 'i': "0 0,3 0,10|0,0.3 0,0.4",
	'j': "1.6 1.6,3 1.6,11 @0,11,1.6,2,0,90|1.6,0.3 1.6,0.4", 'k': "4.7 0,0 0,10|4.4,3 0,7.2|1.7,5.7 4.7,10",
	'l': "0 0,0 0,10", 'm': "8.4 0,3 0,10|0,5.2 @2.1,5.2,2.1,2.2,180,360 4.2,10|4.2,5.2 @6.3,5.2,2.1,2.2,180,360 8.4,10",
	'n': "5 0,3 0,10|0,5.6 @2.5,5.6,2.5,2.6,180,360 5,10", 'o': "5.6 @2.8,6.5,2.8,3.5,0,360",
	'p': "5.2 0,3 0,13|@2.6,6.5,2.6,3.5,0,360", 'q': "5.2 5.2,3 5.2,13|@2.6,6.5,2.6,3.5,0,360",
	'r': "3 0,3 0,10|0,5.8 @2.6,5.8,2.6,2.8,180,285", 's': "4.4 @2.2,4.8,2,1.8,-25,-270 @2.2,8.3,2.2,1.7,-90,155",
	't': "3.2 1.4,0.8 1.4,8.2 @3,8.2,1.6,1.8,180,80|0,3.2 3.2,3.2", 'u': "5 0,3 0,7.4 @2.5,7.4,2.5,2.6,180,0|5,3 5,10",
	'v': "5.2 0,3 2.6,10 5.2,3", 'w': "7.6 0,3 1.9,10 3.8,3.6 5.7,10 7.6,3", 'x': "4.8 0,3 4.8,10|4.8,3 0,10",
	'y': "5.2 0,3 2.7,9.8|5.2,3 2,11.4 0.5,13", 'z': "4.6 0,3 4.6,3 0,10 4.6,10",
	'{': "2.8 2.8,-1.4 1.4,-0.4 1.4,4.2 0,5.3 1.4,6.4 1.4,11 2.8,12", '|': "0 0,-1.4 0,12",
	'}': "2.8 0,-1.4 1.4,-0.4 1.4,4.2 2.8,5.3 1.4,6.4 1.4,11 0,12", '~': "5.6 @1.4,6,1.4,1.2,180,360 @4.2,6,1.4,1.2,180,0",
	'…': "6 0,9.8 0,9.9|3,9.8 3,9.9|6,9.8 6,9.9", '–': "5.6 0,6 5.6,6", '—': "8.4 0,6 8.4,6", '−': "5.6 0,5.6 5.6,5.6",
	'·': "0 0,5.6 0,5.7", '•': "0.6 0,5.6 0.6,5.6", '’': "0.6 0.6,0 0,2.4", '‘': "0.6 0,0 0.6,2.4",
	'“': "2.6 0,0 0.6,2.4|2,0 2.6,2.4", '”': "2.6 0.6,0 0,2.4|2.6,0 2,2.4", '×': "4.6 0,3.3 4.6,7.9|4.6,3.3 0,7.9",
	'€': "7 @4.4,5,3.4,5,-48,-312|0,4 5,4|0,6.2 4.6,6.2", '£': "5.6 0.2,10 5.6,10|0,5.4 4,5.4|1.6,10 1.6,2.6 @3.6,2.6,2,2.6,180,335",
	'°': "3 @1.5,1.5,1.5,1.5,0,360", 'ß': "5.4 0,10 0,2.6 @2.4,2.6,2.4,2.6,180,450 @2.6,7.5,2.8,2.5,-90,110",
	'ø': "5.6 @2.8,6.5,2.8,3.5,0,360|0.2,10.6 5.4,2.4", 'Ø': "8 @4,5,4,5,0,360|0.6,10.8 7.4,-0.8",
	'æ': "9 @2.3,6.5,2.3,3.5,0,360|4.6,3 4.6,10|4.6,6.5 9,6.5 @6.8,6.5,2.2,3.5,0,-315", 'ı': "0 0,3 0,10",
}

// letterAccents are the marks over (or under) a letter, about its middle at
// 0, above a small letter; over a capital they sit three units higher.
var letterAccents = map[rune]string{
	'\u0300': "0 -1.2,0 0.8,1.4", '\u0301': "0 1.2,0 -0.8,1.4", '\u0302': "0 -1.7,1.5 0,0 1.7,1.5",
	'\u0303': "0 @-1,1,1,0.8,180,360 @1,1,1,0.8,180,0", '\u0308': "0 -1.4,0.6 -1.4,0.7|1.4,0.6 1.4,0.7",
	'\u030A': "0 @0,0.4,1.1,1.1,0,360", '\u030C': "0 -1.7,0 0,1.5 1.7,0", '\u0327': "0 0.2,10.2 @0.1,11.8,1.2,1.1,-80,140",
}

// accentedLetters spells each accented letter as its letter and its mark.
var accentedLetters = func() map[rune][2]rune {
	out := map[rune][2]rune{}
	for mark, pairs := range map[rune]string{
		'\u0300': "àaèeìıòoùuÀAÈEÌIÒOÙU", '\u0301': "áaéeíıóoúuýyćcńnśsźzÁAÉEÍIÓOÚUÝYĆCŃNŚSŹZ", '\u0302': "âaêeîıôoûuÂAÊEÎIÔOÛU",
		'\u0303': "ãañnõoÃAÑNÕO", '\u0308': "äaëeïıöoüuÿyÄAËEÏIÖOÜU", '\u030A': "åaůuÅAŮU", '\u030C': "čcěeňnřršsžzČCĎDĚEŇNŘRŠSŽZ", '\u0327': "çcşsÇCŞS",
	} {
		letters := []rune(pairs)
		for at := 0; at+1 < len(letters); at += 2 {
			out[letters[at]] = [2]rune{letters[at+1], mark}
		}
	}
	return out
}()

// letters are the shapes read into strokes, once.
var letters = sync.OnceValue(func() map[rune]letter {
	out := make(map[rune]letter, len(letterShapes)+len(accentedLetters))
	for character, shape := range letterShapes {
		out[character] = readLetter(shape)
	}
	for character, parts := range accentedLetters {
		base, mark := out[parts[0]], readLetter(letterAccents[parts[1]])
		lift := 0.0
		if parts[0] >= 'A' && parts[0] <= 'Z' && parts[1] != '\u0327' {
			lift = -3
		}
		accented := letter{width: base.width, strokes: append([][]penPoint{}, base.strokes...)}
		for _, stroke := range mark.strokes {
			moved := make([]penPoint, len(stroke))
			for at, point := range stroke {
				moved[at] = penPoint{point.x + base.width/2, point.y + lift}
			}
			accented.strokes = append(accented.strokes, moved)
		}
		out[character] = accented
	}
	return out
})

// readLetter reads a shape's text; the shapes are constants, and a test reads
// every one, so a slip in one is found there.
func readLetter(shape string) letter {
	width, strokes, _ := strings.Cut(shape, " ")
	numbers := func(text string) []float64 {
		parts := strings.Split(text, ",")
		out := make([]float64, len(parts))
		for at, part := range parts {
			out[at], _ = strconv.ParseFloat(part, 64)
		}
		return out
	}
	out := letter{width: numbers(width)[0]}
	if strokes == "" {
		return out
	}
	for _, text := range strings.Split(strokes, "|") {
		var stroke []penPoint
		for _, part := range strings.Fields(text) {
			if arc, ok := strings.CutPrefix(part, "@"); ok {
				values := numbers(arc)
				steps := max(4, int(math.Ceil(math.Abs(values[5]-values[4])/10)))
				for step := 0; step <= steps; step++ {
					angle := (values[4] + (values[5]-values[4])*float64(step)/float64(steps)) * math.Pi / 180
					stroke = append(stroke, penPoint{values[0] + values[2]*math.Cos(angle), values[1] + values[3]*math.Sin(angle)})
				}
				continue
			}
			values := numbers(part)
			stroke = append(stroke, penPoint{values[0], values[1]})
		}
		out.strokes = append(out.strokes, stroke)
	}
	return out
}

// letterOf is a character's shape, "?" for one the font does not have.
func letterOf(character rune) letter {
	if character == '\u00A0' || character == '\u202F' || character == '\u2009' {
		character = ' '
	}
	if found, ok := letters()[character]; ok {
		return found
	}
	return letters()['?']
}

// textWidth is how wide text is, drawn with capitals `size` tall.
func textWidth(text string, size float64) float64 {
	width := 0.0
	for _, character := range text {
		width += letterOf(character).width + letterGap
	}
	return max(0, width-letterGap) * size / letterHeight
}

// fitText is text cut with "…" to at most `width`.
func fitText(text string, width, size float64) string {
	if textWidth(text, size) <= width {
		return text
	}
	runes := []rune(text)
	for len(runes) > 0 && textWidth(strings.TrimRight(string(runes), " ")+"…", size) > width {
		runes = runes[:len(runes)-1]
	}
	if len(runes) == 0 {
		return ""
	}
	return strings.TrimRight(string(runes), " ") + "…"
}

// wrapText breaks text at its spaces into at most `lines` lines of `width`
// or less; ok is false when it does not fit whole.
func wrapText(text string, width, size float64, lines int) ([]string, bool) {
	var out []string
	line := ""
	for _, word := range strings.Fields(text) {
		joined := strings.TrimSpace(line + " " + word)
		if line != "" && textWidth(joined, size) > width {
			out = append(out, line)
			joined = word
		}
		line = joined
	}
	out = append(out, line)
	for _, each := range out {
		if textWidth(each, size) > width {
			return nil, false
		}
	}
	return out, len(out) <= lines
}

// textStyle is how text is drawn: the height of its capitals, its colour,
// bold or not, turned by an angle in degrees about its start, and with the
// background cleared around it (halo) so it reads over lines.
type textStyle struct {
	size   float64
	ink    color.RGBA
	bold   bool
	halo   bool
	turned float64
}

// text draws text from x, its capitals' tops at y.
func (canvas *chartCanvas) text(x, y float64, text string, style textStyle) {
	unit := style.size / letterHeight
	pen := letterPen
	if style.bold {
		pen = letterBoldPen
	}
	sin, cos := math.Sincos(style.turned * math.Pi / 180)
	var strokes [][]penPoint
	at := 0.0
	for _, character := range text {
		shape := letterOf(character)
		for _, stroke := range shape.strokes {
			placed := make([]penPoint, len(stroke))
			for index, point := range stroke {
				right, down := (at+point.x)*unit, point.y*unit
				placed[index] = penPoint{x + right*cos - down*sin, y + right*sin + down*cos}
			}
			strokes = append(strokes, placed)
		}
		at += shape.width + letterGap
	}
	if style.halo {
		canvas.stroke(strokes, pen*unit+3, chartBackground)
	}
	canvas.stroke(strokes, pen*unit, style.ink)
}
