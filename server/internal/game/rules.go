package game

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"math"
)

// FixedScale est le nombre de subdivisions d'une unité de jeu : les positions
// sont stockées en dixièmes d'unité, comme dans le snapshot réseau.
const FixedScale = 10

// diagonalFactor vaut 1/√2, écrit en dur pour que Go et TypeScript fassent
// exactement le même calcul (pas de trigonométrie dans le déplacement).
const diagonalFactor = 0.7071067811865476

// PlayerRules regroupe les caractéristiques communes à tous les joueurs.
type PlayerRules struct {
	MaxHealth       float64 `json:"maxHealth"`       // points de vie
	Speed           float64 `json:"speed"`           // unités par seconde
	HalfSize        float64 `json:"halfSize"`        // demi-côté de la boîte de collision, en unités
	HitRadius       float64 `json:"hitRadius"`       // rayon de la zone touchable, en unités
	RegenDelay      float64 `json:"regenDelay"`      // secondes sans dégât avant la régénération
	RegenPerSecond  float64 `json:"regenPerSecond"`  // points de vie rendus par seconde
	RespawnDelay    float64 `json:"respawnDelay"`    // secondes entre la mort et la réapparition
	SpawnProtection float64 `json:"spawnProtection"` // secondes d'invulnérabilité après l'apparition
}

// RoundRules fixe la durée d'une manche et de l'écran de fin.
type RoundRules struct {
	Duration     float64 `json:"duration"`     // secondes
	Intermission float64 `json:"intermission"` // secondes avant la manche suivante
}

// Weapon décrit une arme. Son index dans Rules.Weapons est son identifiant
// réseau (octet « arme » des inputs et des snapshots).
type Weapon struct {
	Name       string  `json:"name"`
	Damage     float64 `json:"damage"`     // dégâts par plomb
	Pellets    int     `json:"pellets"`    // plombs par tir
	FireRate   float64 `json:"fireRate"`   // tirs par seconde
	Magazine   int     `json:"magazine"`   // balles par chargeur
	ReloadTime float64 `json:"reloadTime"` // secondes
	Range      float64 `json:"range"`      // unités
	Spread     float64 `json:"spread"`     // demi-angle maximal de dispersion, en radians
	Automatic  bool    `json:"automatic"`  // tire tant que la gâchette est maintenue
}

// MoveParams contient les valeurs entières du déplacement, dérivées des règles.
type MoveParams struct {
	Step int32 // pas d'un input en ligne droite, en dixièmes d'unité
	Diag int32 // pas d'un input en diagonale, par axe
	Half int32 // demi-côté de la boîte de collision, en dixièmes d'unité
}

// Rules est le contenu de shared/config.json, lu par le serveur et le client.
type Rules struct {
	TickRate  int `json:"tickRate"`  // ticks de simulation par seconde
	InputRate int `json:"inputRate"` // inputs envoyés par seconde par le client
	// MaxRewind borne le rembobinage de la compensation de lag, en secondes
	// (au plus 1 s, la durée de l'historique) : un tir vu plus tôt est jugé
	// à cette limite, pour ne pas avantager les connexions très lentes.
	MaxRewind float64     `json:"maxRewind"`
	Player    PlayerRules `json:"player"`
	Round     RoundRules  `json:"round"`
	Weapons   []Weapon    `json:"weapons"`

	// Move est calculé par ParseRules.
	Move MoveParams `json:"-"`
}

// InputsPerTick est le nombre d'inputs qu'un client honnête produit par tick.
func (r *Rules) InputsPerTick() int {
	return r.InputRate / r.TickRate
}

// ParseRules lit et valide le fichier de règles partagé.
func ParseRules(data []byte) (*Rules, error) {
	var r Rules
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&r); err != nil {
		return nil, fmt.Errorf("règles : %w", err)
	}
	if err := r.validate(); err != nil {
		return nil, fmt.Errorf("règles : %w", err)
	}
	r.Move = MoveParams{
		Step: int32(r.Player.Speed * FixedScale / float64(r.InputRate)),
		Half: int32(r.Player.HalfSize * FixedScale),
	}
	r.Move.Diag = int32(math.Floor(float64(r.Move.Step)*diagonalFactor + 0.5))
	return &r, nil
}

func (r *Rules) validate() error {
	switch {
	case r.TickRate <= 0 || r.InputRate <= 0:
		return errors.New("tickRate et inputRate doivent être positifs")
	case r.InputRate%r.TickRate != 0:
		return errors.New("inputRate doit être un multiple de tickRate")
	case r.MaxRewind < 0 || r.MaxRewind > 1:
		return errors.New("maxRewind doit être entre 0 et 1 seconde (durée de l'historique)")
	case r.Player.Speed <= 0:
		return errors.New("player.speed doit être positive")
	case !isWhole(r.Player.Speed * FixedScale / float64(r.InputRate)):
		return errors.New("player.speed / inputRate doit tomber sur un dixième d'unité entier")
	case r.Player.HalfSize <= 0 || !isWhole(r.Player.HalfSize*FixedScale):
		return errors.New("player.halfSize doit être positif, au dixième d'unité près")
	case r.Player.MaxHealth <= 0 || r.Player.MaxHealth > 255:
		return errors.New("player.maxHealth doit être dans ]0, 255] (octet du snapshot)")
	case r.Player.HitRadius <= 0:
		return errors.New("player.hitRadius doit être positif")
	case r.Player.RegenDelay < 0 || r.Player.RegenPerSecond < 0:
		return errors.New("la régénération ne peut pas être négative")
	case r.Player.RespawnDelay < 0 || r.Player.SpawnProtection < 0:
		return errors.New("les délais de réapparition ne peuvent pas être négatifs")
	case r.Round.Duration <= 0 || r.Round.Intermission < 0:
		return errors.New("round.duration doit être positive et round.intermission positive ou nulle")
	case len(r.Weapons) == 0 || len(r.Weapons) > 255:
		return errors.New("il faut entre 1 et 255 armes")
	}
	for i, w := range r.Weapons {
		if w.Name == "" || w.Damage <= 0 || w.Pellets < 1 || w.FireRate <= 0 ||
			w.Magazine < 1 || w.ReloadTime <= 0 || w.Range <= 0 || w.Spread < 0 {
			return fmt.Errorf("arme %d (%q) : valeurs invalides", i, w.Name)
		}
	}
	return nil
}

func isWhole(v float64) bool {
	return v == math.Trunc(v)
}
