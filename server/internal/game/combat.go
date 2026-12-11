package game

import "math"

// EventKind est le type d'un événement du tick, transmis au client dans le
// snapshot pour les effets (traînées de tir, impacts, éliminations).
type EventKind uint8

const (
	EventShot       EventKind = iota + 1 // un plomb tiré : Actor, Weapon, Angle, Distance
	EventHit                             // un joueur touché : Actor, Target, Damage
	EventKill                            // une élimination : Actor (tueur), Target (victime)
	EventSpawn                           // une (ré)apparition : Actor
	EventRoundEnd                        // fin de manche
	EventRoundStart                      // début de manche
)

// Event est un fait survenu pendant un tick.
type Event struct {
	Kind     EventKind
	Actor    PlayerID
	Target   PlayerID
	Weapon   uint8
	Angle    uint16
	Distance float64 // longueur de la traînée du tir, en unités
	Damage   float64
}

// AngleToRadians convertit un angle du protocole (65 536 directions) en radians.
func AngleToRadians(a uint16) float64 {
	return float64(a) * (2 * math.Pi / 65536)
}

// RadiansToAngle convertit des radians en angle du protocole.
func RadiansToAngle(r float64) uint16 {
	return uint16(int64(math.Round(r*65536/(2*math.Pi))) & 0xffff)
}

// target est un joueur touchable, à la position où le tireur le voit.
type target struct {
	p    *Player
	x, y float64 // en unités
}

// fire tire un coup de l'arme courante : un tracé par plomb, avec une
// dispersion tirée du générateur à graine. Le tireur part de sa position
// actuelle ; les cibles sont là où il les voyait (compensation de lag).
func (w *World) fire(shooter *Player, weapon *Weapon, in Input) {
	shooter.Ammo[shooter.Weapon]--
	shooter.Cooldown += 1 / weapon.FireRate
	ox, oy := float64(shooter.X)/FixedScale, float64(shooter.Y)/FixedScale
	base := AngleToRadians(shooter.Angle)
	targets := w.targets(shooter, in)
	for range weapon.Pellets {
		a := base
		if weapon.Spread > 0 {
			a += (w.rng.Float64()*2 - 1) * weapon.Spread
		}
		dist, hit := w.trace(targets, ox, oy, a, weapon.Range)
		w.emit(Event{
			Kind:     EventShot,
			Actor:    shooter.ID,
			Weapon:   shooter.Weapon,
			Angle:    RadiansToAngle(a),
			Distance: dist,
		})
		if hit != nil {
			w.damage(hit, shooter, weapon.Damage)
		}
	}
}

// trace suit un tir depuis (ox, oy) et rend la distance parcourue et le joueur
// touché, ou nil si le tir finit dans un mur ou à bout de portée.
func (w *World) trace(targets []target, ox, oy, angle, maxRange float64) (float64, *Player) {
	dx, dy := math.Cos(angle), math.Sin(angle)
	best := w.m.RaycastWalls(ox, oy, dx, dy, maxRange)
	var hit *Player
	r := w.rules.Player.HitRadius
	for _, t := range targets {
		if d, ok := rayCircle(ox, oy, dx, dy, t.x, t.y, r); ok && d < best {
			best, hit = d, t.p
		}
	}
	return best, hit
}

// rayCircle rend la distance d'entrée du rayon (o + t·d, t ≥ 0, d unitaire)
// dans le cercle de centre c et de rayon r.
func rayCircle(ox, oy, dx, dy, cx, cy, r float64) (float64, bool) {
	fx, fy := ox-cx, oy-cy
	b := fx*dx + fy*dy
	c := fx*fx + fy*fy - r*r
	if c <= 0 {
		return 0, true // l'origine est dans le cercle
	}
	if b > 0 {
		return 0, false // le cercle est derrière
	}
	disc := b*b - c
	if disc < 0 {
		return 0, false
	}
	return -b - math.Sqrt(disc), true
}

// damage inflige des dégâts. Les joueurs protégés absorbent la balle sans
// perdre de vie, et rien ne blesse pendant l'écran de fin.
func (w *World) damage(victim, attacker *Player, amount float64) {
	if !victim.Alive || victim.Protected() || w.phase != PhasePlaying {
		return
	}
	victim.Health -= amount
	victim.SinceDamage = 0
	w.emit(Event{Kind: EventHit, Actor: attacker.ID, Target: victim.ID, Damage: amount})
	if victim.Health > epsilon {
		return
	}
	victim.Health = 0
	victim.Alive = false
	victim.Deaths++
	victim.RespawnIn = w.rules.Player.RespawnDelay
	victim.Reload = 0
	victim.trigger = false
	attacker.Kills++
	w.emit(Event{Kind: EventKill, Actor: attacker.ID, Target: victim.ID})
}
