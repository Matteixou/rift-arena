package game

// Buttons est l'octet « touches » d'un input : un bit par action.
type Buttons uint8

const (
	ButtonUp Buttons = 1 << iota
	ButtonDown
	ButtonLeft
	ButtonRight
	ButtonFire
	ButtonReload
)

// Has indique si toutes les touches de b sont enfoncées.
func (b Buttons) Has(mask Buttons) bool {
	return b&mask == mask
}

// Move applique le déplacement d'un input à la boîte centrée en (x, y) et rend
// la nouvelle position. Un input vaut un pas fixe (1/InputRate seconde) : la
// distance parcourue ne dépend donc que du nombre d'inputs, jamais du temps.
//
// Toute modification doit être reportée dans client/src/game/movement.ts, puis
// le fichier de référence régénéré (go test ./internal/game -run Golden -update).
// Le calcul est entier : il donne le même résultat, bit pour bit, des deux côtés.
func Move(m *Map, p MoveParams, x, y int32, b Buttons) (int32, int32) {
	dx := axis(b.Has(ButtonRight), b.Has(ButtonLeft))
	dy := axis(b.Has(ButtonDown), b.Has(ButtonUp))
	if dx == 0 && dy == 0 {
		return x, y
	}
	step := p.Step
	if dx != 0 && dy != 0 {
		step = p.Diag
	}
	// Un axe après l'autre : le joueur glisse le long des murs.
	x = moveX(m, p.Half, x, y, dx*step)
	y = moveY(m, p.Half, x, y, dy*step)
	return x, y
}

func axis(positive, negative bool) int32 {
	switch {
	case positive && !negative:
		return 1
	case negative && !positive:
		return -1
	default:
		return 0
	}
}

// moveX décale la boîte [x-half, x+half) × [y-half, y+half) de d sur l'axe X.
// Le pas est plus petit qu'une tuile : seule la colonne atteinte par le bord
// avant peut bloquer.
func moveX(m *Map, half, x, y, d int32) int32 {
	if d == 0 {
		return x
	}
	ts := m.TileSize
	nx := x + d
	top := floorDiv(y-half, ts)
	bottom := floorDiv(y+half-1, ts)
	if d > 0 {
		col := floorDiv(nx+half-1, ts)
		for row := top; row <= bottom; row++ {
			if m.BlocksMove(int(col), int(row)) {
				return col*ts - half
			}
		}
		return nx
	}
	col := floorDiv(nx-half, ts)
	for row := top; row <= bottom; row++ {
		if m.BlocksMove(int(col), int(row)) {
			return (col+1)*ts + half
		}
	}
	return nx
}

// moveY est le pendant de moveX sur l'axe Y.
func moveY(m *Map, half, x, y, d int32) int32 {
	if d == 0 {
		return y
	}
	ts := m.TileSize
	ny := y + d
	left := floorDiv(x-half, ts)
	right := floorDiv(x+half-1, ts)
	if d > 0 {
		row := floorDiv(ny+half-1, ts)
		for col := left; col <= right; col++ {
			if m.BlocksMove(int(col), int(row)) {
				return row*ts - half
			}
		}
		return ny
	}
	row := floorDiv(ny-half, ts)
	for col := left; col <= right; col++ {
		if m.BlocksMove(int(col), int(row)) {
			return (row+1)*ts + half
		}
	}
	return ny
}

// floorDiv est la division entière arrondie vers -∞ (Math.floor(a / b) en JS),
// là où l'opérateur / de Go arrondit vers zéro.
func floorDiv(a, b int32) int32 {
	q := a / b
	if a%b != 0 && (a < 0) != (b < 0) {
		q--
	}
	return q
}
