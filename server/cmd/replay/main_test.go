package main

import (
	"bytes"
	"path/filepath"
	"strings"
	"testing"

	"riftarena/internal/assets"
	"riftarena/internal/game"
	"riftarena/internal/replay"
)

type memFile struct{ bytes.Buffer }

func (*memFile) Close() error { return nil }

func TestShow(t *testing.T) {
	rules, arena, err := assets.Load(filepath.Join("..", "..", "..", "shared"))
	if err != nil {
		t.Fatal(err)
	}
	rules.Round.Duration = 1
	rules.Round.Intermission = 1
	f := &memFile{}
	rec := replay.NewRecorder(f, 5)
	w := game.NewWorld(game.Config{Seed: 5, Map: arena, Rules: rules})
	if err := w.AddPlayer(1, "Alice"); err != nil {
		t.Fatal(err)
	}
	rec.Join(1, "Alice")
	for range 100 {
		w.Step(1 / float64(rules.TickRate))
		rec.Step()
	}
	rec.Check(w)
	if err := rec.Close(); err != nil {
		t.Fatal(err)
	}
	data := f.Bytes()

	var out strings.Builder
	if err := show(&out, bytes.NewReader(data), rules, arena, 0); err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"manche 1  classement", "manche 2  classement", "Alice", "100 ticks rejoués, 1 empreintes vérifiées"} {
		if !strings.Contains(out.String(), want) {
			t.Errorf("sortie sans %q :\n%s", want, out.String())
		}
	}
	out.Reset()
	if err := show(&out, bytes.NewReader(data), rules, arena, 2); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(out.String(), "manche 1 ") || !strings.Contains(out.String(), "manche 2 ") {
		t.Errorf("-round 2 devrait n'afficher que la manche 2 :\n%s", out.String())
	}
}
