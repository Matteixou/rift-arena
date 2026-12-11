// Package assets lit les fichiers partagés avec le client (shared/) : règles
// du jeu et carte. Le paquet game, lui, ne fait aucune I/O.
package assets

import (
	"fmt"
	"os"
	"path/filepath"

	"riftarena/internal/game"
)

// Load lit dir/config.json et dir/maps/arena.json, et les valide.
func Load(dir string) (*game.Rules, *game.Map, error) {
	data, err := os.ReadFile(filepath.Join(dir, "config.json"))
	if err != nil {
		return nil, nil, fmt.Errorf("lecture des règles : %w", err)
	}
	rules, err := game.ParseRules(data)
	if err != nil {
		return nil, nil, err
	}
	data, err = os.ReadFile(filepath.Join(dir, "maps", "arena.json"))
	if err != nil {
		return nil, nil, fmt.Errorf("lecture de la carte : %w", err)
	}
	arena, err := game.ParseMap(data)
	if err != nil {
		return nil, nil, err
	}
	return rules, arena, nil
}
