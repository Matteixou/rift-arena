package room

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"testing"
	"time"

	"riftarena/internal/game"
	"riftarena/internal/protocol"
)

var quiet = slog.New(slog.NewTextHandler(io.Discard, nil))

func loadShared(t *testing.T) (*game.Rules, *game.Map) {
	t.Helper()
	dir := filepath.Join("..", "..", "..", "shared")
	rulesData, err := os.ReadFile(filepath.Join(dir, "config.json"))
	if err != nil {
		t.Fatal(err)
	}
	mapData, err := os.ReadFile(filepath.Join(dir, "maps", "arena.json"))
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
	return rules, arena
}

// newRoom crée un salon sans le démarrer : les tests appellent handle et tick
// eux-mêmes, sans horloge.
func newRoom(t *testing.T, edit func(*Config)) *Room {
	t.Helper()
	rules, arena := loadShared(t)
	cfg := Config{Code: "test42", Rules: rules, Map: arena, Seed: 1, MaxPlayers: 10, Logger: quiet}
	if edit != nil {
		edit(&cfg)
	}
	return New(cfg)
}

func join(t *testing.T, r *Room, name string) *Session {
	t.Helper()
	req := joinReq{name: name, reply: make(chan joinResult, 1)}
	r.handle(req)
	res := <-req.reply
	if res.err != nil {
		t.Fatalf("join %q : %v", name, res.err)
	}
	return res.s
}

func tryJoin(r *Room, name string) error {
	req := joinReq{name: name, reply: make(chan joinResult, 1)}
	r.handle(req)
	return (<-req.reply).err
}

// drain rend les messages en attente pour s, décodés.
func drain(t *testing.T, s *Session) []any {
	t.Helper()
	var msgs []any
	for {
		select {
		case b := <-s.out:
			m, err := protocol.DecodeServer(b)
			if err != nil {
				t.Fatal(err)
			}
			msgs = append(msgs, m)
		default:
			return msgs
		}
	}
}

func lastSnapshot(t *testing.T, s *Session) protocol.Snapshot {
	t.Helper()
	var snap *protocol.Snapshot
	for _, m := range drain(t, s) {
		if v, ok := m.(protocol.Snapshot); ok {
			snap = &v
		}
	}
	if snap == nil {
		t.Fatal("aucun snapshot")
	}
	return *snap
}

func lastScore(msgs []any) *protocol.Score {
	var score *protocol.Score
	for _, m := range msgs {
		if v, ok := m.(protocol.Score); ok {
			score = &v
		}
	}
	return score
}

// batch met un ou deux inputs dans un message, comme le décodeur.
func batch(ins ...game.Input) protocol.Inputs {
	m := protocol.Inputs{N: len(ins)}
	copy(m.In[:], ins)
	return m
}

func send(r *Room, s *Session, seq uint32, b game.Buttons) {
	r.handle(inputMsg{s, batch(game.Input{Seq: seq, Buttons: b})})
}

func TestJoinSendsWelcomeAndScore(t *testing.T) {
	r := newRoom(t, nil)
	alice := join(t, r, "Alice")
	msgs := drain(t, alice)
	if len(msgs) != 2 {
		t.Fatalf("messages : %+v", msgs)
	}
	if w, ok := msgs[0].(protocol.Welcome); !ok || w.PlayerID != 1 || w.Seed != uint32(r.world.RoundSeed()) {
		t.Fatalf("Welcome attendu, obtenu %+v", msgs[0])
	}
	if s, ok := msgs[1].(protocol.Score); !ok || len(s.Entries) != 1 || s.Entries[0].Name != "Alice" {
		t.Fatalf("Score attendu, obtenu %+v", msgs[1])
	}

	alice2 := join(t, r, "alice")
	if alice2.ID != 2 || alice2.Name != "alice2" {
		t.Fatalf("doublon : id %d, pseudo %q", alice2.ID, alice2.Name)
	}
	if s := lastScore(drain(t, alice)); s == nil || len(s.Entries) != 2 {
		t.Fatalf("Alice n'a pas reçu le nouveau tableau : %+v", s)
	}
}

func TestUniqueNameKeepsMaxLength(t *testing.T) {
	r := newRoom(t, nil)
	join(t, r, "seize_caracteres")
	if s := join(t, r, "seize_caracteres"); s.Name != "seize_caractere2" {
		t.Fatalf("pseudo %q", s.Name)
	}
}

func TestJoinRejections(t *testing.T) {
	r := newRoom(t, func(c *Config) { c.MaxPlayers = 2 })
	for _, name := range []string{"ab", "a b c", "<script>", "C0nn4rd", "xX_salope_Xx", "Pute_93"} {
		if err := tryJoin(r, name); !errors.Is(err, ErrBadName) {
			t.Errorf("%q : %v, ErrBadName attendue", name, err)
		}
	}
	join(t, r, "computer")
	join(t, r, "Depute")
	if err := tryJoin(r, "Charlie"); !errors.Is(err, ErrFull) {
		t.Fatalf("%v, ErrFull attendue", err)
	}
}

func TestNameAllowed(t *testing.T) {
	for name, want := range map[string]bool{
		"Mathsuo": true, "computer": true, "Pd_Fan": true, "bite_club": true,
		"pd": false, "PD-77": false, "f_u_c_k": false, "H1tl3r": false, "Sh1t": false,
	} {
		if got := nameAllowed(name); got != want {
			t.Errorf("nameAllowed(%q) = %v", name, got)
		}
	}
}

func TestInputsSpendCredits(t *testing.T) {
	r := newRoom(t, nil)
	s := join(t, r, "Alice")
	start, _ := r.world.Player(s.ID)
	for seq := uint32(1); seq <= 4; seq++ {
		send(r, s, seq, game.ButtonRight)
	}
	r.tick()
	if snap := lastSnapshot(t, s); snap.LastSeq != 2 {
		t.Fatalf("après un tick : dernier input %d, 2 attendu", snap.LastSeq)
	}
	r.tick()
	snap := lastSnapshot(t, s)
	p, _ := r.world.Player(s.ID)
	step := r.cfg.Rules.Move.Step
	if snap.LastSeq != 4 || p.X != start.X+4*step {
		t.Fatalf("dernier input %d, x %d → %d", snap.LastSeq, start.X, p.X)
	}
	if snap.Players[0].X != int16(p.X) || snap.Ammo != 12 {
		t.Fatalf("snapshot %+v", snap)
	}
}

func TestRejectsOldSequenceNumbers(t *testing.T) {
	r := newRoom(t, nil)
	s := join(t, r, "Alice")
	send(r, s, 5, game.ButtonRight)
	send(r, s, 5, game.ButtonRight)
	send(r, s, 3, game.ButtonRight)
	if q := r.members[s.ID].queue; len(q) != 1 {
		t.Fatalf("file %+v", q)
	}
}

// TestInputsOrderedByPlayerID vérifie que deux joueurs qui tirent dans le même
// tick sont traités dans l'ordre de leurs identifiants, quel que soit l'ordre
// d'arrivée.
func TestInputsOrderedByPlayerID(t *testing.T) {
	r := newRoom(t, nil)
	a := join(t, r, "Alice")
	b := join(t, r, "Bruno")
	r.handle(inputMsg{b, batch(game.Input{Seq: 1, Buttons: game.ButtonFire})})
	r.handle(inputMsg{a, batch(game.Input{Seq: 1, Buttons: game.ButtonFire})})
	r.tick()
	snap := lastSnapshot(t, a)
	var shooters []uint16
	for _, e := range snap.Events {
		if e.Kind == game.EventShot {
			shooters = append(shooters, e.Actor)
		}
	}
	if len(shooters) != 2 || shooters[0] != 1 || shooters[1] != 2 {
		t.Fatalf("tireurs dans l'ordre %v, [1 2] attendu", shooters)
	}
}

// TestBurstyArrivals simule la gigue d'un client honnête : 2 inputs par tick
// en moyenne, mais arrivés par paquets. Aucun ne doit être perdu et la file
// doit se vider.
func TestBurstyArrivals(t *testing.T) {
	r := newRoom(t, nil)
	s := join(t, r, "Alice")
	// Dont un blocage de 300 ms (retransmission TCP) suivi de son rattrapage.
	pattern := []int{0, 4, 2, 0, 4, 2, 0, 0, 6, 2, 1, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 20, 2, 2}
	seq := uint32(0)
	for i := range 300 {
		for range pattern[i%len(pattern)] {
			seq++
			send(r, s, seq, 0)
		}
		r.tick()
		mb := r.members[s.ID]
		if mb.overflow || mb.floodTicks > 0 {
			t.Fatalf("débordement au tick %d", i)
		}
		if i%len(pattern) == len(pattern)-1 && len(mb.queue) > 2 {
			t.Fatalf("arriéré de %d inputs après le rattrapage (tick %d)", len(mb.queue), i)
		}
		drain(t, s)
	}
	for range 4 {
		r.tick()
	}
	mb := r.members[s.ID]
	if len(mb.queue) != 0 || mb.lastApplied != seq {
		t.Fatalf("file %d, dernier input %d sur %d", len(mb.queue), mb.lastApplied, seq)
	}
}

func TestFloodDisconnects(t *testing.T) {
	r := newRoom(t, nil)
	s := join(t, r, "Alice")
	seq := uint32(0)
	ticks := 0
	for ; ticks < 10*r.cfg.Rules.TickRate; ticks++ {
		for range 3 { // un input de trop par tick
			seq++
			send(r, s, seq, 0)
		}
		r.tick()
		drain(t, s)
		select {
		case <-s.Done():
		default:
			continue
		}
		break
	}
	code, _ := s.CloseStatus()
	if code != protocol.CloseFlood {
		t.Fatalf("code %d", code)
	}
	// La file grossit d'un input par tick et déborde au tick d'index
	// inputQueueSize-2 ; la déconnexion tombe au 150e tick de débordement (5 s).
	if want := inputQueueSize - 3 + r.floodTicks; ticks != want {
		t.Fatalf("déconnecté après %d ticks, environ %d attendus", ticks, want)
	}
	if _, ok := r.world.Player(s.ID); ok {
		t.Fatal("le joueur est resté dans le monde")
	}
}

func TestSnapshotsDroppedWhenClientIsBehind(t *testing.T) {
	r := newRoom(t, nil)
	s := join(t, r, "Alice")
	for range 100 {
		r.tick()
	}
	if n := len(s.out); n != outQueueSize/2 {
		t.Fatalf("%d messages en file, %d attendus", n, outQueueSize/2)
	}
	select {
	case <-s.Done():
		t.Fatal("un client en retard sur les snapshots ne doit pas être déconnecté")
	default:
	}
}

func TestSlowClientDisconnected(t *testing.T) {
	r := newRoom(t, nil)
	slow := join(t, r, "Alice")
	for len(slow.out) < cap(slow.out) {
		slow.out <- nil
	}
	join(t, r, "Bruno") // nouveau tableau des scores : ne rentre plus
	if code, _ := slow.CloseStatus(); code != protocol.CloseTooSlow {
		t.Fatalf("code %d", code)
	}
	if len(r.members) != 1 {
		t.Fatalf("%d joueurs", len(r.members))
	}
}

func TestLeave(t *testing.T) {
	r := newRoom(t, nil)
	a := join(t, r, "Alice")
	b := join(t, r, "Bruno")
	drain(t, a)
	r.handle(leaveMsg{b})
	if code, _ := b.CloseStatus(); code != protocol.CloseNormal {
		t.Fatalf("code %d", code)
	}
	if s := lastScore(drain(t, a)); s == nil || len(s.Entries) != 1 {
		t.Fatalf("tableau %+v", s)
	}
	r.handle(leaveMsg{b}) // un second départ ne change rien
	r.handle(inputMsg{b, batch(game.Input{Seq: 1})})
	if len(r.members) != 1 {
		t.Fatalf("%d joueurs", len(r.members))
	}
}

func TestPing(t *testing.T) {
	r := newRoom(t, nil)
	s := join(t, r, "Alice")
	r.tick()
	drain(t, s)
	r.handle(pingMsg{s, 777})
	msgs := drain(t, s)
	if len(msgs) != 1 || msgs[0] != (protocol.Pong{ClientTime: 777, Tick: 1}) {
		t.Fatalf("%+v", msgs)
	}
}

func TestScoreSentOnNewRound(t *testing.T) {
	r := newRoom(t, func(c *Config) {
		rules := *c.Rules
		rules.Round.Duration = 0.1
		rules.Round.Intermission = 0.1
		c.Rules = &rules
	})
	s := join(t, r, "Alice")
	drain(t, s)
	sawStart := false
	for range 8 {
		r.tick()
		msgs := drain(t, s)
		for _, m := range msgs {
			snap, ok := m.(protocol.Snapshot)
			if !ok {
				continue
			}
			for _, e := range snap.Events {
				if e.Kind == game.EventRoundStart {
					sawStart = true
					if lastScore(msgs) == nil {
						t.Fatal("pas de tableau des scores à la nouvelle manche")
					}
				}
			}
		}
	}
	if !sawStart {
		t.Fatal("aucune nouvelle manche")
	}
}

func TestRoundResultsReported(t *testing.T) {
	var got []Result
	r := newRoom(t, func(c *Config) {
		rules := *c.Rules
		rules.Round.Duration = 0.1
		rules.Round.Intermission = 0 // la manche suivante démarre dans le même tick
		c.Rules = &rules
		c.OnRoundEnd = func(res Result) { got = append(got, res) }
	})
	join(t, r, "Alice")
	join(t, r, "Bruno")
	for range 4 {
		r.tick()
	}
	if len(got) != 1 {
		t.Fatalf("%d manches reçues, 1 attendue", len(got))
	}
	res := got[0]
	if res.Room != "test42" || res.Map != r.cfg.Map.ID || res.Round != 1 || res.Seed != 1 ||
		len(res.Scores) != 2 || res.Scores[0].Name != "Alice" || res.Scores[1].Name != "Bruno" {
		t.Fatalf("manche : %+v", res)
	}
	if res.StartedAt.IsZero() || res.EndedAt.Before(res.StartedAt) {
		t.Fatalf("horaires : %v → %v", res.StartedAt, res.EndedAt)
	}

	// Un salon vide ne transmet rien.
	for _, mb := range r.members {
		r.handle(leaveMsg{mb.s})
	}
	for range 4 {
		r.tick()
	}
	if len(got) != 1 {
		t.Fatalf("manche vide transmise : %+v", got[1:])
	}
}

func TestIdleRoomCloses(t *testing.T) {
	r := newRoom(t, func(c *Config) { c.IdleTimeout = 100 * time.Millisecond })
	if r.idleTicks != 3 {
		t.Fatalf("idleTicks %d", r.idleTicks)
	}
	s := join(t, r, "Alice")
	for range 10 {
		if !r.tick() {
			t.Fatal("salon fermé avec un joueur")
		}
	}
	r.handle(leaveMsg{s})
	for i, want := range []bool{true, true, false} {
		if r.tick() != want {
			t.Fatalf("tick vide %d : le salon doit fermer au troisième", i+1)
		}
	}
}

func TestRunJoinAndShutdown(t *testing.T) {
	rules, arena := loadShared(t)
	ctx, cancel := context.WithCancel(context.Background())
	m := NewManager(ctx, ManagerConfig{Rules: rules, Map: arena, MaxPlayers: 10, MaxRooms: 1, Logger: quiet})
	r, err := m.Create()
	if err != nil {
		t.Fatal(err)
	}
	if !ValidCode(r.Code()) {
		t.Fatalf("code %q", r.Code())
	}
	if got, ok := m.Get(r.Code()); !ok || got != r {
		t.Fatal("Get ne retrouve pas le salon")
	}
	if _, err := m.Create(); !errors.Is(err, ErrTooManyRooms) {
		t.Fatalf("%v, ErrTooManyRooms attendue", err)
	}
	s, err := r.Join(ctx, "Alice")
	if err != nil {
		t.Fatal(err)
	}
	welcome, err := protocol.DecodeServer(<-s.Out())
	if err != nil || welcome.(protocol.Welcome).PlayerID != 1 {
		t.Fatalf("%+v %v", welcome, err)
	}
	for seq := uint32(1); seq <= 3; seq++ {
		s.Input(batch(game.Input{Seq: seq, Buttons: game.ButtonDown}))
	}
	s.Ping(1)
	deadline := time.After(5 * time.Second)
	for acked := false; !acked; {
		select {
		case b := <-s.Out():
			msg, err := protocol.DecodeServer(b)
			if err != nil {
				t.Fatal(err)
			}
			if snap, ok := msg.(protocol.Snapshot); ok && snap.LastSeq == 3 {
				acked = true
			}
		case <-deadline:
			t.Fatal("inputs jamais appliqués")
		}
	}
	if st := m.Stats(); st.Rooms != 1 || st.Players != 1 || st.BytesOut == 0 {
		t.Fatalf("stats %+v", st)
	}
	cancel()
	if code, _ := s.CloseStatus(); code != protocol.CloseGoingAway {
		t.Fatalf("code %d", code)
	}
	m.Wait()
	if _, ok := m.Get(r.Code()); ok {
		t.Fatal("salon toujours listé")
	}
	if _, err := r.Join(context.Background(), "Bruno"); !errors.Is(err, ErrClosed) {
		t.Fatalf("%v, ErrClosed attendue", err)
	}
	s.Leave() // ne bloque pas sur un salon arrêté
	if _, err := m.Create(); !errors.Is(err, ErrClosed) {
		t.Fatalf("%v, ErrClosed attendue", err)
	}
}

func TestIdleRoomRemovedFromManager(t *testing.T) {
	rules, arena := loadShared(t)
	m := NewManager(context.Background(), ManagerConfig{
		Rules: rules, Map: arena, MaxPlayers: 10, MaxRooms: 5, IdleTimeout: 50 * time.Millisecond, Logger: quiet,
	})
	r, err := m.Create()
	if err != nil {
		t.Fatal(err)
	}
	select {
	case <-r.Done():
	case <-time.After(5 * time.Second):
		t.Fatal("le salon vide ne ferme pas")
	}
	m.Wait()
	if _, ok := m.Get(r.Code()); ok {
		t.Fatal("salon toujours listé")
	}
}

func TestValidCode(t *testing.T) {
	for code, want := range map[string]bool{"abc234": true, "abc23": false, "abc2345": false, "abcl23": false, "ABC234": false} {
		if ValidCode(code) != want {
			t.Errorf("ValidCode(%q) = %v", code, !want)
		}
	}
	seen := map[string]bool{}
	for range 100 {
		c := randomCode()
		if !ValidCode(c) {
			t.Fatalf("code invalide %q", c)
		}
		seen[c] = true
	}
	if len(seen) < 99 {
		t.Fatalf("%d codes distincts sur 100", len(seen))
	}
}
