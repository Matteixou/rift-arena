package game

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// sharedDir est le dossier shared/ du dépôt, vu depuis ce paquet.
var sharedDir = filepath.Join("..", "..", "..", "shared")

func loadRules(t testing.TB) *Rules {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(sharedDir, "config.json"))
	if err != nil {
		t.Fatal(err)
	}
	r, err := ParseRules(data)
	if err != nil {
		t.Fatal(err)
	}
	return r
}

func loadArena(t testing.TB) *Map {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(sharedDir, "maps", "arena.json"))
	if err != nil {
		t.Fatal(err)
	}
	m, err := ParseMap(data)
	if err != nil {
		t.Fatal(err)
	}
	return m
}

// asciiMap construit une carte de test à tuiles de 48 unités :
// '#' mur, '+' caisse, 'S' point d'apparition au centre de la tuile.
func asciiMap(t testing.TB, rows ...string) *Map {
	t.Helper()
	const ts = 48 * FixedScale
	m := &Map{ID: "test", Width: len(rows[0]), Height: len(rows), TileSize: ts}
	m.tiles = make([]Tile, m.Width*m.Height)
	for y, row := range rows {
		if len(row) != m.Width {
			t.Fatalf("rangée %d de longueur %d au lieu de %d", y, len(row), m.Width)
		}
		for x, c := range row {
			switch c {
			case '#':
				m.tiles[y*m.Width+x] = TileWall
			case '+':
				m.tiles[y*m.Width+x] = TileCrate
			case 'S':
				m.Spawns = append(m.Spawns, Point{X: int32(x)*ts + ts/2, Y: int32(y)*ts + ts/2})
			}
		}
	}
	return m
}

// openRows est une salle vide de 20 × 7 tuiles avec deux apparitions opposées.
var openRows = []string{
	"####################",
	"#S.................#",
	"#..................#",
	"#..................#",
	"#..................#",
	"#.................S#",
	"####################",
}

func newWorld(t testing.TB, rules *Rules, rows ...string) *World {
	t.Helper()
	if len(rows) == 0 {
		rows = openRows
	}
	return NewWorld(Config{Seed: 1, Map: asciiMap(t, rows...), Rules: rules})
}

// addReady ajoute un joueur sans protection d'apparition, placé en (x, y) unités.
func addReady(t testing.TB, w *World, id PlayerID, x, y float64) *Player {
	t.Helper()
	if err := w.AddPlayer(id, strings.Repeat("p", 3)+string(rune('a'+id))); err != nil {
		t.Fatal(err)
	}
	p := w.find(id)
	p.X, p.Y = int32(x*FixedScale), int32(y*FixedScale)
	p.Protection = 0
	return p
}

func dt(w *World) float64 {
	return 1 / float64(w.rules.TickRate)
}

// hold applique l'input au rythme d'un client honnête pendant n ticks.
func hold(w *World, id PlayerID, in Input, ticks int) {
	for range ticks {
		for range w.rules.InputsPerTick() {
			w.ApplyInput(id, in)
		}
		w.Step(dt(w))
	}
}

// idle fait avancer le monde de n ticks sans input.
func idle(w *World, ticks int) {
	for range ticks {
		w.Step(dt(w))
	}
}

func countEvents(events []Event, kind EventKind) int {
	n := 0
	for _, e := range events {
		if e.Kind == kind {
			n++
		}
	}
	return n
}

func seconds(w *World, s float64) int {
	return int(s*float64(w.rules.TickRate) + 0.5)
}
