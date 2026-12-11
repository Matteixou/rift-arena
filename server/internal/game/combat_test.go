package game

import (
	"math"
	"testing"
)

const (
	pistol  uint8  = 0
	rifle   uint8  = 1
	shotgun uint8  = 2
	right   uint16 = 0 // angle vers la droite
)

// pull appuie une fois sur la gâchette puis la relâche, et attend la fin du
// délai entre deux tirs de l'arme.
func pull(w *World, id PlayerID, weapon uint8, angle uint16) {
	w.ApplyInput(id, Input{Buttons: ButtonFire, Angle: angle, Weapon: weapon})
	w.ApplyInput(id, Input{Angle: angle, Weapon: weapon})
	w.Step(dt(w))
	idle(w, seconds(w, 1/w.rules.Weapons[weapon].FireRate))
}

func TestPistolKillsInFiveShots(t *testing.T) {
	w := newWorld(t, loadRules(t))
	addReady(t, w, 1, 100, 150)
	victim := addReady(t, w, 2, 400, 150)
	w.DrainEvents()
	for range 5 {
		pull(w, 1, pistol, right)
	}
	ev := w.DrainEvents()
	if n := countEvents(ev, EventShot); n != 5 {
		t.Fatalf("%d tirs au lieu de 5", n)
	}
	if n := countEvents(ev, EventHit); n != 5 {
		t.Fatalf("%d impacts au lieu de 5", n)
	}
	if n := countEvents(ev, EventKill); n != 1 {
		t.Fatalf("%d éliminations au lieu de 1", n)
	}
	shooter, _ := w.Player(1)
	if victim.Alive || victim.Deaths != 1 || shooter.Kills != 1 || victim.Health != 0 {
		t.Fatalf("victime %+v, tireur %+v", victim, shooter)
	}
	// La traînée du tir s'arrête sur le bord de la cible (rayon 16 unités).
	for _, e := range ev {
		if e.Kind == EventShot && math.Abs(e.Distance-(300-16)) > 1 {
			t.Fatalf("traînée de %v unités au lieu d'environ 284", e.Distance)
		}
	}
}

func TestSpawnProtectionAbsorbsShots(t *testing.T) {
	w := newWorld(t, loadRules(t))
	addReady(t, w, 1, 100, 150)
	if err := w.AddPlayer(2, "cible"); err != nil {
		t.Fatal(err)
	}
	victim := w.find(2)
	victim.X, victim.Y = 4000, 1500
	w.DrainEvents()
	pull(w, 1, pistol, right)
	ev := w.DrainEvents()
	if countEvents(ev, EventShot) != 1 || countEvents(ev, EventHit) != 0 || victim.Health != 100 {
		t.Fatalf("un joueur protégé ne doit pas perdre de vie : %+v", ev)
	}
	idle(w, seconds(w, 1))
	pull(w, 1, pistol, right)
	if victim.Health != 80 {
		t.Fatalf("vie %v après la fin de la protection, attendu 80", victim.Health)
	}
}

func TestWallsStopShotsButCratesDoNot(t *testing.T) {
	for _, c := range []struct {
		obstacle string
		hit      bool
	}{{"#", false}, {"+", true}} {
		t.Run(c.obstacle, func(t *testing.T) {
			w := newWorld(t, loadRules(t),
				"##########",
				"#S.......#",
				"#..."+c.obstacle+"....#",
				"#........#",
				"##########",
			)
			addReady(t, w, 1, 72, 120)
			victim := addReady(t, w, 2, 360, 120)
			pull(w, 1, pistol, right)
			if hit := victim.Health < 100; hit != c.hit {
				t.Fatalf("touché = %v, attendu %v", hit, c.hit)
			}
		})
	}
}

func TestShotgunPelletsAndRange(t *testing.T) {
	w := newWorld(t, loadRules(t))
	addReady(t, w, 1, 100, 150)
	near := addReady(t, w, 2, 140, 150)
	w.DrainEvents()
	pull(w, 1, shotgun, right)
	ev := w.DrainEvents()
	if countEvents(ev, EventShot) != 6 || countEvents(ev, EventHit) != 6 || near.Health != 100-6*8 {
		t.Fatalf("à bout portant, les 6 plombs doivent toucher : vie %v, %+v", near.Health, ev)
	}

	// Hors de portée (320 unités), les plombs s'arrêtent sans toucher.
	near.X, near.Y = 6000, 1500
	near.Health = 100
	pull(w, 1, shotgun, right)
	ev = w.DrainEvents()
	if countEvents(ev, EventHit) != 0 {
		t.Fatal("une cible hors de portée ne doit pas être touchée")
	}
	for _, e := range ev {
		if e.Kind == EventShot && e.Distance != 320 {
			t.Fatalf("plomb arrêté à %v au lieu de la portée", e.Distance)
		}
	}
}

// shotsWhileHolding compte les tirs pendant n ticks gâchette maintenue, avec
// inputsPerTick inputs par tick.
func shotsWhileHolding(w *World, weapon uint8, ticks, inputsPerTick int) int {
	w.DrainEvents()
	in := Input{Buttons: ButtonFire, Angle: 16384, Weapon: weapon}
	for range ticks {
		for range inputsPerTick {
			w.ApplyInput(1, in)
		}
		w.Step(dt(w))
	}
	return countEvents(w.DrainEvents(), EventShot)
}

func TestAutomaticFireRateIsExact(t *testing.T) {
	rules := loadRules(t)
	for _, inputs := range []int{2, 6} { // un client honnête, puis un client qui inonde
		w := newWorld(t, rules)
		addReady(t, w, 1, 100, 100)
		if n := shotsWhileHolding(w, rifle, seconds(w, 2), inputs); n != 16 {
			t.Fatalf("%d inputs/tick : %d tirs en 2 s au lieu de 16 (8 tirs/s)", inputs, n)
		}
	}
}

func TestSemiAutomaticNeedsRelease(t *testing.T) {
	w := newWorld(t, loadRules(t))
	addReady(t, w, 1, 100, 100)
	if n := shotsWhileHolding(w, pistol, seconds(w, 2), 2); n != 1 {
		t.Fatalf("%d tirs gâchette maintenue au pistolet, attendu 1", n)
	}
}

func TestReloading(t *testing.T) {
	w := newWorld(t, loadRules(t))
	p := addReady(t, w, 1, 100, 100)
	const up = 49152

	// Vider le chargeur déclenche le rechargement automatique.
	for range 12 {
		pull(w, 1, pistol, up)
	}
	if p.Ammo[pistol] != 0 || !p.Reloading() {
		t.Fatalf("chargeur %d, rechargement %v", p.Ammo[pistol], p.Reloading())
	}
	w.DrainEvents()
	pull(w, 1, pistol, up)
	if countEvents(w.DrainEvents(), EventShot) != 0 {
		t.Fatal("aucun tir pendant le rechargement")
	}
	idle(w, seconds(w, 1.2))
	if p.Ammo[pistol] != 12 || p.Reloading() {
		t.Fatalf("après rechargement : chargeur %d", p.Ammo[pistol])
	}

	// R ne recharge pas un chargeur plein, mais recharge un chargeur entamé.
	hold(w, 1, Input{Buttons: ButtonReload, Weapon: pistol}, 1)
	if p.Reloading() {
		t.Fatal("rechargement d'un chargeur plein")
	}
	pull(w, 1, pistol, up)
	hold(w, 1, Input{Buttons: ButtonReload, Weapon: pistol}, 1)
	if !p.Reloading() {
		t.Fatal("R doit recharger un chargeur entamé")
	}

	// Changer d'arme annule le rechargement ; une arme inconnue est ignorée.
	hold(w, 1, Input{Weapon: rifle}, 1)
	if p.Reloading() || p.Weapon != rifle {
		t.Fatalf("arme %d, rechargement %v", p.Weapon, p.Reloading())
	}
	hold(w, 1, Input{Weapon: 9}, 1)
	if p.Weapon != rifle {
		t.Fatal("une arme inconnue ne doit pas être équipée")
	}

	// Un chargeur vide dont le rechargement a été annulé se recharge au tir.
	p.Ammo[rifle] = 0
	w.DrainEvents()
	hold(w, 1, Input{Buttons: ButtonFire, Weapon: rifle}, 1)
	if countEvents(w.DrainEvents(), EventShot) != 0 || !p.Reloading() {
		t.Fatal("tirer à vide doit lancer le rechargement")
	}
}

func TestRegeneration(t *testing.T) {
	w := newWorld(t, loadRules(t))
	a := addReady(t, w, 1, 100, 100)
	b := addReady(t, w, 2, 400, 100)
	w.damage(b, a, 20)
	idle(w, seconds(w, 3.9))
	if b.Health != 80 {
		t.Fatalf("vie %v avant 4 s, attendu 80 (pas de régénération)", b.Health)
	}
	idle(w, seconds(w, 1.1))
	if math.Abs(b.Health-90) > 0.5 {
		t.Fatalf("vie %v une seconde après le début de la régénération, attendu ~90", b.Health)
	}
	idle(w, seconds(w, 5))
	if b.Health != 100 {
		t.Fatalf("vie %v, plafonnée à 100 attendu", b.Health)
	}
}

func TestDeathAndRespawn(t *testing.T) {
	w := newWorld(t, loadRules(t))
	a := addReady(t, w, 1, 100, 100)
	b := addReady(t, w, 2, 400, 100)
	b.Ammo[pistol] = 3
	w.damage(b, a, 150)
	if b.Alive || b.RespawnIn != 3 {
		t.Fatalf("mort attendue : %+v", b)
	}
	w.damage(b, a, 10) // un mort ne prend plus de dégâts
	if b.Deaths != 1 || a.Kills != 1 {
		t.Fatalf("score %d/%d", a.Kills, b.Deaths)
	}
	x, y := b.X, b.Y
	hold(w, 2, Input{Buttons: ButtonRight}, seconds(w, 2.9))
	if b.Alive || b.X != x || b.Y != y {
		t.Fatal("un mort ne bouge pas et ne réapparaît pas avant 3 s")
	}
	w.DrainEvents()
	idle(w, seconds(w, 0.1))
	if !b.Alive || b.Health != 100 || !b.Protected() || b.Ammo[pistol] != 12 {
		t.Fatalf("réapparition incomplète : %+v", b)
	}
	if countEvents(w.DrainEvents(), EventSpawn) != 1 {
		t.Fatal("événement de réapparition attendu")
	}
}

func TestRespawnFarFromEnemies(t *testing.T) {
	for _, c := range []struct {
		enemyX float64
		wantX  int32
	}{{72, 18*480 + 240}, {18*48 + 24, 1*480 + 240}} {
		w := newWorld(t, loadRules(t))
		a := addReady(t, w, 1, c.enemyX, 100)
		b := addReady(t, w, 2, 400, 200)
		w.damage(b, a, 100)
		idle(w, seconds(w, 3))
		if b.X != c.wantX {
			t.Fatalf("ennemi en x = %v : réapparition en x = %d, attendu %d", c.enemyX, b.X, c.wantX)
		}
	}
}

func TestSpawnIsRandomWithoutEnemies(t *testing.T) {
	seen := map[int32]bool{}
	m := asciiMap(t, openRows...)
	for seed := range uint64(20) {
		w := NewWorld(Config{Seed: seed, Map: m, Rules: loadRules(t)})
		if err := w.AddPlayer(1, "solo"); err != nil {
			t.Fatal(err)
		}
		p, _ := w.Player(1)
		seen[p.X] = true
	}
	if len(seen) != 2 {
		t.Fatalf("seul, un joueur doit apparaître sur l'un ou l'autre point : %v", seen)
	}
}

func TestRayCircle(t *testing.T) {
	cases := []struct {
		name          string
		ox, cx, cy, r float64
		wantD         float64
		wantOK        bool
	}{
		{"devant", 0, 100, 0, 10, 90, true},
		{"derrière", 0, -100, 0, 10, 0, false},
		{"à côté", 0, 100, 50, 10, 0, false},
		{"origine dedans", 95, 100, 0, 10, 0, true},
	}
	for _, c := range cases {
		d, ok := rayCircle(c.ox, 0, 1, 0, c.cx, c.cy, c.r)
		if ok != c.wantOK || math.Abs(d-c.wantD) > 1e-9 {
			t.Errorf("%s : (%v, %v), attendu (%v, %v)", c.name, d, ok, c.wantD, c.wantOK)
		}
	}
}

func TestAngleConversions(t *testing.T) {
	if got := AngleToRadians(16384); math.Abs(got-math.Pi/2) > 1e-12 {
		t.Fatalf("16384 → %v rad", got)
	}
	for r, want := range map[float64]uint16{0: 0, math.Pi: 32768, -math.Pi / 2: 49152, 2 * math.Pi: 0} {
		if got := RadiansToAngle(r); got != want {
			t.Errorf("RadiansToAngle(%v) = %d, attendu %d", r, got, want)
		}
	}
	for _, a := range []uint16{0, 1, 12345, 65535} {
		if got := RadiansToAngle(AngleToRadians(a)); got != a {
			t.Errorf("aller-retour de %d : %d", a, got)
		}
	}
}
