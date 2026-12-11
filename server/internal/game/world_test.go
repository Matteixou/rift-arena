package game

import (
	"bytes"
	"errors"
	"math"
	"testing"
)

func TestNewWorldRejectsInconsistentConfig(t *testing.T) {
	rules := loadRules(t)
	m := asciiMap(t, openRows...)
	tooFast, tooWide := *rules, *rules
	tooFast.Move.Step = m.TileSize
	tooWide.Move.Half = m.TileSize / 2
	empty := asciiMap(t, "###", "#.#", "###")
	for name, cfg := range map[string]Config{
		"sans carte":       {Rules: rules},
		"sans règles":      {Map: m},
		"sans apparition":  {Map: empty, Rules: rules},
		"pas trop grand":   {Map: m, Rules: &tooFast},
		"joueur trop gros": {Map: m, Rules: &tooWide},
	} {
		t.Run(name, func(t *testing.T) {
			defer func() {
				if recover() == nil {
					t.Fatal("panique attendue")
				}
			}()
			NewWorld(cfg)
		})
	}
}

func TestPlayersJoinAndLeave(t *testing.T) {
	w := newWorld(t, loadRules(t))
	for _, id := range []PlayerID{3, 1, 2} {
		if err := w.AddPlayer(id, "joueur"); err != nil {
			t.Fatal(err)
		}
	}
	if err := w.AddPlayer(2, "doublon"); !errors.Is(err, ErrPlayerExists) {
		t.Fatalf("doublon accepté : %v", err)
	}
	players := w.Players()
	if len(players) != 3 || players[0].ID != 1 || players[2].ID != 3 {
		t.Fatalf("joueurs non triés : %+v", players)
	}
	if !players[0].Alive || players[0].Health != 100 || !players[0].Protected() {
		t.Fatalf("un nouveau joueur apparaît vivant et protégé : %+v", players[0])
	}
	if n := countEvents(w.DrainEvents(), EventSpawn); n != 3 {
		t.Fatalf("%d apparitions au lieu de 3", n)
	}
	if len(w.DrainEvents()) != 0 {
		t.Fatal("DrainEvents doit vider la file")
	}

	// Les copies rendues sont indépendantes du monde.
	players[0].Ammo[0] = -1
	if p, _ := w.Player(1); p.Ammo[0] != 12 {
		t.Fatal("Players doit rendre des copies")
	}

	w.RemovePlayer(2)
	w.RemovePlayer(42)
	if _, ok := w.Player(2); ok || len(w.Players()) != 2 {
		t.Fatal("le joueur 2 devait partir")
	}
	w.ApplyInput(42, Input{Buttons: ButtonFire}) // joueur inconnu : sans effet
}

func TestApplyInputMovesOneStep(t *testing.T) {
	w := newWorld(t, loadRules(t))
	p := addReady(t, w, 1, 480, 150)
	w.ApplyInput(1, Input{Buttons: ButtonRight | ButtonUp, Angle: 1234})
	if p.X != 4800+28 || p.Y != 1500-28 || p.Angle != 1234 {
		t.Fatalf("(%d, %d) angle %d", p.X, p.Y, p.Angle)
	}
}

func shortRounds(t *testing.T, duration, intermission float64) *World {
	t.Helper()
	rules := *loadRules(t)
	rules.Round = RoundRules{Duration: duration, Intermission: intermission}
	return newWorld(t, &rules)
}

func TestRoundLifecycle(t *testing.T) {
	w := shortRounds(t, 1, 0.5)
	a := addReady(t, w, 1, 100, 100)
	b := addReady(t, w, 2, 400, 100)
	w.damage(b, a, 100)
	w.DrainEvents()

	if w.LastRound().Round != 0 {
		t.Fatal("aucune manche terminée : résultat vide attendu")
	}
	seed1 := w.RoundSeed()
	idle(w, seconds(w, 1))
	if w.Phase() != PhaseIntermission || countEvents(w.DrainEvents(), EventRoundEnd) != 1 {
		t.Fatalf("fin de manche attendue après 1 s (phase %d)", w.Phase())
	}
	if r := w.LastRound(); r.Round != 1 || r.Seed != seed1 || len(r.Scores) != 2 || r.Scores[0].Kills != 1 {
		t.Fatalf("résultat de la manche 1 : %+v", r)
	}
	if top := w.Scoreboard()[0]; top.ID != 1 || top.Kills != 1 {
		t.Fatalf("classement : %+v", w.Scoreboard())
	}
	if left := w.PhaseTimeLeft(); math.Abs(left-0.5) > 1e-9 {
		t.Fatalf("écran de fin : %v s restantes", left)
	}

	// Pendant l'écran de fin, on bouge mais on ne tire pas.
	x := a.X
	hold(w, 1, Input{Buttons: ButtonFire | ButtonRight, Weapon: rifle}, 3)
	if countEvents(w.DrainEvents(), EventShot) != 0 || a.X == x {
		t.Fatal("écran de fin : déplacement sans tir attendu")
	}

	seed := w.RoundSeed()
	idle(w, seconds(w, 0.5)-3) // les 3 ticks de déplacement comptent dans l'écran de fin
	if w.Phase() != PhasePlaying || w.Round() != 2 || countEvents(w.DrainEvents(), EventRoundStart) != 1 {
		t.Fatalf("manche 2 attendue (phase %d, manche %d)", w.Phase(), w.Round())
	}
	if w.RoundSeed() == seed {
		t.Fatal("chaque manche a sa propre graine")
	}
	for _, p := range w.Players() {
		if p.Kills != 0 || p.Deaths != 0 || !p.Alive || p.Health != 100 {
			t.Fatalf("scores et vies remis à zéro attendus : %+v", p)
		}
	}
	if math.Abs(w.PhaseTimeLeft()-1) > 1e-9 {
		t.Fatalf("nouvelle manche : %v s", w.PhaseTimeLeft())
	}
}

func TestRoundWithoutIntermission(t *testing.T) {
	w := shortRounds(t, 1, 0)
	a := addReady(t, w, 1, 100, 100)
	a.Kills = 4
	seed := w.RoundSeed()
	w.DrainEvents()
	idle(w, seconds(w, 1))
	ev := w.DrainEvents()
	if w.Phase() != PhasePlaying || w.Round() != 2 ||
		countEvents(ev, EventRoundEnd) != 1 || countEvents(ev, EventRoundStart) != 1 {
		t.Fatalf("enchaînement direct attendu : manche %d, %+v", w.Round(), ev)
	}
	// Les scores sont déjà remis à zéro, mais le résultat de la manche 1 reste.
	if r := w.LastRound(); a.Kills != 0 || r.Round != 1 || r.Seed != seed || r.Scores[0].Kills != 4 {
		t.Fatalf("résultat figé à la fin de manche attendu : %+v", r)
	}
}

func TestScoreboardOrder(t *testing.T) {
	w := newWorld(t, loadRules(t))
	for id, s := range map[PlayerID][2]int{1: {3, 2}, 2: {3, 1}, 3: {5, 5}} {
		p := addReady(t, w, id, 100, 100)
		p.Kills, p.Deaths = s[0], s[1]
	}
	board := w.Scoreboard()
	if board[0].ID != 3 || board[1].ID != 2 || board[2].ID != 1 {
		t.Fatalf("ordre attendu 3, 2, 1 : %+v", board)
	}
}

func TestCloneIsIndependent(t *testing.T) {
	w := newWorld(t, loadRules(t))
	addReady(t, w, 1, 100, 100)
	addReady(t, w, 2, 400, 100)
	idle(w, 3) // un historique à copier
	c := w.Clone()
	if !bytes.Equal(w.Hash(), c.Hash()) {
		t.Fatal("un clone a la même empreinte")
	}
	before := c.Hash()
	hold(w, 1, Input{Buttons: ButtonFire | ButtonDown, Weapon: rifle}, 10)
	if bytes.Equal(w.Hash(), before) {
		t.Fatal("l'empreinte doit changer avec l'état")
	}
	if !bytes.Equal(c.Hash(), before) {
		t.Fatal("modifier le monde ne doit pas toucher son clone")
	}
	if p, _ := c.Player(1); p.Ammo[rifle] != 30 {
		t.Fatal("les chargeurs du clone sont partagés")
	}
	if c.Rules() != w.Rules() || c.Map() != w.Map() {
		t.Fatal("règles et carte, immuables, sont partagées")
	}
}

func TestCloneOfANewWorldSteps(t *testing.T) {
	w := newWorld(t, loadRules(t))
	addReady(t, w, 1, 100, 100)
	c := w.Clone() // pas encore d'historique
	idle(w, 2)
	idle(c, 2)
	if !bytes.Equal(w.Hash(), c.Hash()) {
		t.Fatal("un clone qui avance comme l'original doit garder la même empreinte")
	}
}

// TestReplayIsDeterministic joue 3 min et quelques secondes de partie à 6 bots
// sur la vraie carte, deux fois : même graine et mêmes inputs donnent le même
// état final, bit pour bit. Les inputs sont générés plutôt qu'enregistrés : le
// rejeu de vraies parties (US-13) viendra avec l'enregistrement côté salon.
func TestReplayIsDeterministic(t *testing.T) {
	rules, arena := loadRules(t), loadArena(t)
	run := func(seed uint64) ([]byte, int, int) {
		w := NewWorld(Config{Seed: seed, Map: arena, Rules: rules})
		for id := PlayerID(1); id <= 6; id++ {
			if err := w.AddPlayer(id, "bot"); err != nil {
				t.Fatal(err)
			}
		}
		bots := NewRNG(7) // inputs des bots : indépendants de la graine du monde
		buttons := map[PlayerID]Buttons{}
		kills, rounds := 0, 0
		for range seconds(w, rules.Round.Duration+5) {
			for _, p := range w.Players() {
				if bots.Intn(20) == 0 {
					buttons[p.ID] = Buttons(bots.Intn(16))
				}
				in := Input{
					Buttons: buttons[p.ID],
					Angle:   aimAtNearest(w, p) + uint16(bots.Intn(2000)) - 1000,
					Weapon:  uint8(p.ID % 3),
					// Instant vu varié : présent, rembobiné, borné, futur.
					ViewTick: w.Tick() + 1 - uint32(bots.Intn(12)),
					ViewFrac: uint8(bots.Intn(256)),
				}
				// Gâchette enfoncée au premier input du tick, relâchée au second :
				// les armes semi-automatiques tirent aussi à leur cadence.
				for i := range rules.InputsPerTick() {
					if i == 0 {
						in.Buttons |= ButtonFire
					} else {
						in.Buttons &^= ButtonFire
					}
					w.ApplyInput(p.ID, in)
				}
			}
			w.Step(1 / float64(rules.TickRate))
			ev := w.DrainEvents()
			kills += countEvents(ev, EventKill)
			rounds += countEvents(ev, EventRoundEnd)
		}
		return w.Hash(), kills, rounds
	}

	a, kills, rounds := run(42)
	b, _, _ := run(42)
	if !bytes.Equal(a, b) {
		t.Fatalf("rejeu non déterministe : %x != %x", a, b)
	}
	if kills < 10 || rounds != 1 {
		t.Fatalf("%d éliminations et %d fins de manche : la partie doit éprouver le combat", kills, rounds)
	}
	if c, _, _ := run(43); bytes.Equal(a, c) {
		t.Fatal("une autre graine doit donner une autre partie")
	}
}

func aimAtNearest(w *World, self Player) uint16 {
	best, angle := math.Inf(1), 0.0
	for _, o := range w.Players() {
		if o.ID == self.ID || !o.Alive {
			continue
		}
		dx, dy := float64(o.X-self.X), float64(o.Y-self.Y)
		if d := dx*dx + dy*dy; d < best {
			best, angle = d, math.Atan2(dy, dx)
		}
	}
	return RadiansToAngle(angle)
}

func TestRNG(t *testing.T) {
	a, b := NewRNG(9), NewRNG(9)
	for range 100 {
		if a.Uint64() != b.Uint64() {
			t.Fatal("même graine, même suite")
		}
		if f := a.Float64(); f < 0 || f >= 1 {
			t.Fatalf("Float64 hors de [0, 1) : %v", f)
		}
		b.Float64()
	}
	defer func() {
		if recover() == nil {
			t.Fatal("Intn(0) doit paniquer")
		}
	}()
	a.Intn(0)
}

// BenchmarkTick mesure un tick complet à 10 joueurs qui tirent : le budget du
// cahier des charges est de 5 ms sur l'instance gratuite (0,1 vCPU).
func BenchmarkTick(b *testing.B) {
	rules, arena := loadRules(b), loadArena(b)
	w := NewWorld(Config{Seed: 1, Map: arena, Rules: rules})
	for id := PlayerID(1); id <= 10; id++ {
		if err := w.AddPlayer(id, "bot"); err != nil {
			b.Fatal(err)
		}
	}
	dt := 1 / float64(rules.TickRate)
	b.ResetTimer()
	for i := range b.N {
		for _, p := range w.Players() {
			in := Input{Buttons: Buttons(i%16) | ButtonFire, Angle: aimAtNearest(w, p), Weapon: rifle}
			w.ApplyInput(p.ID, in)
			w.ApplyInput(p.ID, in)
		}
		w.Step(dt)
		w.DrainEvents()
	}
}
