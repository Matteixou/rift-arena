package room

import (
	"errors"
	"testing"

	"riftarena/internal/game"
	"riftarena/internal/protocol"
)

// rejoin revient dans le salon avec un jeton, comme le fait Rejoin.
func rejoin(t *testing.T, r *Room, name string, token protocol.Token) *Session {
	t.Helper()
	req := joinReq{name: name, token: token, reply: make(chan joinResult, 1)}
	r.handle(req)
	res := <-req.reply
	if res.err != nil {
		t.Fatalf("rejoin %q : %v", name, res.err)
	}
	return res.s
}

// welcome rend le Welcome en attente pour s, et vide sa file.
func welcome(t *testing.T, s *Session) protocol.Welcome {
	t.Helper()
	for _, m := range drain(t, s) {
		if w, ok := m.(protocol.Welcome); ok {
			return w
		}
	}
	t.Fatal("aucun Welcome")
	return protocol.Welcome{}
}

func ticks(r *Room, n int) {
	for range n {
		r.tick()
	}
}

func closed(s *Session) bool {
	select {
	case <-s.Done():
		return true
	default:
		return false
	}
}

func TestTokensAreRandomAndNeverZero(t *testing.T) {
	r := newRoom(t, nil)
	a := welcome(t, join(t, r, "Alice")).Token
	b := welcome(t, join(t, r, "Bruno")).Token
	if a.IsZero() || b.IsZero() || a == b {
		t.Fatalf("jetons %x et %x", a, b)
	}
}

func TestResumeKeepsTheSeat(t *testing.T) {
	r := newRoom(t, nil)
	alice := join(t, r, "Alice")
	bruno := join(t, r, "Bruno")
	token := welcome(t, alice).Token

	// Alice se déplace et tire une balle : position et chargeur changent.
	send(r, alice, 1, game.ButtonRight)
	send(r, alice, 2, game.ButtonRight|game.ButtonFire)
	ticks(r, 1)
	before, _ := r.world.Player(alice.ID)
	if before.Ammo[0] != 11 {
		t.Fatalf("chargeur %d après un tir, 11 attendu", before.Ammo[0])
	}

	// La connexion se coupe : la place reste, le personnage aussi, immobile.
	r.handle(detachMsg{alice})
	if !closed(alice) {
		t.Fatal("la session coupée doit être fermée")
	}
	ticks(r, r.graceTicks-1)
	if _, ok := r.members[alice.ID]; !ok {
		t.Fatal("place libérée avant la fin du délai")
	}
	seen := false
	for _, p := range lastSnapshot(t, bruno).Players {
		seen = seen || game.PlayerID(p.ID) == alice.ID
	}
	if !seen {
		t.Fatal("Bruno doit encore voir Alice pendant le délai")
	}

	// Elle revient avec son jeton : même identifiant, même personnage.
	back := rejoin(t, r, "Autre_pseudo", token)
	if back.ID != alice.ID || back.Name != "Alice" || !back.Resumed {
		t.Fatalf("session reprise : %+v", back)
	}
	w := welcome(t, back)
	if w.PlayerID != alice.ID || w.Token != token {
		t.Fatalf("Welcome de reprise : %+v", w)
	}
	after, _ := r.world.Player(alice.ID)
	if after.X != before.X || after.Y != before.Y || after.Ammo[0] != 11 || after.Health != before.Health {
		t.Fatalf("personnage changé par la reprise : avant %+v, après %+v", before, after)
	}

	// Les numéros d'input repartent de 1 sur la nouvelle connexion.
	send(r, back, 1, game.ButtonLeft)
	ticks(r, 1)
	if snap := lastSnapshot(t, back); snap.LastSeq != 1 || snap.Ammo != 11 {
		t.Fatalf("snapshot après reprise : lastSeq %d, chargeur %d", snap.LastSeq, snap.Ammo)
	}
}

func TestSeatFreedWhenGraceEnds(t *testing.T) {
	r := newRoom(t, nil)
	alice := join(t, r, "Alice")
	bruno := join(t, r, "Bruno")
	token := welcome(t, alice).Token
	drain(t, bruno)

	r.handle(detachMsg{alice})
	ticks(r, r.graceTicks)
	if _, ok := r.members[alice.ID]; ok {
		t.Fatal("place encore gardée après le délai")
	}
	if _, ok := r.world.Player(alice.ID); ok {
		t.Fatal("personnage encore dans le monde après le délai")
	}
	if score := lastScore(drain(t, bruno)); score == nil || len(score.Entries) != 1 {
		t.Fatalf("Bruno doit recevoir un tableau sans Alice : %+v", score)
	}

	// Le jeton ne vaut plus rien : c'est une nouvelle entrée.
	again := rejoin(t, r, "Alice", token)
	if again.ID == alice.ID || again.Resumed {
		t.Fatalf("un jeton expiré ne doit rien reprendre : %+v", again)
	}
	if w := welcome(t, again); w.Token == token {
		t.Fatal("une nouvelle entrée doit recevoir un nouveau jeton")
	}
}

func TestTakeoverClosesTheOldConnection(t *testing.T) {
	r := newRoom(t, nil)
	alice := join(t, r, "Alice")
	token := welcome(t, alice).Token

	// Le client a vu la coupure avant le serveur : il revient alors que
	// l'ancienne connexion semble encore ouverte.
	back := rejoin(t, r, "Alice", token)
	if back.ID != alice.ID || !back.Resumed {
		t.Fatalf("reprise : %+v", back)
	}
	if code, _ := alice.CloseStatus(); code != protocol.CloseReplaced {
		t.Fatalf("ancienne connexion fermée avec %d, %d attendu", code, protocol.CloseReplaced)
	}

	// Les messages tardifs de l'ancienne connexion ne touchent plus à rien.
	send(r, alice, 50, game.ButtonUp)
	r.handle(detachMsg{alice})
	r.handle(leaveMsg{alice})
	mb := r.members[alice.ID]
	if mb == nil || mb.s != back || mb.detached || len(mb.queue) != 0 {
		t.Fatalf("place touchée par l'ancienne connexion : %+v", mb)
	}
}

func TestDetachedSeatIsNeverSentTo(t *testing.T) {
	r := newRoom(t, nil)
	alice := join(t, r, "Alice")
	join(t, r, "Bruno")
	drain(t, alice)
	r.handle(detachMsg{alice})

	// Bien plus de messages fiables que la file d'Alice n'en contient : une
	// place coupée ne doit pas être prise pour un client trop lent.
	for range 2 * outQueueSize {
		r.scoreDirty = true
		r.flush()
		r.tick()
		r.handle(pingMsg{alice, 1})
	}
	if mb := r.members[alice.ID]; mb == nil || !mb.detached {
		t.Fatal("la place coupée doit rester gardée")
	}
	if n := len(alice.out); n != 0 {
		t.Fatalf("%d messages envoyés à une place coupée", n)
	}
}

func TestDetachedSeatCountsTowardsCapacity(t *testing.T) {
	r := newRoom(t, func(c *Config) { c.MaxPlayers = 2 })
	alice := join(t, r, "Alice")
	join(t, r, "Bruno")
	r.handle(detachMsg{alice})
	if err := tryJoin(r, "Chloe"); !errors.Is(err, ErrFull) {
		t.Fatalf("salon plein attendu, obtenu %v", err)
	}
}

func TestLeaveFreesTheSeatAtOnce(t *testing.T) {
	r := newRoom(t, nil)
	alice := join(t, r, "Alice")
	token := welcome(t, alice).Token
	r.handle(leaveMsg{alice})
	if _, ok := r.members[alice.ID]; ok {
		t.Fatal("un départ net doit libérer la place")
	}
	if again := rejoin(t, r, "Alice", token); again.Resumed {
		t.Fatal("le jeton d'un joueur parti ne doit rien reprendre")
	}
}

// TestResumeGrantsNoExtraInputs vérifie qu'un client modifié qui reprend sa
// place à chaque tick, avec une rafale d'inputs à chaque fois, n'avance pas
// plus vite qu'un client honnête et finit coupé pour flood.
func TestResumeGrantsNoExtraInputs(t *testing.T) {
	r := newRoom(t, nil)
	s := join(t, r, "Alice")
	token := welcome(t, s).Token
	start, _ := r.world.Player(s.ID)
	step := r.cfg.Rules.Move.Step
	perTick := r.cfg.Rules.InputsPerTick()

	for n := 1; ; n++ {
		s = rejoin(t, r, "Alice", token)
		for seq := uint32(1); seq <= inputQueueSize+5; seq++ {
			send(r, s, seq, game.ButtonRight)
		}
		r.tick()
		drain(t, s)
		if p, ok := r.world.Player(s.ID); ok && p.X-start.X > int32(n*perTick)*step {
			t.Fatalf("après %d ticks : %d dixièmes parcourus, %d au plus", n, p.X-start.X, int32(n*perTick)*step)
		}
		if closed(s) {
			if code, _ := s.CloseStatus(); code != protocol.CloseFlood {
				t.Fatalf("code %d, flood attendu", code)
			}
			if n > r.floodTicks {
				t.Fatalf("coupé après %d ticks, %d au plus", n, r.floodTicks)
			}
			return
		}
		if n > 2*r.floodTicks {
			t.Fatal("jamais coupé pour flood")
		}
	}
}
