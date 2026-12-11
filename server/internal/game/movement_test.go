package game

import (
	"bytes"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

var update = flag.Bool("update", false, "régénère les fichiers de référence de shared/testdata")

func TestMoveFreeSpace(t *testing.T) {
	m := asciiMap(t, openRows...)
	p := MoveParams{Step: 40, Diag: 28, Half: 140}
	const x0, y0 = 4800, 1680
	cases := []struct {
		name   string
		b      Buttons
		wx, wy int32
	}{
		{"aucune touche", 0, x0, y0},
		{"droite", ButtonRight, x0 + 40, y0},
		{"gauche", ButtonLeft, x0 - 40, y0},
		{"haut", ButtonUp, x0, y0 - 40},
		{"bas", ButtonDown, x0, y0 + 40},
		{"diagonale", ButtonUp | ButtonRight, x0 + 28, y0 - 28},
		{"haut et bas s'annulent", ButtonUp | ButtonDown, x0, y0},
		{"gauche et droite s'annulent", ButtonLeft | ButtonRight | ButtonDown, x0, y0 + 40},
		{"tir et rechargement sans effet", ButtonFire | ButtonReload, x0, y0},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			x, y := Move(m, p, x0, y0, c.b)
			if x != c.wx || y != c.wy {
				t.Fatalf("(%d, %d), attendu (%d, %d)", x, y, c.wx, c.wy)
			}
		})
	}
}

func TestMoveStopsFlushAgainstObstacles(t *testing.T) {
	m := asciiMap(t,
		"#####",
		"#...#",
		"#.+.#",
		"#...#",
		"#####",
	)
	p := MoveParams{Step: 40, Diag: 28, Half: 140}
	walk := func(x, y int32, b Buttons, n int) (int32, int32) {
		for range n {
			x, y = Move(m, p, x, y, b)
		}
		return x, y
	}
	// Centres des tuiles 1, 2 et 3 : la salle va de 480 à 1920 sur chaque axe
	// et la caisse occupe [960, 1440)².
	const c1, c2, c3 = 720, 1200, 1680
	if x, _ := walk(c1, c1, ButtonLeft, 50); x != 480+140 {
		t.Fatalf("mur gauche : x = %d", x)
	}
	if _, y := walk(c1, c1, ButtonUp, 50); y != 480+140 {
		t.Fatalf("mur haut : y = %d", y)
	}
	if x, _ := walk(c1, c1, ButtonRight, 50); x != 1920-140 {
		t.Fatalf("mur droit : x = %d", x)
	}
	if x, _ := walk(c1, c2, ButtonRight, 50); x != 960-140 {
		t.Fatalf("caisse à droite : x = %d", x)
	}
	if _, y := walk(c2, c1, ButtonDown, 50); y != 960-140 {
		t.Fatalf("caisse en bas : y = %d", y)
	}
	if x, _ := walk(c3, c2, ButtonLeft, 50); x != 1440+140 {
		t.Fatalf("caisse à gauche : x = %d", x)
	}
	if _, y := walk(c2, c3, ButtonUp, 50); y != 1440+140 {
		t.Fatalf("caisse en haut : y = %d", y)
	}
	const c = c1
	// En diagonale contre le mur du haut, le joueur glisse vers la droite.
	x, y := walk(c, 480+140, ButtonUp|ButtonRight, 5)
	if y != 480+140 || x != c+5*28 {
		t.Fatalf("glissade : (%d, %d)", x, y)
	}
}

func TestFloorDiv(t *testing.T) {
	cases := [][3]int32{{7, 2, 3}, {-7, 2, -4}, {-8, 2, -4}, {7, -2, -4}, {0, 5, 0}, {-1, 480, -1}}
	for _, c := range cases {
		if got := floorDiv(c[0], c[1]); got != c[2] {
			t.Errorf("floorDiv(%d, %d) = %d, attendu %d", c[0], c[1], got, c[2])
		}
	}
}

// movementGolden est le fichier de référence partagé avec le test Vitest
// client/src/game/movement.test.ts.
type movementGolden struct {
	Map    string     `json:"map"`
	Params MoveParams `json:"params"`
	Start  [2]int32   `json:"start"`
	Steps  [][3]int32 `json:"steps"` // touches, puis position après l'input
}

const goldenSteps = 1000

// TestMoveGolden rejoue 1 000 inputs aléatoires sur la vraie carte et compare
// chaque position au fichier de référence, que le client TypeScript vérifie aussi.
func TestMoveGolden(t *testing.T) {
	m := loadArena(t)
	params := loadRules(t).Move
	rng := NewRNG(2026)
	start := m.Spawns[0]
	g := movementGolden{Map: m.ID, Params: params, Start: [2]int32{start.X, start.Y}}
	x, y := start.X, start.Y
	blocked := 0
	var b Buttons
	for i, hold := 0, 0; i < goldenSteps; i++ {
		if hold == 0 {
			// Combinaisons quelconques, contradictoires comprises, tenues 1 à 80 inputs.
			b = Buttons(rng.Intn(64))
			hold = 1 + rng.Intn(80)
		}
		hold--
		nx, ny := Move(m, params, x, y, b)
		if want := expectedFreeMove(params, b); nx-x != want[0] || ny-y != want[1] {
			blocked++
		}
		x, y = nx, ny
		g.Steps = append(g.Steps, [3]int32{int32(b), x, y})
	}
	if blocked < 50 {
		t.Fatalf("seulement %d inputs bloqués : le parcours doit éprouver les collisions", blocked)
	}

	path := filepath.Join(sharedDir, "testdata", "movement.golden.json")
	got := encodeGolden(g)
	if *update {
		if err := os.WriteFile(path, got, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	want, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("%v (lancer go test ./internal/game -run Golden -update)", err)
	}
	if !bytes.Equal(bytes.ReplaceAll(want, []byte("\r\n"), []byte("\n")), got) {
		t.Fatal("le déplacement a changé : relancer avec -update si c'est voulu, puis vérifier le client")
	}
}

func expectedFreeMove(p MoveParams, b Buttons) [2]int32 {
	dx := axis(b.Has(ButtonRight), b.Has(ButtonLeft))
	dy := axis(b.Has(ButtonDown), b.Has(ButtonUp))
	step := p.Step
	if dx != 0 && dy != 0 {
		step = p.Diag
	}
	return [2]int32{dx * step, dy * step}
}

// encodeGolden écrit un pas par ligne, pour des diffs lisibles.
func encodeGolden(g movementGolden) []byte {
	var buf bytes.Buffer
	params, _ := json.Marshal(map[string]int32{"step": g.Params.Step, "diag": g.Params.Diag, "half": g.Params.Half})
	fmt.Fprintf(&buf, "{\n  \"map\": %q,\n  \"params\": %s,\n  \"start\": [%d, %d],\n  \"steps\": [\n",
		g.Map, params, g.Start[0], g.Start[1])
	for i, s := range g.Steps {
		sep := ","
		if i == len(g.Steps)-1 {
			sep = ""
		}
		fmt.Fprintf(&buf, "    [%d, %d, %d]%s\n", s[0], s[1], s[2], sep)
	}
	buf.WriteString("  ]\n}\n")
	return buf.Bytes()
}
