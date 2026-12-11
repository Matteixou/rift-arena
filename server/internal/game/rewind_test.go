package game

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"testing"
)

// lagScene place un tireur en (100, 150) qui vise à droite, et une cible en
// (400, 150) sur sa ligne de tir. Le monde a déjà un tick d'historique.
func lagScene(t *testing.T, rules *Rules) (w *World, target *Player, seen uint32) {
	t.Helper()
	w = newWorld(t, rules)
	addReady(t, w, 1, 100, 150)
	target = addReady(t, w, 2, 400, 150)
	idle(w, 1)
	w.DrainEvents()
	return w, target, w.Tick()
}

// shoot tire un coup de pistolet à droite en disant avoir vu l'instant view.
func shoot(w *World, view uint32, frac uint8) []Event {
	w.ApplyInput(1, Input{Buttons: ButtonFire, Weapon: pistol, ViewTick: view, ViewFrac: frac})
	return w.DrainEvents()
}

// TestLagCompensationHitsWhatTheShooterSaw : la cible a quitté la ligne de tir
// depuis 5 ticks (40 unités plus bas), mais le tireur la voyait encore dessus.
// Le témoin, jugé au présent, rate.
func TestLagCompensationHitsWhatTheShooterSaw(t *testing.T) {
	for _, compensated := range []bool{false, true} {
		w, _, seen := lagScene(t, loadRules(t))
		hold(w, 2, Input{Buttons: ButtonDown}, 5)
		if w.Tick()-seen < 4 {
			t.Fatalf("rembobinage de %d ticks : le test doit en éprouver au moins 4", w.Tick()-seen)
		}
		view, want := uint32(0), 0
		if compensated {
			view, want = seen, 1
		}
		if n := countEvents(shoot(w, view, 0), EventHit); n != want {
			t.Fatalf("compensation %v : %d impacts au lieu de %d", compensated, n, want)
		}
	}
}

// TestRewindIsCapped : au-delà de MaxRewind, le tir est jugé à la limite.
func TestRewindIsCapped(t *testing.T) {
	rules := loadRules(t)
	limit := int(rules.MaxRewind*float64(rules.TickRate) + 0.5) // en ticks
	if limit < 4 || limit+4 > rules.TickRate {
		t.Fatalf("plafond de %d ticks : le test suppose entre 4 et %d", limit, rules.TickRate-4)
	}
	w, _, seen := lagScene(t, rules)
	hold(w, 2, Input{Buttons: ButtonDown}, limit+4) // 8 unités par tick
	// Bornée au plafond, la cible est encore 32 unités sous la ligne de tir.
	if n := countEvents(shoot(w, seen, 0), EventHit); n != 0 {
		t.Fatal("au-delà du plafond, le rembobinage doit être borné")
	}

	long := *rules
	long.MaxRewind = 1
	w, _, seen = lagScene(t, &long)
	hold(w, 2, Input{Buttons: ButtonDown}, limit+4)
	if n := countEvents(shoot(w, seen, 0), EventHit); n != 1 {
		t.Fatal("avec une seconde de rembobinage permis, le tir doit toucher")
	}
}

func TestRewoundPositionsFollowTheClientInterpolation(t *testing.T) {
	w, target, seen := lagScene(t, loadRules(t))
	hold(w, 2, Input{Buttons: ButtonDown}, 3) // 8 unités par tick
	shooter := w.find(1)
	at := func(view uint32, frac uint8) (float64, float64, bool) {
		ts := w.targets(shooter, Input{ViewTick: view, ViewFrac: frac})
		for _, tg := range ts {
			if tg.p == target {
				return tg.x, tg.y, true
			}
		}
		return 0, 0, false
	}
	cases := []struct {
		name string
		view uint32
		frac uint8
		y    float64
	}{
		{"tick vu", seen, 0, 150},
		{"entre deux ticks", seen, 64, 152},
		{"tick suivant", seen + 1, 128, 162},
		{"présent (pas d'instant)", 0, 0, 174},
		{"tick courant", w.Tick(), 0, 174},
		{"instant futur", w.Tick() + 5, 0, 174},
	}
	for _, c := range cases {
		x, y, ok := at(c.view, c.frac)
		if !ok || x != 400 || math.Abs(y-c.y) > 1e-9 {
			t.Errorf("%s : (%v, %v, %v) au lieu de (400, %v)", c.name, x, y, ok, c.y)
		}
	}
	w.history = nil // instant sorti de l'historique : jugé au présent
	if _, y, _ := at(seen, 0); y != 174 {
		t.Errorf("hors de l'historique : y = %v au lieu de 174", y)
	}
}

func TestRewindNeverInterpolatesATeleport(t *testing.T) {
	w, target, seen := lagScene(t, loadRules(t))
	target.X += 1001 // plus de 100 unités en un tick : une réapparition
	idle(w, 1)
	for _, tg := range w.targets(w.find(1), Input{ViewTick: seen, ViewFrac: 128}) {
		if tg.p == target && tg.x != 400 {
			t.Fatalf("x = %v : une téléportation ne s'interpole pas", tg.x)
		}
	}
}

// TestRewindSkipsOtherLives : on ne touche pas un joueur mort à l'instant vu,
// ni celui qui est mort et réapparu depuis, même revenu au même endroit.
func TestRewindSkipsOtherLives(t *testing.T) {
	w, target, seen := lagScene(t, loadRules(t))
	w.spawn(target)
	target.X, target.Y, target.Protection = 400*FixedScale, 150*FixedScale, 0
	idle(w, 1)
	if n := countEvents(shoot(w, seen, 0), EventHit); n != 0 {
		t.Fatal("la vie vue est finie : le tir ne doit pas toucher la nouvelle")
	}

	w, target, _ = lagScene(t, loadRules(t))
	target.Alive = false
	idle(w, 1)
	dead := w.Tick()
	target.Alive = true // revenu à la vie sans réapparaître : cas d'école
	idle(w, 1)
	if n := countEvents(shoot(w, dead, 0), EventHit); n != 0 {
		t.Fatal("un joueur mort à l'instant vu n'est pas touchable")
	}
}

func TestHistoryIsCircular(t *testing.T) {
	w := newWorld(t, loadRules(t))
	addReady(t, w, 1, 100, 150)
	idle(w, 3*w.rules.TickRate)
	if len(w.history) != w.rules.TickRate+1 {
		t.Fatalf("%d cases au lieu d'une seconde plus le tick courant", len(w.history))
	}
	if w.entry(w.Tick()) == nil || w.entry(w.Tick()-uint32(w.rules.TickRate)) == nil {
		t.Fatal("la dernière seconde doit être gardée")
	}
	if w.entry(w.Tick()-uint32(w.rules.TickRate)-1) != nil || w.entry(0) != nil {
		t.Fatal("au-delà d'une seconde, l'historique est oublié")
	}
}

// rewindGolden est le fichier de référence partagé avec le test Vitest
// client/src/net/interpolation.test.ts : les snapshots d'une partie, puis,
// pour des instants vus, les cibles et leurs positions rembobinées par le
// serveur. Le client doit afficher les mêmes positions à ces instants.
type rewindGolden struct {
	Snapshots [][]int32  // tick, puis id, x, y, mort (0 ou 1) par joueur
	Views     [][]uint32 // tick, fraction, puis les ids des cibles
	Positions [][]float64
}

// TestRewindGolden joue 40 ticks à quatre joueurs sur la vraie carte, avec une
// mort, une réapparition (téléportation) et une arrivée en cours de partie.
func TestRewindGolden(t *testing.T) {
	rules := *loadRules(t)
	rules.MaxRewind = 1 // tout l'historique est interrogeable
	w := NewWorld(Config{Seed: 5, Map: loadArena(t), Rules: &rules})
	for id := PlayerID(1); id <= 3; id++ {
		if err := w.AddPlayer(id, "bot"); err != nil {
			t.Fatal(err)
		}
	}
	rng := NewRNG(2026)
	held := map[PlayerID]Buttons{}
	var g rewindGolden
	for tick := 1; tick <= 40; tick++ {
		switch tick {
		case 10: // le joueur 3 meurt et réapparaît trois ticks plus tard
			p := w.find(3)
			p.Alive, p.RespawnIn = false, 0.1
		case 20:
			if err := w.AddPlayer(4, "bot"); err != nil {
				t.Fatal(err)
			}
		}
		for _, p := range w.players {
			if p.ID == 1 {
				continue // le tireur reste en place
			}
			if rng.Intn(8) == 0 {
				held[p.ID] = Buttons(rng.Intn(16)) // déplacements seuls
			}
			for range rules.InputsPerTick() {
				w.ApplyInput(p.ID, Input{Buttons: held[p.ID]})
			}
		}
		w.Step(dt(w))
		row := []int32{int32(w.Tick())}
		for _, p := range w.players {
			dead := int32(0)
			if !p.Alive {
				dead = 1
			}
			row = append(row, int32(p.ID), p.X, p.Y, dead)
		}
		g.Snapshots = append(g.Snapshots, row)
	}
	shooter := w.find(1)
	for range 60 {
		in := Input{ViewTick: w.Tick() - 1 - uint32(rng.Intn(29)), ViewFrac: uint8(rng.Intn(256))}
		ids, pos := []uint32{in.ViewTick, uint32(in.ViewFrac)}, []float64{}
		for _, tg := range w.targets(shooter, in) {
			ids = append(ids, uint32(tg.p.ID))
			pos = append(pos, tg.x*FixedScale, tg.y*FixedScale)
		}
		g.Views, g.Positions = append(g.Views, ids), append(g.Positions, pos)
	}

	var buf bytes.Buffer
	writeRows := func(name string, rows int, row func(i int) any, last bool) {
		fmt.Fprintf(&buf, "  %q: [\n", name)
		for i := range rows {
			b, _ := json.Marshal(row(i))
			sep := ","
			if i == rows-1 {
				sep = ""
			}
			fmt.Fprintf(&buf, "    %s%s\n", b, sep)
		}
		if last {
			buf.WriteString("  ]\n")
		} else {
			buf.WriteString("  ],\n")
		}
	}
	buf.WriteString("{\n")
	writeRows("snapshots", len(g.Snapshots), func(i int) any { return g.Snapshots[i] }, false)
	writeRows("views", len(g.Views), func(i int) any { return g.Views[i] }, false)
	writeRows("positions", len(g.Positions), func(i int) any { return g.Positions[i] }, true)
	buf.WriteString("}\n")
	got := buf.Bytes()

	path := filepath.Join(sharedDir, "testdata", "rewind.golden.json")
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
		t.Fatal("le rembobinage a changé : relancer avec -update si c'est voulu, puis vérifier le client")
	}
}
