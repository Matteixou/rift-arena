package game

import "encoding/binary"

// Compensation de lag : le client affiche les autres joueurs un peu dans le
// passé (interpolation), et dit dans chaque input quel instant il voyait. Le
// serveur garde la fin de chaque tick pendant 1 s et juge un tir contre les
// positions de cet instant, reconstituées comme le client les a dessinées
// (Interpolator.sample côté TypeScript).

// teleportTenths est l'écart entre deux ticks (en dixièmes d'unité) au-delà
// duquel le client n'interpole pas : c'est une réapparition. Même valeur que
// TELEPORT dans client/src/net/interpolation.ts.
const teleportTenths = 1000

// histPlayer est un joueur tel que le snapshot d'un tick l'a montré.
type histPlayer struct {
	id    PlayerID
	x, y  int32
	alive bool
	life  uint32
}

// histEntry est l'état des joueurs à la fin d'un tick.
type histEntry struct {
	tick    uint32 // 0 : case encore vide
	players []histPlayer
}

func (e *histEntry) find(id PlayerID) (histPlayer, bool) {
	for _, h := range e.players {
		if h.id == id {
			return h, true
		}
	}
	return histPlayer{}, false
}

// record garde l'état de fin du tick dans l'historique circulaire, qui couvre
// une seconde plus le tick courant. Les tranches sont réutilisées.
func (w *World) record() {
	if len(w.history) == 0 { // aussi vide, pas nil, dans le clone d'un monde neuf
		w.history = make([]histEntry, w.rules.TickRate+1)
	}
	e := &w.history[int(w.tick%uint32(len(w.history)))]
	e.tick = w.tick
	e.players = e.players[:0]
	for _, p := range w.players {
		e.players = append(e.players, histPlayer{id: p.ID, x: p.X, y: p.Y, alive: p.Alive, life: p.life})
	}
}

// entry rend l'état de fin du tick, s'il est encore dans l'historique.
func (w *World) entry(tick uint32) *histEntry {
	if tick == 0 || len(w.history) == 0 {
		return nil
	}
	e := &w.history[int(tick%uint32(len(w.history)))]
	if e.tick != tick {
		return nil
	}
	return e
}

// viewTime rend l'instant, en ticks fractionnaires, contre lequel juger les
// tirs de l'input, borné par Rules.MaxRewind. ok est faux quand le tir se
// juge au présent : pas d'instant donné, ou un instant qui n'est pas passé.
func (w *World) viewTime(in Input) (t float64, ok bool) {
	// Comparer avant de soustraire : les ticks sont des entiers non signés.
	if in.ViewTick == 0 || in.ViewTick >= w.tick {
		return 0, false
	}
	t = float64(in.ViewTick) + float64(in.ViewFrac)/256
	oldest := float64(w.tick) - w.rules.MaxRewind*float64(w.rules.TickRate)
	return max(t, oldest), true
}

// targets rend les joueurs touchables par le tireur, à la position où il les
// voyait. Un joueur n'est touchable que vivant maintenant et dans la même vie
// qu'à l'instant vu : on ne tue pas quelqu'un qui est déjà mort et revenu.
func (w *World) targets(shooter *Player, in Input) []target {
	out := make([]target, 0, len(w.players))
	var a, b *histEntry
	var f float64
	if t, ok := w.viewTime(in); ok {
		base := uint32(t)
		a, f = w.entry(base), t-float64(base)
		if f > 0 {
			b = w.entry(base + 1)
		}
	}
	for _, p := range w.players {
		if p == shooter || !p.Alive {
			continue
		}
		if a == nil { // instant hors de l'historique : on juge au présent
			out = append(out, target{p: p, x: float64(p.X) / FixedScale, y: float64(p.Y) / FixedScale})
			continue
		}
		if x, y, ok := rewound(a, b, f, p); ok {
			out = append(out, target{p: p, x: x / FixedScale, y: y / FixedScale})
		}
	}
	return out
}

// rewound rend la position du joueur p, en dixièmes, à la fraction f entre
// les fins des ticks a et b, avec les règles de l'interpolation du client :
// pas d'interpolation sans tick suivant, à la mort ou à la réapparition, ni
// après une téléportation.
func rewound(a, b *histEntry, f float64, p *Player) (x, y float64, ok bool) {
	ha, found := a.find(p.ID)
	if !found || !ha.alive || ha.life != p.life {
		return 0, 0, false
	}
	x, y = float64(ha.x), float64(ha.y)
	if b == nil {
		return x, y, true
	}
	hb, found := b.find(p.ID)
	if !found || hb.alive != ha.alive || abs32(hb.x-ha.x)+abs32(hb.y-ha.y) > teleportTenths {
		return x, y, true
	}
	return x + float64(hb.x-ha.x)*f, y + float64(hb.y-ha.y)*f, true
}

func abs32(v int32) int32 {
	if v < 0 {
		return -v
	}
	return v
}

// appendHistory ajoute l'historique à l'empreinte du monde.
func (w *World) appendHistory(b []byte) []byte {
	b = binary.LittleEndian.AppendUint32(b, uint32(len(w.history)))
	for _, e := range w.history {
		b = binary.LittleEndian.AppendUint32(b, e.tick)
		b = binary.LittleEndian.AppendUint32(b, uint32(len(e.players)))
		for _, h := range e.players {
			b = binary.LittleEndian.AppendUint16(b, uint16(h.id))
			b = binary.LittleEndian.AppendUint32(b, uint32(h.x))
			b = binary.LittleEndian.AppendUint32(b, uint32(h.y))
			b = append(b, boolByte(h.alive))
			b = binary.LittleEndian.AppendUint32(b, h.life)
		}
	}
	return b
}
