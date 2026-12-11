package game

import (
	"cmp"
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"math"
	"slices"
)

// PlayerID identifie un joueur dans un salon (u16 dans le protocole).
type PlayerID uint16

// Phase est l'étape de la manche en cours.
type Phase uint8

const (
	PhasePlaying      Phase = iota // la manche se joue
	PhaseIntermission              // écran de fin, avant la manche suivante
)

// epsilon absorbe les erreurs d'arrondi des minuteries en secondes
// (30 × 1/30 n'est pas exactement 1 en virgule flottante).
const epsilon = 1e-9

// Input est l'intention d'un joueur pour un pas d'input : le client ne déclare
// jamais une position, des dégâts ou une élimination.
type Input struct {
	Seq     uint32  // numéro strictement croissant, vérifié par le salon
	Buttons Buttons // touches enfoncées
	Angle   uint16  // visée : 0 = vers la droite, sens horaire (y vers le bas)
	Weapon  uint8   // index de l'arme voulue dans Rules.Weapons
	// ViewTick et ViewFrac sont l'instant que le joueur voyait à l'écran quand
	// il a produit l'input : un tick, plus une fraction en 256es. La
	// compensation de lag y juge ses tirs. ViewTick à 0 juge le tir au présent.
	ViewTick uint32
	ViewFrac uint8
}

// Player est l'état d'un joueur. Les minuteries sont en secondes.
type Player struct {
	ID          PlayerID
	Name        string
	X, Y        int32 // centre, en dixièmes d'unité
	Angle       uint16
	Health      float64
	Alive       bool
	Weapon      uint8
	Ammo        []int   // balles dans le chargeur de chaque arme
	Reload      float64 // temps de rechargement restant, 0 si aucun
	Cooldown    float64 // temps avant le prochain tir possible
	Protection  float64 // invulnérabilité restante
	SinceDamage float64 // temps écoulé depuis le dernier dégât subi
	RespawnIn   float64 // temps avant la réapparition, si mort
	Kills       int
	Deaths      int
	trigger     bool   // gâchette enfoncée au dernier input (armes semi-automatiques)
	life        uint32 // numéro de la vie en cours, pour la compensation de lag
}

// Reloading indique si le joueur recharge.
func (p *Player) Reloading() bool { return p.Reload > 0 }

// Protected indique si le joueur est invulnérable.
func (p *Player) Protected() bool { return p.Protection > 0 }

// Config paramètre un monde. Map et Rules sont obligatoires.
type Config struct {
	Seed  uint64
	Map   *Map
	Rules *Rules
}

// World est l'état complet d'un salon. Il n'est pas sûr pour un accès
// concurrent : le salon qui le possède est sa seule goroutine.
type World struct {
	rules     *Rules
	m         *Map
	rng       RNG
	roundSeed uint64
	round     uint32
	tick      uint32
	phase     Phase
	phaseLeft float64
	players   []*Player // triés par ID : l'ordre de traitement est déterministe
	events    []Event
	lives     uint32      // apparitions depuis la création du monde
	history   []histEntry // fin des derniers ticks, pour la compensation de lag
	lastRound RoundResult // résultat de la dernière manche terminée
}

// ErrPlayerExists est rendue par AddPlayer quand l'identifiant est déjà pris.
var ErrPlayerExists = errors.New("game: joueur déjà présent")

// NewWorld crée un monde au début de sa première manche. Il panique si la
// configuration est incohérente : c'est une erreur de programmation ou de
// fichier partagé, à corriger avant de lancer le serveur.
func NewWorld(cfg Config) *World {
	switch {
	case cfg.Map == nil || cfg.Rules == nil:
		panic("game: Config.Map et Config.Rules sont obligatoires")
	case len(cfg.Map.Spawns) == 0:
		panic("game: la carte n'a aucun point d'apparition")
	case cfg.Rules.Move.Step <= 0 || cfg.Rules.Move.Step >= cfg.Map.TileSize:
		panic("game: le pas de déplacement doit être plus petit qu'une tuile")
	case 2*cfg.Rules.Move.Half >= cfg.Map.TileSize:
		panic("game: un joueur doit pouvoir passer dans un couloir d'une tuile")
	}
	return &World{
		rules:     cfg.Rules,
		m:         cfg.Map,
		rng:       NewRNG(cfg.Seed),
		roundSeed: cfg.Seed,
		round:     1,
		phase:     PhasePlaying,
		phaseLeft: cfg.Rules.Round.Duration,
	}
}

// Rules rend les règles du monde.
func (w *World) Rules() *Rules { return w.rules }

// Map rend la carte du monde.
func (w *World) Map() *Map { return w.m }

// Tick rend le nombre de pas de simulation effectués.
func (w *World) Tick() uint32 { return w.tick }

// Phase rend l'étape de la manche.
func (w *World) Phase() Phase { return w.phase }

// PhaseTimeLeft rend le temps restant de l'étape en cours, en secondes.
func (w *World) PhaseTimeLeft() float64 { return max(w.phaseLeft, 0) }

// Round rend le numéro de la manche en cours (à partir de 1).
func (w *World) Round() uint32 { return w.round }

// RoundSeed rend la graine de la manche en cours : avec les inputs enregistrés,
// elle suffit à rejouer la manche.
func (w *World) RoundSeed() uint64 { return w.roundSeed }

// AddPlayer fait entrer un joueur, qui apparaît aussitôt.
func (w *World) AddPlayer(id PlayerID, name string) error {
	i, found := slices.BinarySearchFunc(w.players, id, func(p *Player, id PlayerID) int {
		return cmp.Compare(p.ID, id)
	})
	if found {
		return ErrPlayerExists
	}
	p := &Player{ID: id, Name: name, Ammo: make([]int, len(w.rules.Weapons))}
	w.players = slices.Insert(w.players, i, p)
	w.spawn(p)
	return nil
}

// RemovePlayer fait sortir un joueur. Sans effet s'il est absent.
func (w *World) RemovePlayer(id PlayerID) {
	w.players = slices.DeleteFunc(w.players, func(p *Player) bool { return p.ID == id })
}

// Player rend une copie de l'état d'un joueur.
func (w *World) Player(id PlayerID) (Player, bool) {
	if p := w.find(id); p != nil {
		return p.copy(), true
	}
	return Player{}, false
}

// Players rend une copie de l'état de tous les joueurs, triés par ID.
func (w *World) Players() []Player {
	out := make([]Player, len(w.players))
	for i, p := range w.players {
		out[i] = p.copy()
	}
	return out
}

// Score est une ligne du classement de la manche.
type Score struct {
	ID     PlayerID
	Name   string
	Kills  int
	Deaths int
}

// Scoreboard rend le classement : plus d'éliminations, puis moins de morts.
func (w *World) Scoreboard() []Score {
	out := make([]Score, len(w.players))
	for i, p := range w.players {
		out[i] = Score{ID: p.ID, Name: p.Name, Kills: p.Kills, Deaths: p.Deaths}
	}
	slices.SortStableFunc(out, func(a, b Score) int {
		return cmp.Or(cmp.Compare(b.Kills, a.Kills), cmp.Compare(a.Deaths, b.Deaths))
	})
	return out
}

// RoundResult est le résultat d'une manche terminée.
type RoundResult struct {
	Round  uint32  // numéro de la manche, à partir de 1
	Seed   uint64  // graine de la manche : avec les inputs, elle suffit à la rejouer
	Scores []Score // classement final, jamais modifié après sa création
}

// LastRound rend le résultat de la dernière manche terminée (Round vaut 0 tant
// qu'aucune ne l'est). Il est figé à l'événement EventRoundEnd : la manche
// suivante peut démarrer dans le même pas si l'entracte est nul, et remettre
// les scores à zéro avant que l'appelant ne les lise.
func (w *World) LastRound() RoundResult { return w.lastRound }

// DrainEvents rend les événements produits depuis le dernier appel et les oublie.
func (w *World) DrainEvents() []Event {
	ev := w.events
	w.events = nil
	return ev
}

// ApplyInput applique un input d'un joueur : un pas de déplacement, la visée,
// le changement d'arme, le rechargement et le tir. La validation du rythme des
// inputs (au plus InputsPerTick par tick) revient au salon.
func (w *World) ApplyInput(id PlayerID, in Input) {
	p := w.find(id)
	if p == nil || !p.Alive {
		return
	}
	p.Angle = in.Angle
	if int(in.Weapon) < len(w.rules.Weapons) && in.Weapon != p.Weapon {
		p.Weapon = in.Weapon
		p.Reload = 0 // changer d'arme annule le rechargement
	}
	p.X, p.Y = Move(w.m, w.rules.Move, p.X, p.Y, in.Buttons)

	weapon := &w.rules.Weapons[p.Weapon]
	if in.Buttons.Has(ButtonReload) {
		w.startReload(p)
	}
	held := in.Buttons.Has(ButtonFire)
	pressed := held && (weapon.Automatic || !p.trigger)
	p.trigger = held
	if !pressed || w.phase != PhasePlaying || p.Reloading() || p.Cooldown > epsilon {
		return
	}
	if p.Ammo[p.Weapon] == 0 {
		w.startReload(p)
		return
	}
	w.fire(p, weapon, in)
	if p.Ammo[p.Weapon] == 0 {
		w.startReload(p)
	}
}

// Step avance la simulation de dt secondes : minuteries, régénération,
// réapparitions et fin de manche. L'état de fin du tick est gardé pour la
// compensation de lag : c'est celui que le snapshot du tick montrera.
func (w *World) Step(dt float64) {
	w.tick++
	for _, p := range w.players {
		w.updatePlayer(p, dt)
	}
	w.advancePhase(dt)
	w.record()
}

// advancePhase décompte l'étape de la manche et passe à la suivante.
func (w *World) advancePhase(dt float64) {
	w.phaseLeft -= dt
	if w.phaseLeft > epsilon {
		return
	}
	switch w.phase {
	case PhasePlaying:
		w.phase = PhaseIntermission
		w.phaseLeft = w.rules.Round.Intermission
		w.lastRound = RoundResult{Round: w.round, Seed: w.roundSeed, Scores: w.Scoreboard()}
		w.emit(Event{Kind: EventRoundEnd})
		if w.phaseLeft <= epsilon {
			w.startRound()
		}
	case PhaseIntermission:
		w.startRound()
	}
}

func (w *World) updatePlayer(p *Player, dt float64) {
	if !p.Alive {
		p.RespawnIn -= dt
		if p.RespawnIn <= epsilon {
			w.spawn(p)
		}
		return
	}
	// Le reliquat négatif du délai entre deux tirs n'est gardé que gâchette
	// enfoncée, et sur un tick au plus : la cadence moyenne est exacte sans
	// permettre d'accumuler des tirs.
	p.Cooldown -= dt
	if p.Cooldown < 0 && !p.trigger {
		p.Cooldown = 0
	}
	p.Cooldown = max(p.Cooldown, -dt)

	if p.Reload > 0 {
		p.Reload -= dt
		if p.Reload <= epsilon {
			p.Reload = 0
			p.Ammo[p.Weapon] = w.rules.Weapons[p.Weapon].Magazine
		}
	}
	p.Protection = max(p.Protection-dt, 0)

	pr := &w.rules.Player
	p.SinceDamage += dt
	if p.SinceDamage >= pr.RegenDelay-epsilon && p.Health < pr.MaxHealth {
		p.Health = min(p.Health+pr.RegenPerSecond*dt, pr.MaxHealth)
	}
}

func (w *World) startReload(p *Player) {
	mag := w.rules.Weapons[p.Weapon].Magazine
	if p.Reloading() || p.Ammo[p.Weapon] >= mag {
		return
	}
	p.Reload = w.rules.Weapons[p.Weapon].ReloadTime
}

// startRound remet les scores à zéro et fait réapparaître tout le monde. La
// manche reçoit sa propre graine, tirée de la précédente.
func (w *World) startRound() {
	w.roundSeed = w.rng.Uint64()
	w.rng = NewRNG(w.roundSeed)
	w.round++
	w.phase = PhasePlaying
	w.phaseLeft = w.rules.Round.Duration
	for _, p := range w.players {
		p.Kills, p.Deaths = 0, 0
		p.Alive = false
	}
	for _, p := range w.players {
		w.spawn(p)
	}
	w.emit(Event{Kind: EventRoundStart})
}

// spawn fait (ré)apparaître un joueur, plein de vie et de munitions.
func (w *World) spawn(p *Player) {
	pos := w.chooseSpawn(p.ID)
	p.X, p.Y = pos.X, pos.Y
	p.Alive = true
	p.Health = w.rules.Player.MaxHealth
	p.Protection = w.rules.Player.SpawnProtection
	p.SinceDamage = 0
	p.RespawnIn = 0
	p.Reload = 0
	p.Cooldown = 0
	p.trigger = false
	w.lives++
	p.life = w.lives
	for i, wp := range w.rules.Weapons {
		p.Ammo[i] = wp.Magazine
	}
	w.emit(Event{Kind: EventSpawn, Actor: p.ID})
}

// chooseSpawn rend le point d'apparition le plus éloigné de l'ennemi vivant le
// plus proche. Sans ennemi, le point est tiré au sort.
func (w *World) chooseSpawn(self PlayerID) Point {
	spawns := w.m.Spawns
	best, bestScore := -1, int64(-1)
	for i, s := range spawns {
		score := int64(math.MaxInt64)
		for _, o := range w.players {
			if o.ID == self || !o.Alive {
				continue
			}
			dx, dy := int64(s.X-o.X), int64(s.Y-o.Y)
			score = min(score, dx*dx+dy*dy)
		}
		if score > bestScore {
			best, bestScore = i, score
		}
	}
	if bestScore == math.MaxInt64 {
		best = w.rng.Intn(len(spawns))
	}
	return spawns[best]
}

func (w *World) find(id PlayerID) *Player {
	for _, p := range w.players {
		if p.ID == id {
			return p
		}
	}
	return nil
}

func (w *World) emit(e Event) {
	w.events = append(w.events, e)
}

func (p *Player) copy() Player {
	c := *p
	c.Ammo = slices.Clone(p.Ammo)
	return c
}

// Clone rend une copie profonde et indépendante du monde (rejeu, tests). La carte et les règles, immuables, sont partagées.
func (w *World) Clone() *World {
	c := *w
	c.players = make([]*Player, len(w.players))
	for i, p := range w.players {
		cp := p.copy()
		c.players[i] = &cp
	}
	c.events = slices.Clone(w.events)
	c.history = make([]histEntry, len(w.history))
	for i, e := range w.history {
		c.history[i] = histEntry{tick: e.tick, players: slices.Clone(e.players)}
	}
	return &c
}

// Hash rend l'empreinte SHA-256 de tout l'état simulé. Deux mondes de même
// empreinte se comporteront à l'identique pour les mêmes inputs. Le résultat
// de la dernière manche n'y entre pas : il ne change rien à la suite.
func (w *World) Hash() []byte {
	b := make([]byte, 0, 64+len(w.players)*128)
	b = binary.LittleEndian.AppendUint32(b, w.tick)
	b = binary.LittleEndian.AppendUint32(b, w.round)
	b = append(b, byte(w.phase))
	b = appendFloat(b, w.phaseLeft)
	b = binary.LittleEndian.AppendUint64(b, w.rng.state)
	b = binary.LittleEndian.AppendUint64(b, w.roundSeed)
	b = binary.LittleEndian.AppendUint32(b, w.lives)
	b = binary.LittleEndian.AppendUint32(b, uint32(len(w.players)))
	for _, p := range w.players {
		b = binary.LittleEndian.AppendUint16(b, uint16(p.ID))
		b = binary.LittleEndian.AppendUint32(b, uint32(len(p.Name)))
		b = append(b, p.Name...)
		b = binary.LittleEndian.AppendUint32(b, uint32(p.X))
		b = binary.LittleEndian.AppendUint32(b, uint32(p.Y))
		b = binary.LittleEndian.AppendUint16(b, p.Angle)
		b = append(b, boolByte(p.Alive), p.Weapon, boolByte(p.trigger))
		for _, f := range []float64{p.Health, p.Reload, p.Cooldown, p.Protection, p.SinceDamage, p.RespawnIn} {
			b = appendFloat(b, f)
		}
		b = binary.LittleEndian.AppendUint32(b, uint32(p.Kills))
		b = binary.LittleEndian.AppendUint32(b, uint32(p.Deaths))
		b = binary.LittleEndian.AppendUint32(b, p.life)
		for _, a := range p.Ammo {
			b = binary.LittleEndian.AppendUint32(b, uint32(a))
		}
	}
	b = w.appendHistory(b)
	sum := sha256.Sum256(b)
	return sum[:]
}

func appendFloat(b []byte, f float64) []byte {
	return binary.LittleEndian.AppendUint64(b, math.Float64bits(f))
}

func boolByte(v bool) byte {
	if v {
		return 1
	}
	return 0
}
