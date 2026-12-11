package game

import (
	"encoding/json"
	"math"
	"testing"
)

func TestParseSharedMap(t *testing.T) {
	m := loadArena(t)
	if m.ID != "arena" || m.Name != "Arène" {
		t.Fatalf("identité inattendue : %q %q", m.ID, m.Name)
	}
	if m.Width != 50 || m.Height != 50 || m.TileSize != 480 || len(m.Spawns) != 8 {
		t.Fatalf("dimensions inattendues : %dx%d, tuile %d, %d apparitions",
			m.Width, m.Height, m.TileSize, len(m.Spawns))
	}
	if w, h := m.SizeUnits(); w != 2400 || h != 2400 {
		t.Fatalf("taille %vx%v au lieu de 2400x2400", w, h)
	}
	walls, crates := 0, 0
	for y := range m.Height {
		for x := range m.Width {
			switch m.At(x, y) {
			case TileWall:
				walls++
			case TileCrate:
				crates++
			}
			border := x == 0 || y == 0 || x == m.Width-1 || y == m.Height-1
			if border && m.At(x, y) != TileWall {
				t.Fatalf("bordure ouverte en (%d, %d)", x, y)
			}
		}
	}
	if walls == 0 || crates == 0 {
		t.Fatalf("%d murs et %d caisses : la carte doit avoir les deux", walls, crates)
	}
	if m.At(-1, 0) != TileWall || m.At(0, 50) != TileWall {
		t.Fatal("l'extérieur de la carte doit être un mur")
	}
}

// tiledFixture rend une petite carte Tiled valide de 3 × 3, à modifier par cas.
func tiledFixture() map[string]any {
	return map[string]any{
		"width": 3, "height": 3, "tilewidth": 48, "tileheight": 48,
		"orientation": "orthogonal", "infinite": false,
		"properties": []any{map[string]any{"name": "id", "value": "mini"}},
		"tilesets": []any{map[string]any{
			"firstgid": 1,
			"tiles": []any{
				map[string]any{"id": 0, "type": "wall"},
				map[string]any{"id": 1, "class": "crate"},
			},
		}},
		"layers": []any{
			map[string]any{
				"name": "collision", "type": "tilelayer", "width": 3, "height": 3,
				"data": []any{1, 1, 1, 1, 0, 2 | 0x80000000, 1, 1, 1},
			},
			map[string]any{
				"name": "spawns", "type": "objectgroup",
				"objects": []any{map[string]any{"x": 72, "y": 72}},
			},
		},
	}
}

func layer(m map[string]any, i int) map[string]any {
	return m["layers"].([]any)[i].(map[string]any)
}

func TestParseMapFixture(t *testing.T) {
	data, _ := json.Marshal(tiledFixture())
	m, err := ParseMap(data)
	if err != nil {
		t.Fatal(err)
	}
	if m.ID != "mini" || m.At(1, 1) != TileEmpty || m.At(0, 0) != TileWall {
		t.Fatalf("carte mal lue : %+v", m)
	}
	// Type déclaré par « class » et bit de retournement de Tiled ignoré.
	if m.At(2, 1) != TileCrate {
		t.Fatalf("tuile (2, 1) = %d, caisse attendue", m.At(2, 1))
	}
	if m.Spawns[0] != (Point{X: 720, Y: 720}) {
		t.Fatalf("apparition = %+v", m.Spawns[0])
	}
}

func TestParseMapErrors(t *testing.T) {
	cases := map[string]func(m map[string]any){
		"isométrique":        func(m map[string]any) { m["orientation"] = "isometric" },
		"infinie":            func(m map[string]any) { m["infinite"] = true },
		"tuiles non carrées": func(m map[string]any) { m["tileheight"] = 32 },
		"largeur nulle":      func(m map[string]any) { m["width"] = 0 },
		"jeu externe": func(m map[string]any) {
			m["tilesets"] = []any{map[string]any{"firstgid": 1, "source": "tiles.tsj"}}
		},
		"type inconnu": func(m map[string]any) {
			m["tilesets"] = []any{map[string]any{"firstgid": 1, "tiles": []any{
				map[string]any{"id": 0, "type": "lave"},
			}}}
		},
		"gid sans type":        func(m map[string]any) { layer(m, 0)["data"] = []any{1, 1, 1, 1, 0, 7, 1, 1, 1} },
		"sans collision":       func(m map[string]any) { layer(m, 0)["name"] = "sol" },
		"sans apparitions":     func(m map[string]any) { layer(m, 1)["name"] = "objets" },
		"apparitions vides":    func(m map[string]any) { layer(m, 1)["objects"] = []any{} },
		"apparition dans mur":  func(m map[string]any) { layer(m, 1)["objects"] = []any{map[string]any{"x": 10, "y": 10}} },
		"encodage base64":      func(m map[string]any) { layer(m, 0)["encoding"] = "base64" },
		"calque trop petit":    func(m map[string]any) { layer(m, 0)["width"] = 2 },
		"données incomplètes":  func(m map[string]any) { layer(m, 0)["data"] = []any{1, 1, 1} },
		"données non tableau":  func(m map[string]any) { layer(m, 0)["data"] = "AAAA" },
		"dimensions illisible": func(m map[string]any) { m["width"] = "trois" },
	}
	for name, mutate := range cases {
		t.Run(name, func(t *testing.T) {
			fx := tiledFixture()
			mutate(fx)
			data, _ := json.Marshal(fx)
			if _, err := ParseMap(data); err == nil {
				t.Fatal("erreur attendue")
			}
		})
	}
}

func TestRaycastWalls(t *testing.T) {
	m := asciiMap(t,
		"##########",
		"#....+..##",
		"#........#",
		"##########",
	)
	const eps = 1e-9
	cases := []struct {
		name               string
		ox, oy, dx, dy, mx float64
		want               float64
	}{
		// Depuis x = 72 vers la droite : la caisse (colonne 5) ne bloque pas,
		// le mur de la colonne 8 commence à x = 384.
		{"traverse la caisse", 72, 72, 1, 0, 1000, 384 - 72},
		{"vers la gauche", 200, 72, -1, 0, 1000, 200 - 48},
		{"vers le haut", 100, 120, 0, -1, 1000, 120 - 48},
		{"plafonné à la portée", 72, 72, 1, 0, 100, 100},
		{"origine dans un mur", 10, 10, 1, 0, 1000, 0},
		{"diagonale", 72, 72, math.Sqrt2 / 2, math.Sqrt2 / 2, 1000, (144 - 72) * math.Sqrt2},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := m.RaycastWalls(c.ox, c.oy, c.dx, c.dy, c.mx)
			if math.Abs(got-c.want) > eps {
				t.Fatalf("distance %v, attendu %v", got, c.want)
			}
		})
	}
}
