package main

import (
	"math"

	"riftarena/internal/game"
	"riftarena/internal/protocol"
)

// brain décide de l'input d'un bot à partir du dernier snapshot : il va vers
// le joueur vivant le plus proche par le plus court chemin entre les tuiles,
// et tire à l'arme choisie dès qu'il le voit à portée.
type brain struct {
	m        *game.Map
	move     game.MoveParams
	weapon   uint8
	reach    float64 // distance de tir, en unités
	route    []game.Point
	sinceMap int // inputs depuis le dernier calcul de chemin

	// Prédiction, comme le client : position du serveur, plus les inputs
	// qu'il n'a pas encore appliqués.
	pending []game.Input

	kills, deaths, snapshots int // compteurs pour le bilan
}

const repathEvery = 30 // inputs (0,5 s)

func newBrain(m *game.Map, rules *game.Rules, weapon uint8) *brain {
	w := rules.Weapons[weapon]
	return &brain{m: m, move: rules.Move, weapon: weapon, reach: w.Range * 0.8, sinceMap: repathEvery}
}

// decide rend le prochain input (sans numéro) d'après le snapshot, vu par
// le joueur self. Le bot vise les positions du dernier snapshot, sans
// interpolation : c'est l'instant vu qu'il donne à la compensation de lag.
func (b *brain) decide(snap *protocol.Snapshot, self uint16) game.Input {
	in := game.Input{Weapon: b.weapon, ViewTick: snap.Tick}
	var me *protocol.PlayerState
	for i := range snap.Players {
		if snap.Players[i].ID == self {
			me = &snap.Players[i]
		}
	}
	if me == nil || me.Flags&protocol.FlagDead != 0 || snap.Phase != game.PhasePlaying {
		b.route = nil
		return in
	}
	x, y := b.predict(me, snap.LastSeq)

	target, best := (*protocol.PlayerState)(nil), math.Inf(1)
	for i := range snap.Players {
		p := &snap.Players[i]
		if p.ID == self || p.Flags&protocol.FlagDead != 0 {
			continue
		}
		if d := math.Hypot(float64(p.X)-float64(x), float64(p.Y)-float64(y)); d < best {
			target, best = p, d
		}
	}
	if target == nil {
		return in
	}

	ox, oy := float64(x)/game.FixedScale, float64(y)/game.FixedScale
	dx, dy := float64(target.X)/game.FixedScale-ox, float64(target.Y)/game.FixedScale-oy
	dist := math.Hypot(dx, dy)
	in.Angle = game.RadiansToAngle(math.Atan2(dy, dx))
	if dist > 0 && dist < b.reach && b.m.RaycastWalls(ox, oy, dx/dist, dy/dist, dist) >= dist-1 {
		in.Buttons = game.ButtonFire
		return in
	}

	if b.sinceMap++; b.sinceMap >= repathEvery || len(b.route) == 0 {
		b.sinceMap = 0
		b.route = findPath(b.m, x, y, int32(target.X), int32(target.Y))
	}
	const near = 20 // dixièmes d'unité
	for len(b.route) > 0 && abs(b.route[0].X-x) <= near && abs(b.route[0].Y-y) <= near {
		b.route = b.route[1:]
	}
	if len(b.route) > 0 {
		w := b.route[0]
		// Les deux axes visent le centre de la tuile suivante : dans un virage,
		// le bot se recentre dans le couloir au lieu de buter contre le coin.
		switch {
		case w.X-x > near:
			in.Buttons |= game.ButtonRight
		case x-w.X > near:
			in.Buttons |= game.ButtonLeft
		}
		switch {
		case w.Y-y > near:
			in.Buttons |= game.ButtonDown
		case y-w.Y > near:
			in.Buttons |= game.ButtonUp
		}
	}
	return in
}

// count compte les éliminations et les morts annoncées par un snapshot.
func (b *brain) count(snap *protocol.Snapshot, self uint16) {
	b.snapshots++
	for _, e := range snap.Events {
		if e.Kind != game.EventKill {
			continue
		}
		if e.Actor == self {
			b.kills++
		}
		if e.Target == self {
			b.deaths++
		}
	}
}

// sent mémorise un input envoyé, pour la prédiction.
func (b *brain) sent(in game.Input) {
	b.pending = append(b.pending, in)
	if len(b.pending) > 120 {
		b.pending = b.pending[1:]
	}
}

func (b *brain) predict(me *protocol.PlayerState, lastSeq uint32) (int32, int32) {
	for len(b.pending) > 0 && b.pending[0].Seq <= lastSeq {
		b.pending = b.pending[1:]
	}
	x, y := int32(me.X), int32(me.Y)
	for _, in := range b.pending {
		x, y = game.Move(b.m, b.move, x, y, in.Buttons)
	}
	return x, y
}

// findPath rend les centres des tuiles (en dixièmes) à traverser de (ax, ay)
// à (bx, by), en largeur d'abord sur les tuiles où l'on peut marcher. Le
// chemin est vide si la cible est inaccessible ou dans la même tuile.
func findPath(m *game.Map, ax, ay, bx, by int32) []game.Point {
	ts := m.TileSize
	start := [2]int{int(ax / ts), int(ay / ts)}
	goal := [2]int{int(bx / ts), int(by / ts)}
	from := map[[2]int][2]int{start: start}
	queue := [][2]int{start}
	for len(queue) > 0 && queue[0] != goal {
		c := queue[0]
		queue = queue[1:]
		for _, n := range [][2]int{{c[0] + 1, c[1]}, {c[0] - 1, c[1]}, {c[0], c[1] + 1}, {c[0], c[1] - 1}} {
			if _, seen := from[n]; !seen && !m.BlocksMove(n[0], n[1]) {
				from[n] = c
				queue = append(queue, n)
			}
		}
	}
	if _, ok := from[goal]; !ok {
		return nil
	}
	var out []game.Point
	for c := goal; c != start; c = from[c] {
		out = append(out, game.Point{X: int32(c[0])*ts + ts/2, Y: int32(c[1])*ts + ts/2})
	}
	for i, j := 0, len(out)-1; i < j; i, j = i+1, j-1 {
		out[i], out[j] = out[j], out[i]
	}
	return out
}

func abs(v int32) int32 {
	if v < 0 {
		return -v
	}
	return v
}
