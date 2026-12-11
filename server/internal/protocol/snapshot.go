package protocol

import (
	"encoding/binary"
	"math"

	"riftarena/internal/game"
)

// Drapeaux d'un joueur dans le snapshot.
const (
	FlagFiring    uint8 = 1 << 0 // a tiré pendant ce tick
	FlagReloading uint8 = 1 << 1
	FlagDead      uint8 = 1 << 2
	FlagProtected uint8 = 1 << 3 // invulnérable après son apparition
)

// PlayerState est un joueur tel que le voit le client (10 octets).
type PlayerState struct {
	ID     uint16 `json:"id"`
	X      int16  `json:"x"` // dixièmes d'unité
	Y      int16  `json:"y"`
	Angle  uint8  `json:"angle"` // 256 directions
	Health uint8  `json:"health"`
	Weapon uint8  `json:"weapon"`
	Flags  uint8  `json:"flags"`
}

// Event est un événement du tick, quantifié pour le réseau.
type Event struct {
	Kind     game.EventKind `json:"kind"`
	Actor    uint16         `json:"actor"`
	Target   uint16         `json:"target"`
	Angle    uint16         `json:"angle"`
	Weapon   uint8          `json:"weapon"`
	Distance uint16         `json:"distance"` // unités
	Damage   uint8          `json:"damage"`
}

// Snapshot est l'état du monde envoyé à un joueur à chaque tick.
type Snapshot struct {
	Tick     uint32
	LastSeq  uint32     // dernier input du destinataire appliqué par le serveur
	Phase    game.Phase // manche en cours ou écran de fin
	TimeLeft uint16     // temps restant de la phase, en dixièmes de seconde
	Ammo     uint8      // balles dans le chargeur de l'arme du destinataire
	Players  []PlayerState
	Events   []Event
}

const (
	snapshotHeaderSize = 14 // type, tick, lastSeq, phase, timeLeft, ammo, nombre de joueurs
	playerStateSize    = 10
)

// BuildSnapshot construit la partie commune du snapshot d'un tick. LastSeq et
// Ammo, propres à chaque destinataire, restent à remplir.
//
// Pour tenir le budget de 200 octets à 10 joueurs, les plombs d'un même tir
// sont fusionnés en un seul événement (angle moyen, plus longue traînée) et
// les impacts d'un même tireur sur une même cible sont additionnés.
func BuildSnapshot(w *game.World, events []game.Event) Snapshot {
	s := Snapshot{
		Tick:     w.Tick(),
		Phase:    w.Phase(),
		TimeLeft: clampU16(math.Ceil(w.PhaseTimeLeft() * 10)),
		Events:   mergeEvents(events),
	}
	fired := map[game.PlayerID]bool{}
	for _, e := range events {
		if e.Kind == game.EventShot {
			fired[e.Actor] = true
		}
	}
	players := w.Players()
	s.Players = make([]PlayerState, len(players))
	for i, p := range players {
		var flags uint8
		if fired[p.ID] {
			flags |= FlagFiring
		}
		if p.Reloading() {
			flags |= FlagReloading
		}
		if !p.Alive {
			flags |= FlagDead
		}
		if p.Protected() {
			flags |= FlagProtected
		}
		s.Players[i] = PlayerState{
			ID:     uint16(p.ID),
			X:      clampI16(p.X),
			Y:      clampI16(p.Y),
			Angle:  AngleToByte(p.Angle),
			Health: clampU8(math.Ceil(p.Health)),
			Weapon: p.Weapon,
			Flags:  flags,
		}
	}
	return s
}

func mergeEvents(events []game.Event) []Event {
	out := make([]Event, 0, len(events))
	type pair struct{ a, t game.PlayerID }
	shots := map[game.PlayerID]int{}   // tireur → index de son tir dans out
	pellets := map[game.PlayerID]int{} // plombs fusionnés
	offsets := map[game.PlayerID]int{} // somme des écarts d'angle au premier plomb
	hits := map[pair]int{}
	for _, e := range events {
		switch e.Kind {
		case game.EventShot:
			if i, ok := shots[e.Actor]; ok {
				offsets[e.Actor] += int(int16(e.Angle - out[i].Angle))
				pellets[e.Actor]++
				out[i].Distance = max(out[i].Distance, clampU16(e.Distance))
				continue
			}
			shots[e.Actor] = len(out)
			pellets[e.Actor] = 1
			out = append(out, Event{Kind: e.Kind, Actor: uint16(e.Actor), Angle: e.Angle,
				Weapon: e.Weapon, Distance: clampU16(e.Distance)})
		case game.EventHit:
			k := pair{e.Actor, e.Target}
			if i, ok := hits[k]; ok {
				out[i].Damage = clampU8(float64(out[i].Damage) + e.Damage)
				continue
			}
			hits[k] = len(out)
			out = append(out, Event{Kind: e.Kind, Actor: uint16(e.Actor), Target: uint16(e.Target),
				Damage: clampU8(e.Damage)})
		default:
			out = append(out, Event{Kind: e.Kind, Actor: uint16(e.Actor), Target: uint16(e.Target)})
		}
	}
	// Angle moyen des plombs, calculé par rapport au premier pour éviter le
	// passage de 65535 à 0.
	for actor, i := range shots {
		if n := pellets[actor]; n > 1 {
			out[i].Angle += uint16(int16(offsets[actor] / n))
		}
	}
	return out
}

// eventSize est la taille d'un événement, type compris.
func eventSize(k game.EventKind) int {
	switch k {
	case game.EventShot:
		return 8
	case game.EventHit:
		return 6
	case game.EventKill:
		return 5
	case game.EventSpawn:
		return 3
	case game.EventRoundEnd, game.EventRoundStart:
		return 1
	default:
		return 0
	}
}

// AppendSnapshot ajoute le snapshot s à b.
func AppendSnapshot(b []byte, s *Snapshot) []byte {
	b = append(b, MsgSnapshot)
	b = binary.LittleEndian.AppendUint32(b, s.Tick)
	b = binary.LittleEndian.AppendUint32(b, s.LastSeq)
	b = append(b, byte(s.Phase))
	b = binary.LittleEndian.AppendUint16(b, s.TimeLeft)
	b = append(b, s.Ammo, byte(len(s.Players)))
	for _, p := range s.Players {
		b = binary.LittleEndian.AppendUint16(b, p.ID)
		b = binary.LittleEndian.AppendUint16(b, uint16(p.X))
		b = binary.LittleEndian.AppendUint16(b, uint16(p.Y))
		b = append(b, p.Angle, p.Health, p.Weapon, p.Flags)
	}
	b = append(b, byte(len(s.Events)))
	for _, e := range s.Events {
		b = append(b, byte(e.Kind))
		switch e.Kind {
		case game.EventShot:
			b = binary.LittleEndian.AppendUint16(b, e.Actor)
			b = binary.LittleEndian.AppendUint16(b, e.Angle)
			b = append(b, e.Weapon)
			b = binary.LittleEndian.AppendUint16(b, e.Distance)
		case game.EventHit:
			b = binary.LittleEndian.AppendUint16(b, e.Actor)
			b = binary.LittleEndian.AppendUint16(b, e.Target)
			b = append(b, e.Damage)
		case game.EventKill:
			b = binary.LittleEndian.AppendUint16(b, e.Actor)
			b = binary.LittleEndian.AppendUint16(b, e.Target)
		case game.EventSpawn:
			b = binary.LittleEndian.AppendUint16(b, e.Actor)
		}
	}
	return b
}

// SnapshotSize rend la taille encodée de s, sans l'encoder.
func SnapshotSize(s *Snapshot) int {
	n := snapshotHeaderSize + playerStateSize*len(s.Players) + 1
	for _, e := range s.Events {
		n += eventSize(e.Kind)
	}
	return n
}

func decodeSnapshot(r *reader) (Snapshot, error) {
	s := Snapshot{Tick: r.u32(), LastSeq: r.u32(), Phase: game.Phase(r.u8()), TimeLeft: r.u16(), Ammo: r.u8()}
	n := int(r.u8())
	s.Players = make([]PlayerState, 0, n)
	for range n {
		s.Players = append(s.Players, PlayerState{
			ID: r.u16(), X: int16(r.u16()), Y: int16(r.u16()),
			Angle: r.u8(), Health: r.u8(), Weapon: r.u8(), Flags: r.u8(),
		})
	}
	n = int(r.u8())
	s.Events = make([]Event, 0, n)
	for range n {
		e := Event{Kind: game.EventKind(r.u8())}
		switch e.Kind {
		case game.EventShot:
			e.Actor, e.Angle, e.Weapon, e.Distance = r.u16(), r.u16(), r.u8(), r.u16()
		case game.EventHit:
			e.Actor, e.Target, e.Damage = r.u16(), r.u16(), r.u8()
		case game.EventKill:
			e.Actor, e.Target = r.u16(), r.u16()
		case game.EventSpawn:
			e.Actor = r.u16()
		case game.EventRoundEnd, game.EventRoundStart:
		default:
			if r.err == nil {
				return Snapshot{}, malformed("événement %d inconnu", e.Kind)
			}
		}
		s.Events = append(s.Events, e)
	}
	return s, r.err
}

// AngleToByte réduit un angle du protocole (65 536 directions) à 256 directions.
func AngleToByte(a uint16) uint8 {
	return uint8((uint32(a) + 128) >> 8)
}

func clampU8(v float64) uint8 {
	return uint8(min(max(v, 0), math.MaxUint8))
}

func clampU16(v float64) uint16 {
	return uint16(min(max(math.Round(v), 0), math.MaxUint16))
}

func clampI16(v int32) int16 {
	return int16(min(max(v, math.MinInt16), math.MaxInt16))
}
