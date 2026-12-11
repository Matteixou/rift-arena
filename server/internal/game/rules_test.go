package game

import (
	"encoding/json"
	"testing"
)

func TestParseSharedRules(t *testing.T) {
	r := loadRules(t)
	if r.TickRate != 30 || r.InputRate != 60 || r.InputsPerTick() != 2 {
		t.Fatalf("cadences inattendues : %+v", r)
	}
	want := MoveParams{Step: 40, Diag: 28, Half: 140}
	if r.Move != want {
		t.Fatalf("Move = %+v, attendu %+v", r.Move, want)
	}
	if len(r.Weapons) != 3 || r.Weapons[2].Pellets != 6 || !r.Weapons[1].Automatic {
		t.Fatalf("armes inattendues : %+v", r.Weapons)
	}
}

func TestParseRulesErrors(t *testing.T) {
	base := loadRules(t)
	cases := map[string]func(r *Rules){
		"cadences nulles":       func(r *Rules) { r.TickRate = 0 },
		"inputs non multiples":  func(r *Rules) { r.InputRate = 45 },
		"rembobinage négatif":   func(r *Rules) { r.MaxRewind = -0.1 },
		"rembobinage > 1 s":     func(r *Rules) { r.MaxRewind = 1.5 },
		"vitesse nulle":         func(r *Rules) { r.Player.Speed = 0 },
		"pas fractionnaire":     func(r *Rules) { r.Player.Speed = 250 },
		"boîte fractionnaire":   func(r *Rules) { r.Player.HalfSize = 14.05 },
		"vie hors octet":        func(r *Rules) { r.Player.MaxHealth = 300 },
		"rayon nul":             func(r *Rules) { r.Player.HitRadius = 0 },
		"régénération négative": func(r *Rules) { r.Player.RegenPerSecond = -1 },
		"réapparition négative": func(r *Rules) { r.Player.RespawnDelay = -1 },
		"manche nulle":          func(r *Rules) { r.Round.Duration = 0 },
		"aucune arme":           func(r *Rules) { r.Weapons = nil },
		"arme sans dégâts":      func(r *Rules) { r.Weapons[0].Damage = 0 },
		"arme sans plomb":       func(r *Rules) { r.Weapons[2].Pellets = 0 },
	}
	for name, mutate := range cases {
		t.Run(name, func(t *testing.T) {
			r := *base
			r.Weapons = append([]Weapon(nil), base.Weapons...)
			mutate(&r)
			data, err := json.Marshal(r)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := ParseRules(data); err == nil {
				t.Fatal("erreur attendue")
			}
		})
	}
	for name, raw := range map[string]string{
		"json invalide":  `{`,
		"champ inconnu":  `{"tickRate": 30, "vitesse": 2}`,
		"mauvais format": `{"tickRate": "trente"}`,
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := ParseRules([]byte(raw)); err == nil {
				t.Fatal("erreur attendue")
			}
		})
	}
}
