package replay

import (
	"bytes"
	"errors"
	"path/filepath"
	"testing"

	"riftarena/internal/assets"
	"riftarena/internal/game"
)

// file est un fichier en mémoire.
type file struct {
	bytes.Buffer
	closed bool
}

func (f *file) Close() error { f.closed = true; return nil }

func load(t *testing.T) (*game.Rules, *game.Map) {
	t.Helper()
	rules, arena, err := assets.Load(filepath.Join("..", "..", "..", "shared"))
	if err != nil {
		t.Fatal(err)
	}
	rules.Round.Duration = 4
	rules.Round.Intermission = 1
	return rules, arena
}

// record fait jouer quatre joueurs au hasard (à graine) pendant ticks pas, avec
// une sortie et une entrée en cours de route. Il rend le fichier, fermé ou
// coupé, et l'empreinte finale de la partie.
func record(t *testing.T, rules *game.Rules, arena *game.Map, ticks int, closeFile bool) (*file, []byte) {
	t.Helper()
	const seed = 42
	f := &file{}
	rec := NewRecorder(f, seed)
	w := game.NewWorld(game.Config{Seed: seed, Map: arena, Rules: rules})
	rng := game.NewRNG(7)
	ids := []game.PlayerID{1, 2, 3, 4}
	add := func(id game.PlayerID, name string) {
		if err := w.AddPlayer(id, name); err != nil {
			t.Fatal(err)
		}
		rec.Join(id, name)
	}
	for _, id := range ids {
		add(id, "Joueur"+string('0'+rune(id)))
	}
	seq := uint32(0)
	for i := range ticks {
		if i == ticks/3 {
			w.RemovePlayer(2)
			rec.Leave(2)
			ids = []game.PlayerID{1, 3, 4}
		}
		if i == ticks/2 {
			add(9, "Retard")
			ids = append(ids, 9)
		}
		for _, id := range ids {
			for range rules.InputsPerTick() {
				seq++
				in := game.Input{
					Seq:      seq,
					Buttons:  game.Buttons(rng.Uint64()) & 0x3f,
					Angle:    uint16(rng.Uint64()),
					Weapon:   uint8(rng.Uint64() % 3),
					ViewTick: w.Tick(),
					ViewFrac: uint8(rng.Uint64()),
				}
				w.ApplyInput(id, in)
				rec.Input(id, in)
			}
		}
		w.Step(1 / float64(rules.TickRate))
		rec.Step()
		for _, e := range w.DrainEvents() {
			if e.Kind == game.EventRoundEnd {
				rec.Check(w)
			}
		}
	}
	if closeFile {
		rec.Check(w)
		if err := rec.Close(); err != nil {
			t.Fatal(err)
		}
	}
	return f, w.Hash()
}

func TestReplayIsIdentical(t *testing.T) {
	rules, arena := load(t)
	f, want := record(t, rules, arena, 400, true)
	if !f.closed {
		t.Error("Close n'a pas fermé le fichier")
	}
	var got []byte
	steps := 0
	sum, err := Play(f, rules, arena, func(w *game.World, _ []game.Event) {
		steps++
		got = w.Hash()
	})
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got, want) {
		t.Errorf("état final différent : %x, attendu %x", got, want)
	}
	// Manches de 4 s et entractes de 1 s à 30 Hz : fins de manche aux ticks 120
	// et 270, plus l'empreinte de fermeture.
	if sum.Seed != 42 || sum.Ticks != 400 || steps != 400 || sum.Checks != 3 || sum.Truncated {
		t.Errorf("résumé inattendu : %+v (%d pas vus)", sum, steps)
	}
}

func TestReplayDetectsOtherRules(t *testing.T) {
	rules, arena := load(t)
	f, _ := record(t, rules, arena, 200, true)
	changed := *rules
	changed.Player.MaxHealth++
	if _, err := Play(f, &changed, arena, nil); !errors.Is(err, ErrDiverged) {
		t.Fatalf("erreur %v, attendu ErrDiverged", err)
	}
}

func TestReplayOfKilledServer(t *testing.T) {
	rules, arena := load(t)
	f, _ := record(t, rules, arena, 200, false) // jamais fermé
	sum, err := Play(f, rules, arena, nil)
	if err != nil {
		t.Fatal(err)
	}
	// La première manche (4 s, soit 120 ticks) est sur le disque.
	if !sum.Truncated || sum.Checks != 1 || sum.Ticks < 120 {
		t.Errorf("résumé inattendu : %+v", sum)
	}
}

func TestPlayRejectsOtherFiles(t *testing.T) {
	rules, arena := load(t)
	if _, err := Play(bytes.NewReader([]byte("pas un gzip")), rules, arena, nil); err == nil {
		t.Error("un fichier quelconque est accepté")
	}
	// Un vrai flux, dont l'en-tête n'est pas le bon.
	f := &file{}
	rec := NewRecorder(f, 1)
	rec.write([]byte{99}) // opération inconnue
	if err := rec.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := Play(f, rules, arena, nil); err == nil {
		t.Error("une opération inconnue est acceptée")
	}
}

func TestNilRecorder(t *testing.T) {
	var rec *Recorder
	rec.Join(1, "Alice")
	rec.Leave(1)
	rec.Input(1, game.Input{})
	rec.Step()
	rec.Check(nil)
	if err := rec.Close(); err != nil {
		t.Fatal(err)
	}
}

// full est un disque plein.
type full struct{ closed bool }

func (*full) Write([]byte) (int, error) { return 0, errors.New("disque plein") }
func (f *full) Close() error            { f.closed = true; return nil }

func TestWriteErrorIsReportedAtClose(t *testing.T) {
	dst := &full{}
	rec := NewRecorder(dst, 1)
	rules, arena := load(t)
	rec.Step()
	rec.Check(game.NewWorld(game.Config{Seed: 1, Map: arena, Rules: rules}))
	if err := rec.Close(); err == nil || !dst.closed {
		t.Errorf("erreur %v, fichier fermé : %v", err, dst.closed)
	}
}
