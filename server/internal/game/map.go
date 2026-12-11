package game

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
)

// Tile est le contenu d'une case de la carte.
type Tile uint8

const (
	TileEmpty Tile = iota
	TileWall       // bloque le déplacement et les tirs
	TileCrate      // bloque seulement le déplacement
)

// Point est une position en dixièmes d'unité.
type Point struct {
	X, Y int32
}

// Map est une carte en tuiles carrées. Elle est immuable une fois lue : le monde
// et ses clones la partagent.
type Map struct {
	ID       string
	Name     string
	Width    int   // en tuiles
	Height   int   // en tuiles
	TileSize int32 // côté d'une tuile, en dixièmes d'unité
	Spawns   []Point
	tiles    []Tile
}

// At rend la tuile (tx, ty). Hors de la carte, tout est mur.
func (m *Map) At(tx, ty int) Tile {
	if tx < 0 || ty < 0 || tx >= m.Width || ty >= m.Height {
		return TileWall
	}
	return m.tiles[ty*m.Width+tx]
}

// BlocksMove indique si la tuile empêche le passage d'un joueur.
func (m *Map) BlocksMove(tx, ty int) bool {
	return m.At(tx, ty) != TileEmpty
}

// BlocksShot indique si la tuile arrête les balles.
func (m *Map) BlocksShot(tx, ty int) bool {
	return m.At(tx, ty) == TileWall
}

// SizeUnits rend la largeur et la hauteur de la carte en unités.
func (m *Map) SizeUnits() (float64, float64) {
	ts := float64(m.TileSize) / FixedScale
	return float64(m.Width) * ts, float64(m.Height) * ts
}

// RaycastWalls rend la distance, en unités, entre (ox, oy) et le premier mur
// rencontré dans la direction (dx, dy), qui doit être unitaire. Le résultat est
// plafonné à maxDist. Les caisses laissent passer les tirs.
func (m *Map) RaycastWalls(ox, oy, dx, dy, maxDist float64) float64 {
	ts := float64(m.TileSize) / FixedScale
	tx := int(math.Floor(ox / ts))
	ty := int(math.Floor(oy / ts))
	if m.BlocksShot(tx, ty) {
		return 0
	}
	stepX, tMaxX, tDeltaX := ddaAxis(ox, dx, tx, ts)
	stepY, tMaxY, tDeltaY := ddaAxis(oy, dy, ty, ts)
	for {
		var t float64
		if tMaxX < tMaxY {
			t = tMaxX
			tMaxX += tDeltaX
			tx += stepX
		} else {
			t = tMaxY
			tMaxY += tDeltaY
			ty += stepY
		}
		if t >= maxDist {
			return maxDist
		}
		if m.BlocksShot(tx, ty) {
			return t
		}
	}
}

// ddaAxis prépare le parcours de grille (DDA) sur un axe.
func ddaAxis(origin, dir float64, cell int, ts float64) (step int, tMax, tDelta float64) {
	switch {
	case dir > 0:
		return 1, (float64(cell+1)*ts - origin) / dir, ts / dir
	case dir < 0:
		return -1, (float64(cell)*ts - origin) / dir, -ts / dir
	default:
		return 0, math.Inf(1), math.Inf(1)
	}
}

// --- Lecture du format JSON de Tiled -----------------------------------------

type tiledMap struct {
	Width       int             `json:"width"`
	Height      int             `json:"height"`
	TileWidth   int             `json:"tilewidth"`
	TileHeight  int             `json:"tileheight"`
	Orientation string          `json:"orientation"`
	Infinite    bool            `json:"infinite"`
	Properties  []tiledProperty `json:"properties"`
	Tilesets    []tiledTileset  `json:"tilesets"`
	Layers      []tiledLayer    `json:"layers"`
}

type tiledProperty struct {
	Name  string `json:"name"`
	Value any    `json:"value"`
}

type tiledTileset struct {
	FirstGID int    `json:"firstgid"`
	Source   string `json:"source"`
	Tiles    []struct {
		ID    int    `json:"id"`
		Type  string `json:"type"`
		Class string `json:"class"`
	} `json:"tiles"`
}

type tiledLayer struct {
	Name     string          `json:"name"`
	Type     string          `json:"type"`
	Width    int             `json:"width"`
	Height   int             `json:"height"`
	Encoding string          `json:"encoding"`
	Data     json.RawMessage `json:"data"`
	Objects  []struct {
		X float64 `json:"x"`
		Y float64 `json:"y"`
	} `json:"objects"`
}

// Noms des calques et des types de tuiles attendus dans le fichier Tiled.
const (
	collisionLayer = "collision"
	spawnLayer     = "spawns"
)

// gidMask retire les bits de retournement que Tiled stocke dans les gid.
const gidMask = 0x1FFFFFFF

// ParseMap lit une carte exportée par Tiled (JSON, tuiles orthogonales, calque
// de tuiles « collision » et calque d'objets « spawns »).
func ParseMap(data []byte) (*Map, error) {
	var tm tiledMap
	if err := json.Unmarshal(data, &tm); err != nil {
		return nil, fmt.Errorf("carte : %w", err)
	}
	m, err := tm.build()
	if err != nil {
		return nil, fmt.Errorf("carte : %w", err)
	}
	return m, nil
}

func (tm *tiledMap) build() (*Map, error) {
	switch {
	case tm.Orientation != "orthogonal" || tm.Infinite:
		return nil, errors.New("seules les cartes orthogonales de taille fixe sont gérées")
	case tm.TileWidth <= 0 || tm.TileWidth != tm.TileHeight:
		return nil, errors.New("les tuiles doivent être carrées")
	case tm.Width <= 0 || tm.Height <= 0:
		return nil, errors.New("dimensions invalides")
	}
	kinds, err := tm.tileKinds()
	if err != nil {
		return nil, err
	}
	m := &Map{
		ID:       "map",
		Width:    tm.Width,
		Height:   tm.Height,
		TileSize: int32(tm.TileWidth) * FixedScale,
		tiles:    make([]Tile, tm.Width*tm.Height),
	}
	for _, p := range tm.Properties {
		if s, ok := p.Value.(string); ok && p.Name == "id" {
			m.ID = s
		} else if ok && p.Name == "name" {
			m.Name = s
		}
	}
	var foundTiles, foundSpawns bool
	for _, l := range tm.Layers {
		switch {
		case l.Name == collisionLayer && l.Type == "tilelayer":
			if err := m.fillTiles(l, kinds); err != nil {
				return nil, err
			}
			foundTiles = true
		case l.Name == spawnLayer && l.Type == "objectgroup":
			for _, o := range l.Objects {
				m.Spawns = append(m.Spawns, Point{
					X: int32(math.Round(o.X * FixedScale)),
					Y: int32(math.Round(o.Y * FixedScale)),
				})
			}
			foundSpawns = true
		}
	}
	switch {
	case !foundTiles:
		return nil, fmt.Errorf("calque de tuiles %q introuvable", collisionLayer)
	case !foundSpawns || len(m.Spawns) == 0:
		return nil, fmt.Errorf("calque %q absent ou vide", spawnLayer)
	}
	for i, s := range m.Spawns {
		tx, ty := int(floorDiv(s.X, m.TileSize)), int(floorDiv(s.Y, m.TileSize))
		if m.BlocksMove(tx, ty) {
			return nil, fmt.Errorf("point d'apparition %d dans un obstacle", i+1)
		}
	}
	return m, nil
}

// tileKinds associe chaque gid à un type de tuile, d'après le type (ou la
// classe) déclaré sur la tuile dans le jeu de tuiles.
func (tm *tiledMap) tileKinds() (map[uint32]Tile, error) {
	kinds := map[uint32]Tile{}
	for _, ts := range tm.Tilesets {
		if ts.Source != "" {
			return nil, errors.New("les jeux de tuiles externes (.tsj) ne sont pas gérés : les intégrer à la carte")
		}
		for _, t := range ts.Tiles {
			kind := t.Type
			if kind == "" {
				kind = t.Class
			}
			gid := uint32(ts.FirstGID + t.ID)
			switch kind {
			case "wall":
				kinds[gid] = TileWall
			case "crate":
				kinds[gid] = TileCrate
			default:
				return nil, fmt.Errorf("tuile %d : type %q inconnu (attendu wall ou crate)", gid, kind)
			}
		}
	}
	return kinds, nil
}

func (m *Map) fillTiles(l tiledLayer, kinds map[uint32]Tile) error {
	if l.Encoding != "" && l.Encoding != "csv" {
		return fmt.Errorf("encodage %q non géré : exporter le calque en CSV", l.Encoding)
	}
	if l.Width != m.Width || l.Height != m.Height {
		return errors.New("le calque de collision n'a pas la taille de la carte")
	}
	var gids []uint32
	if err := json.Unmarshal(l.Data, &gids); err != nil {
		return fmt.Errorf("données du calque de collision : %w", err)
	}
	if len(gids) != m.Width*m.Height {
		return fmt.Errorf("calque de collision : %d tuiles au lieu de %d", len(gids), m.Width*m.Height)
	}
	for i, raw := range gids {
		gid := raw & gidMask
		if gid == 0 {
			continue
		}
		kind, ok := kinds[gid]
		if !ok {
			return fmt.Errorf("tuile %d sans type dans le jeu de tuiles", gid)
		}
		m.tiles[i] = kind
	}
	return nil
}
