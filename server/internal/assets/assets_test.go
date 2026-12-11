package assets

import (
	"path/filepath"
	"testing"
)

func TestLoad(t *testing.T) {
	rules, arena, err := Load(filepath.Join("..", "..", "..", "shared"))
	if err != nil {
		t.Fatal(err)
	}
	if rules.TickRate != 30 || arena.ID != "arena" || len(arena.Spawns) != 8 {
		t.Fatalf("règles %d ticks/s, carte %q, %d apparitions", rules.TickRate, arena.ID, len(arena.Spawns))
	}
	if _, _, err := Load(t.TempDir()); err == nil {
		t.Fatal("dossier vide accepté")
	}
}
