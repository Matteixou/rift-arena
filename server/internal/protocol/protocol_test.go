package protocol

import (
	"bytes"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"riftarena/internal/game"
)

var update = flag.Bool("update", false, "régénère shared/testdata/protocol.golden.json")

var sharedDir = filepath.Join("..", "..", "..", "shared")

func TestClientMessagesRoundTrip(t *testing.T) {
	in := game.Input{Seq: 4_000_000_001, Buttons: game.ButtonUp | game.ButtonFire, Angle: 40000, Weapon: 2, ViewTick: 3_000_000_002, ViewFrac: 200}
	next := game.Input{Seq: in.Seq + 1, Buttons: game.ButtonDown, Angle: 1, Weapon: 0, ViewTick: in.ViewTick, ViewFrac: 210}
	cases := []struct {
		data []byte
		want any
	}{
		{AppendJoin(nil, "Rift_Runner-7"), Join{Name: "Rift_Runner-7"}},
		{AppendRejoin(nil, "Rift_Runner-7", testToken()), Join{Name: "Rift_Runner-7", Token: testToken()}},
		{AppendInput(nil, in), Inputs{N: 1, In: [MaxInputs]game.Input{in}}},
		{AppendInputs(nil, in, next), Inputs{N: 2, In: [MaxInputs]game.Input{in, next}}},
		{AppendPing(nil, 123456789), Ping{ClientTime: 123456789}},
	}
	for _, c := range cases {
		got, err := DecodeClient(c.data)
		if err != nil || !reflect.DeepEqual(got, c.want) {
			t.Fatalf("% x → %+v (%v), attendu %+v", c.data, got, err, c.want)
		}
	}
	if n := len(AppendInput(nil, in)); n != 14 {
		t.Fatalf("Input de %d octets, 14 attendus", n)
	}
	if n := len(AppendInputs(nil, in, next)); n != 27 {
		t.Fatalf("Input double de %d octets, 27 attendus", n)
	}
	if n := len(AppendJoin(nil, "seize_caracteres")); n != 18 {
		t.Fatalf("Join de %d octets, 18 au plus", n)
	}
	if n := len(AppendRejoin(nil, "seize_caracteres", testToken())); n != 34 {
		t.Fatalf("Join avec jeton de %d octets, 34 au plus", n)
	}
}

// testToken rend un jeton reconnaissable : 0x01, 0x02… 0x10.
func testToken() Token {
	var t Token
	for i := range t {
		t[i] = byte(i + 1)
	}
	return t
}

func TestDecodeClientRejectsMalformed(t *testing.T) {
	cases := map[string][]byte{
		"vide":               nil,
		"type inconnu":       {0x7f},
		"type serveur":       {MsgSnapshot, 0, 0},
		"Join sans longueur": {MsgJoin},
		"Join tronqué":       {MsgJoin, 5, 'a', 'b'},
		"Join trop long":     append(AppendJoin(nil, "abc"), 'x'),
		"jeton tronqué":      AppendRejoin(nil, "abc", testToken())[:20],
		"jeton trop long":    append(AppendRejoin(nil, "abc", testToken()), 0),
		"pseudo trop court":  AppendJoin(nil, "ab"),
		"pseudo trop long":   AppendJoin(nil, "dix-sept_lettres_"),
		"pseudo accentué":    AppendJoin(nil, "Éloïse"),
		"pseudo avec espace": AppendJoin(nil, "a b c"),
		"Input vide":         {MsgInput},
		"Input court":        AppendInput(nil, game.Input{})[:13],
		"Input long":         append(AppendInput(nil, game.Input{}), 0),
		"Input double court": AppendInputs(nil, game.Input{}, game.Input{})[:26],
		"trois inputs":       AppendInputs(nil, game.Input{}, game.Input{}, game.Input{}),
		"Ping court":         {MsgPing, 1, 2},
	}
	for name, data := range cases {
		t.Run(name, func(t *testing.T) {
			if _, err := DecodeClient(data); !errors.Is(err, ErrMalformed) {
				t.Fatalf("ErrMalformed attendue, obtenu %v", err)
			}
		})
	}
}

func TestValidName(t *testing.T) {
	for name, want := range map[string]bool{
		"Bob": true, "x_X-9": true, "seize_caracteres": true,
		"ab": false, "dix-sept_lettres_": false, "<b>": false, "émile": false, "": false,
	} {
		if ValidName(name) != want {
			t.Errorf("ValidName(%q) = %v", name, !want)
		}
	}
}

func goldenSnapshot() Snapshot {
	return Snapshot{
		Tick: 5400, LastSeq: 10_801, Phase: game.PhasePlaying, TimeLeft: 1234, Ammo: 27,
		Players: []PlayerState{
			{ID: 1, X: 1200, Y: 23_880, Angle: 64, Health: 100, Weapon: 1, Flags: FlagFiring | FlagProtected},
			{ID: 513, X: -120, Y: 0, Angle: 255, Health: 0, Weapon: 2, Flags: FlagDead},
		},
		Events: []Event{
			{Kind: game.EventShot, Actor: 1, Angle: 16_384, Weapon: 1, Distance: 284},
			{Kind: game.EventHit, Actor: 1, Target: 513, Damage: 48},
			{Kind: game.EventKill, Actor: 1, Target: 513},
			{Kind: game.EventSpawn, Actor: 513},
			{Kind: game.EventRoundEnd},
			{Kind: game.EventRoundStart},
		},
	}
}

func goldenScore() Score {
	return Score{Entries: []ScoreEntry{
		{ID: 1, Kills: 12, Deaths: 3, Name: "Alice"},
		{ID: 513, Kills: 0, Deaths: 65_535, Name: "seize_caracteres"},
	}}
}

func TestServerMessagesRoundTrip(t *testing.T) {
	snap := goldenSnapshot()
	cases := []struct {
		data []byte
		want any
	}{
		{AppendWelcome(nil, Welcome{PlayerID: 7, Seed: 0xdeadbeef, Tick: 99, Token: testToken()}), Welcome{PlayerID: 7, Seed: 0xdeadbeef, Tick: 99, Token: testToken()}},
		{AppendPong(nil, Pong{ClientTime: 5, Tick: 6}), Pong{ClientTime: 5, Tick: 6}},
		{AppendScore(nil, goldenScore()), goldenScore()},
		{AppendSnapshot(nil, &snap), snap},
	}
	for _, c := range cases {
		got, err := DecodeServer(c.data)
		if err != nil || !reflect.DeepEqual(got, c.want) {
			t.Fatalf("% x\n→ %+v (%v)\nattendu %+v", c.data, got, err, c.want)
		}
	}
	if n, want := len(AppendSnapshot(nil, &snap)), SnapshotSize(&snap); n != want {
		t.Fatalf("SnapshotSize = %d, encodé %d", want, n)
	}
}

func TestDecodeServerRejectsMalformed(t *testing.T) {
	snap := goldenSnapshot()
	full := AppendSnapshot(nil, &snap)
	badEvent := slicesClone(full)
	badEvent[len(badEvent)-1] = 99 // dernier événement : type inconnu
	cases := map[string][]byte{
		"vide":               nil,
		"type inconnu":       {0x7f},
		"type client":        AppendPing(nil, 1),
		"Welcome tronqué":    AppendWelcome(nil, Welcome{})[:5],
		"Welcome sans jeton": AppendWelcome(nil, Welcome{})[:11],
		"octet en trop":      append(AppendPong(nil, Pong{}), 0),
		"Score tronqué":      AppendScore(nil, goldenScore())[:12],
		"Snapshot tronqué":   full[:len(full)-3],
		"événement inconnu":  badEvent,
	}
	for name, data := range cases {
		t.Run(name, func(t *testing.T) {
			if _, err := DecodeServer(data); !errors.Is(err, ErrMalformed) {
				t.Fatalf("ErrMalformed attendue, obtenu %v", err)
			}
		})
	}
}

func slicesClone(b []byte) []byte { return append([]byte(nil), b...) }

func TestMergeEvents(t *testing.T) {
	// Un tir de fusil à pompe : 6 plombs autour de l'angle 100, dont 3 touchent
	// la même cible, puis l'élimination.
	var events []game.Event
	for i, a := range []uint16{65_530, 10, 100, 190, 200, 70} {
		events = append(events, game.Event{Kind: game.EventShot, Actor: 1, Weapon: 2, Angle: a, Distance: float64(100 + i)})
		if i%2 == 0 {
			events = append(events, game.Event{Kind: game.EventHit, Actor: 1, Target: 2, Damage: 8})
		}
	}
	events = append(events,
		game.Event{Kind: game.EventKill, Actor: 1, Target: 2},
		game.Event{Kind: game.EventShot, Actor: 3, Angle: 5, Distance: 12.4},
	)
	got := mergeEvents(events)
	want := []Event{
		// Écarts au premier plomb : 0, 16, 106, 196, 206, 76 → moyenne 100.
		{Kind: game.EventShot, Actor: 1, Weapon: 2, Angle: 65_530 + 100 - 65_536, Distance: 105},
		{Kind: game.EventHit, Actor: 1, Target: 2, Damage: 24},
		{Kind: game.EventKill, Actor: 1, Target: 2},
		{Kind: game.EventShot, Actor: 3, Angle: 5, Distance: 12},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("%+v\nattendu %+v", got, want)
	}
}

func loadWorld(t *testing.T, players int) *game.World {
	t.Helper()
	rulesData, err := os.ReadFile(filepath.Join(sharedDir, "config.json"))
	if err != nil {
		t.Fatal(err)
	}
	mapData, err := os.ReadFile(filepath.Join(sharedDir, "maps", "arena.json"))
	if err != nil {
		t.Fatal(err)
	}
	rules, err := game.ParseRules(rulesData)
	if err != nil {
		t.Fatal(err)
	}
	arena, err := game.ParseMap(mapData)
	if err != nil {
		t.Fatal(err)
	}
	w := game.NewWorld(game.Config{Seed: 1, Map: arena, Rules: rules})
	for id := range players {
		if err := w.AddPlayer(game.PlayerID(id+1), "bot"); err != nil {
			t.Fatal(err)
		}
	}
	return w
}

func TestBuildSnapshot(t *testing.T) {
	w := loadWorld(t, 2)
	w.ApplyInput(1, game.Input{Angle: 16_384, Weapon: 1, Buttons: game.ButtonReload})
	events := []game.Event{{Kind: game.EventShot, Actor: 2, Distance: 50}}
	s := BuildSnapshot(w, events)
	if s.Tick != 0 || s.Phase != game.PhasePlaying || s.TimeLeft != 1800 || len(s.Players) != 2 {
		t.Fatalf("en-tête inattendu : %+v", s)
	}
	p1, p2 := s.Players[0], s.Players[1]
	world1, _ := w.Player(1)
	if p1.ID != 1 || p1.X != int16(world1.X) || p1.Y != int16(world1.Y) || p1.Angle != 64 || p1.Health != 100 || p1.Weapon != 1 {
		t.Fatalf("joueur 1 : %+v", p1)
	}
	// Chargeur plein : R ne recharge pas. Les deux joueurs viennent d'apparaître.
	if p1.Flags != FlagProtected || p2.Flags != FlagProtected|FlagFiring {
		t.Fatalf("drapeaux %08b et %08b", p1.Flags, p2.Flags)
	}
}

// TestSnapshotBudget vérifie le budget du cahier des charges : moins de 200
// octets pour 10 joueurs dans un tick chargé (3 tirs, dont un de fusil à
// pompe, 2 impacts et une élimination).
func TestSnapshotBudget(t *testing.T) {
	w := loadWorld(t, 10)
	var events []game.Event
	for range 6 {
		events = append(events, game.Event{Kind: game.EventShot, Actor: 1, Weapon: 2, Distance: 80})
	}
	events = append(events,
		game.Event{Kind: game.EventHit, Actor: 1, Target: 2, Damage: 8},
		game.Event{Kind: game.EventHit, Actor: 1, Target: 2, Damage: 8},
		game.Event{Kind: game.EventShot, Actor: 3, Weapon: 1, Distance: 400},
		game.Event{Kind: game.EventShot, Actor: 4, Weapon: 0, Distance: 300},
		game.Event{Kind: game.EventHit, Actor: 4, Target: 5, Damage: 20},
		game.Event{Kind: game.EventKill, Actor: 4, Target: 5},
	)
	s := BuildSnapshot(w, events)
	if n := len(AppendSnapshot(nil, &s)); n >= 200 {
		t.Fatalf("snapshot de %d octets pour 10 joueurs, budget 200", n)
	}
}

func TestAngleToByte(t *testing.T) {
	for in, want := range map[uint16]uint8{0: 0, 127: 0, 128: 1, 16_384: 64, 65_408: 0, 65_407: 255} {
		if got := AngleToByte(in); got != want {
			t.Errorf("AngleToByte(%d) = %d, attendu %d", in, got, want)
		}
	}
}

// golden est le fichier de référence partagé avec client/src/net/protocol.test.ts.
type golden struct {
	Join     goldenJoin     `json:"join"`
	Rejoin   goldenRejoin   `json:"rejoin"`
	Input    goldenInput    `json:"input"`
	Inputs   goldenInputs   `json:"inputs"`
	Ping     goldenPing     `json:"ping"`
	Welcome  goldenWelcome  `json:"welcome"`
	Pong     goldenPong     `json:"pong"`
	Score    goldenScoreMsg `json:"score"`
	Snapshot goldenSnap     `json:"snapshot"`
}

type goldenJoin struct {
	Hex  string `json:"hex"`
	Name string `json:"name"`
}

type goldenRejoin struct {
	Hex   string `json:"hex"`
	Name  string `json:"name"`
	Token string `json:"token"` // en hexadécimal
}

type goldenInput struct {
	Hex     string `json:"hex"`
	Seq     uint32 `json:"seq"`
	Buttons uint8  `json:"buttons"`
	Angle   uint16 `json:"angle"`
	Weapon  uint8  `json:"weapon"`
	// Instant vu par le joueur : tick et fraction en 256es.
	ViewTick uint32 `json:"viewTick"`
	ViewFrac uint8  `json:"viewFrac"`
}

// goldenInputs : deux inputs dans un même message. Chacun garde le hex de
// son envoi seul.
type goldenInputs struct {
	Hex    string        `json:"hex"`
	Inputs []goldenInput `json:"inputs"`
}

type goldenPing struct {
	Hex        string `json:"hex"`
	ClientTime uint32 `json:"clientTime"`
}

type goldenWelcome struct {
	Hex      string `json:"hex"`
	PlayerID uint16 `json:"playerId"`
	Seed     uint32 `json:"seed"`
	Tick     uint32 `json:"tick"`
	Token    string `json:"token"` // en hexadécimal
}

type goldenPong struct {
	Hex        string `json:"hex"`
	ClientTime uint32 `json:"clientTime"`
	Tick       uint32 `json:"tick"`
}

type goldenScoreMsg struct {
	Hex     string       `json:"hex"`
	Entries []ScoreEntry `json:"entries"`
}

type goldenSnap struct {
	Hex      string        `json:"hex"`
	Tick     uint32        `json:"tick"`
	LastSeq  uint32        `json:"lastSeq"`
	Phase    uint8         `json:"phase"`
	TimeLeft uint16        `json:"timeLeft"`
	Ammo     uint8         `json:"ammo"`
	Players  []PlayerState `json:"players"`
	Events   []Event       `json:"events"`
}

func goldenOne(in game.Input) goldenInput {
	return goldenInput{Hex: hex.EncodeToString(AppendInput(nil, in)), Seq: in.Seq, Buttons: uint8(in.Buttons), Angle: in.Angle, Weapon: in.Weapon, ViewTick: in.ViewTick, ViewFrac: in.ViewFrac}
}

func TestGolden(t *testing.T) {
	in := game.Input{Seq: 4_000_000_001, Buttons: game.ButtonUp | game.ButtonRight | game.ButtonFire, Angle: 40_000, Weapon: 2, ViewTick: 3_000_000_002, ViewFrac: 200}
	next := game.Input{Seq: in.Seq + 1, Buttons: game.ButtonLeft, Angle: 12_345, Weapon: 2, ViewTick: in.ViewTick + 1, ViewFrac: 8}
	welcome := Welcome{PlayerID: 7, Seed: 0xdeadbeef, Tick: 5400, Token: testToken()}
	token := testToken()
	pong := Pong{ClientTime: 123_456_789, Tick: 5401}
	snap := goldenSnapshot()
	g := golden{
		Join:     goldenJoin{Hex: hex.EncodeToString(AppendJoin(nil, "Rift_Runner-7")), Name: "Rift_Runner-7"},
		Rejoin:   goldenRejoin{Hex: hex.EncodeToString(AppendRejoin(nil, "Rift_Runner-7", token)), Name: "Rift_Runner-7", Token: hex.EncodeToString(token[:])},
		Input:    goldenOne(in),
		Inputs:   goldenInputs{Hex: hex.EncodeToString(AppendInputs(nil, in, next)), Inputs: []goldenInput{goldenOne(in), goldenOne(next)}},
		Ping:     goldenPing{Hex: hex.EncodeToString(AppendPing(nil, 987_654_321)), ClientTime: 987_654_321},
		Welcome:  goldenWelcome{Hex: hex.EncodeToString(AppendWelcome(nil, welcome)), PlayerID: 7, Seed: welcome.Seed, Tick: welcome.Tick, Token: hex.EncodeToString(token[:])},
		Pong:     goldenPong{Hex: hex.EncodeToString(AppendPong(nil, pong)), ClientTime: pong.ClientTime, Tick: pong.Tick},
		Score:    goldenScoreMsg{Hex: hex.EncodeToString(AppendScore(nil, goldenScore())), Entries: goldenScore().Entries},
		Snapshot: goldenSnap{Hex: hex.EncodeToString(AppendSnapshot(nil, &snap)), Tick: snap.Tick, LastSeq: snap.LastSeq, Phase: uint8(snap.Phase), TimeLeft: snap.TimeLeft, Ammo: snap.Ammo, Players: snap.Players, Events: snap.Events},
	}
	got, err := json.MarshalIndent(g, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	got = append(got, '\n')
	path := filepath.Join(sharedDir, "testdata", "protocol.golden.json")
	if *update {
		if err := os.WriteFile(path, got, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	want, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("%v (lancer go test ./internal/protocol -run Golden -update)", err)
	}
	if !bytes.Equal(bytes.ReplaceAll(want, []byte("\r\n"), []byte("\n")), got) {
		t.Fatal("le format a changé : relancer avec -update si c'est voulu, puis mettre à jour le client")
	}
}
