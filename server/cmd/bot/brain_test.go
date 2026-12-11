package main

import (
	"path/filepath"
	"testing"

	"riftarena/internal/assets"
	"riftarena/internal/game"
	"riftarena/internal/protocol"
)

func load(t *testing.T) (*game.Rules, *game.Map) {
	t.Helper()
	rules, arena, err := assets.Load(filepath.Join("..", "..", "..", "shared"))
	if err != nil {
		t.Fatal(err)
	}
	return rules, arena
}

func snapshot(me, target game.Point, seq uint32) *protocol.Snapshot {
	return &protocol.Snapshot{
		Tick:    1000 + seq,
		LastSeq: seq,
		Phase:   game.PhasePlaying,
		Players: []protocol.PlayerState{
			{ID: 1, X: int16(me.X), Y: int16(me.Y)},
			{ID: 2, X: int16(target.X), Y: int16(target.Y)},
		},
	}
}

// Depuis chaque point d'apparition, le bot rejoint chacun des autres et finit
// par tirer : il ne reste coincé ni contre un mur ni contre une caisse.
func TestBotReachesEverySpawn(t *testing.T) {
	rules, arena := load(t)
	for i, from := range arena.Spawns {
		for j, to := range arena.Spawns {
			if i == j {
				continue
			}
			b := newBrain(arena, rules, 1)
			me := from
			var seq uint32
			fired := false
			for range 60 * 60 { // une minute d'inputs
				in := b.decide(snapshot(me, to, seq), 1)
				if in.ViewTick != 1000+seq {
					t.Fatalf("tick vu %d : le bot voit le dernier snapshot, %d", in.ViewTick, 1000+seq)
				}
				seq++
				in.Seq = seq
				b.sent(in)
				if in.Buttons.Has(game.ButtonFire) {
					fired = true
					break
				}
				me.X, me.Y = game.Move(arena, rules.Move, me.X, me.Y, in.Buttons)
			}
			if !fired {
				t.Fatalf("apparition %d → %d : bloqué en (%d, %d)", i, j, me.X, me.Y)
			}
		}
	}
}

func TestBotIdlesWhenNothingToDo(t *testing.T) {
	rules, arena := load(t)
	b := newBrain(arena, rules, 2)
	a, c := arena.Spawns[0], arena.Spawns[1]

	end := snapshot(a, c, 0)
	end.Phase = game.PhaseIntermission
	dead := snapshot(a, c, 0)
	dead.Players[0].Flags = protocol.FlagDead
	alone := snapshot(a, c, 0)
	alone.Players = alone.Players[:1]
	gone := snapshot(a, c, 0)
	gone.Players[1].Flags = protocol.FlagDead
	missing := snapshot(a, c, 0)

	for name, tc := range map[string]struct {
		snap *protocol.Snapshot
		self uint16
	}{
		"intermission": {end, 1}, "mort": {dead, 1}, "seul": {alone, 1},
		"cible morte": {gone, 1}, "absent du snapshot": {missing, 9},
	} {
		if in := b.decide(tc.snap, tc.self); in.Buttons != 0 || in.Weapon != 2 {
			t.Errorf("%s : input %+v", name, in)
		}
	}
}

// La prédiction rejoue les inputs que le serveur n'a pas encore appliqués.
func TestBotPredictsUnacknowledgedInputs(t *testing.T) {
	rules, arena := load(t)
	b := newBrain(arena, rules, 0)
	start := arena.Spawns[0]
	for seq := uint32(1); seq <= 3; seq++ {
		b.sent(game.Input{Seq: seq, Buttons: game.ButtonRight})
	}
	me := protocol.PlayerState{X: int16(start.X), Y: int16(start.Y)}
	x, _ := b.predict(&me, 1) // le serveur a appliqué l'input 1
	want := start.X
	for range 2 {
		want, _ = game.Move(arena, rules.Move, want, start.Y, game.ButtonRight)
	}
	if x != want || len(b.pending) != 2 {
		t.Fatalf("x = %d, attendu %d (%d inputs en attente)", x, want, len(b.pending))
	}
	for i := range 200 {
		b.sent(game.Input{Seq: uint32(10 + i)})
	}
	if len(b.pending) != 120 {
		t.Fatalf("%d inputs en attente, plafond 120", len(b.pending))
	}
}

func TestFindPath(t *testing.T) {
	_, arena := load(t)
	a := arena.Spawns[0]
	if p := findPath(arena, a.X, a.Y, a.X, a.Y); len(p) != 0 {
		t.Fatalf("même tuile : %d étapes", len(p))
	}
	ts := arena.TileSize
	if p := findPath(arena, a.X, a.Y, ts/2, ts/2); p != nil { // coin de la carte : un mur
		t.Fatalf("cible dans un mur : %d étapes", len(p))
	}
}

func TestBotCountsKillsAndDeaths(t *testing.T) {
	rules, arena := load(t)
	b := newBrain(arena, rules, 0)
	b.count(&protocol.Snapshot{Events: []protocol.Event{
		{Kind: game.EventKill, Actor: 1, Target: 2},
		{Kind: game.EventKill, Actor: 3, Target: 1},
		{Kind: game.EventHit, Actor: 1, Target: 2},
	}}, 1)
	if b.kills != 1 || b.deaths != 1 || b.snapshots != 1 {
		t.Fatalf("kills %d, morts %d, snapshots %d", b.kills, b.deaths, b.snapshots)
	}
}
