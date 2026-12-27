package server

import (
	"image"
	"image/color"
	"math"
)

// chartCanvas is a picture drawn on in units of `scale` pixels.
type chartCanvas struct {
	picture       *image.RGBA
	width, height float64
	scale         float64
	mask          []float32
}

func newChartCanvas(width, height, scale int) *chartCanvas {
	canvas := &chartCanvas{picture: image.NewRGBA(image.Rect(0, 0, width*scale, height*scale)), width: float64(width), height: float64(height), scale: float64(scale)}
	canvas.fill(0, 0, canvas.width, canvas.height, chartBackground)
	return canvas
}

// fill colours a box, its edges on whole pixels.
func (canvas *chartCanvas) fill(x0, y0, x1, y1 float64, colour color.RGBA) {
	at := func(value float64) int { return int(math.Round(value * canvas.scale)) }
	box := image.Rect(at(x0), at(y0), max(at(x1), at(x0)+1), max(at(y1), at(y0))).Intersect(canvas.picture.Bounds())
	for y := box.Min.Y; y < box.Max.Y; y++ {
		for x := box.Min.X; x < box.Max.X; x++ {
			canvas.picture.SetRGBA(x, y, colour)
		}
	}
}

// rule is a thin line across or down.
func (canvas *chartCanvas) rule(x0, y0, x1, y1 float64, colour color.RGBA) {
	canvas.fill(x0, y0, max(x1, x0+1), max(y1, y0+1), colour)
}

// line draws a straight line; with dash, in dashes and gaps that long.
func (canvas *chartCanvas) line(x0, y0, x1, y1, width float64, colour color.RGBA, dash float64) {
	if dash <= 0 {
		canvas.stroke([][]penPoint{{{x0, y0}, {x1, y1}}}, width, colour)
		return
	}
	length := math.Hypot(x1-x0, y1-y0)
	var strokes [][]penPoint
	for at := 0.0; at < length; at += 2 * dash {
		from, to := at/length, min(1, (at+dash)/length)
		strokes = append(strokes, []penPoint{{x0 + (x1-x0)*from, y0 + (y1-y0)*from}, {x0 + (x1-x0)*to, y0 + (y1-y0)*to}})
	}
	canvas.stroke(strokes, width, colour)
}

// stroke draws lines through points with a round pen, anti-aliased: each
// pixel is coloured by how much of it the pen covers. The strokes of one call
// are one shape, so where they cross is no darker.
func (canvas *chartCanvas) stroke(strokes [][]penPoint, width float64, colour color.RGBA) {
	half := width * canvas.scale / 2
	reach := half + 1
	low, high := penPoint{math.Inf(1), math.Inf(1)}, penPoint{math.Inf(-1), math.Inf(-1)}
	for _, stroke := range strokes {
		for _, point := range stroke {
			low = penPoint{min(low.x, point.x), min(low.y, point.y)}
			high = penPoint{max(high.x, point.x), max(high.y, point.y)}
		}
	}
	if low.x > high.x {
		return
	}
	around := func(a, b penPoint) image.Rectangle {
		return image.Rect(int(math.Floor(min(a.x, b.x)-reach)), int(math.Floor(min(a.y, b.y)-reach)), int(math.Ceil(max(a.x, b.x)+reach))+1, int(math.Ceil(max(a.y, b.y)+reach))+1)
	}
	pixels := func(point penPoint) penPoint { return penPoint{point.x * canvas.scale, point.y * canvas.scale} }
	area := around(pixels(low), pixels(high)).Intersect(canvas.picture.Bounds())
	if area.Empty() {
		return
	}
	if size := area.Dx() * area.Dy(); cap(canvas.mask) < size {
		canvas.mask = make([]float32, size)
	} else {
		canvas.mask = canvas.mask[:size]
		clear(canvas.mask)
	}
	for _, stroke := range strokes {
		for at := range stroke {
			from, to := pixels(stroke[max(0, at-1)]), pixels(stroke[at])
			if at == 0 && len(stroke) > 1 {
				continue
			}
			dx, dy := to.x-from.x, to.y-from.y
			length := dx*dx + dy*dy
			box := around(from, to).Intersect(area)
			for y := box.Min.Y; y < box.Max.Y; y++ {
				for x := box.Min.X; x < box.Max.X; x++ {
					px, py := float64(x)+0.5-from.x, float64(y)+0.5-from.y
					along := 0.0
					if length > 0 {
						along = max(0, min(1, (px*dx+py*dy)/length))
					}
					cover := float32(min(1, half+0.5-math.Hypot(px-along*dx, py-along*dy)))
					if index := (y-area.Min.Y)*area.Dx() + x - area.Min.X; cover > canvas.mask[index] {
						canvas.mask[index] = cover
					}
				}
			}
		}
	}
	for index, cover := range canvas.mask {
		if cover <= 0 {
			continue
		}
		x, y := area.Min.X+index%area.Dx(), area.Min.Y+index/area.Dx()
		under := canvas.picture.RGBAAt(x, y)
		mix := func(under, over uint8) uint8 {
			return uint8(math.Round(float64(under) + (float64(over)-float64(under))*float64(cover)))
		}
		canvas.picture.SetRGBA(x, y, color.RGBA{mix(under.R, colour.R), mix(under.G, colour.G), mix(under.B, colour.B), 0xff})
	}
}
