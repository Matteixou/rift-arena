package server

import (
	"context"
	"testing"
	"time"

	"github.com/coder/websocket"

	"riftarena/internal/protocol"
	"riftarena/internal/room"
)

// enter rejoint le salon, avec un jeton s'il n'est pas nul, et rend le Welcome.
// Une connexion refusée parce que l'ancienne n'est pas encore libérée (4029)
// est retentée, comme le fait le client.
func enter(t *testing.T, e *env, code, name string, token protocol.Token) (*websocket.Conn, protocol.Welcome) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for {
		c := dial(t, e.wsURL(code))
		write(t, c, protocol.AppendRejoin(nil, name, token))
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		_, b, err := c.Read(ctx)
		cancel()
		if err == nil {
			msg, err := protocol.DecodeServer(b)
			w, ok := msg.(protocol.Welcome)
			if err != nil || !ok {
				t.Fatalf("Welcome attendu, obtenu %+v (%v)", msg, err)
			}
			return c, w
		}
		if websocket.CloseStatus(err) != protocol.CloseTooMany || time.Now().After(deadline) {
			t.Fatalf("entrée refusée : %v", err)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

// waitPlayers attend que le salon compte n places (gardées comprises).
func waitPlayers(t *testing.T, e *env, code string, n int) {
	t.Helper()
	rm, ok := e.rooms.Get(code)
	if !ok {
		t.Fatal("salon introuvable")
	}
	deadline := time.Now().Add(3 * time.Second)
	for rm.Stats().Players != n {
		if time.Now().After(deadline) {
			t.Fatalf("%d places, %d attendues", rm.Stats().Players, n)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestResumeAfterAbruptDrop(t *testing.T) {
	// Une seule connexion par adresse : la reprise doit passer quand même,
	// une fois l'ancienne connexion libérée.
	e := newEnv(t, func(c *Config, _ *room.ManagerConfig) { c.MaxConnsPerIP = 1 })
	code := e.createRoom(t)
	c, first := enter(t, e, code, "Alice", protocol.Token{})
	if first.Token.IsZero() {
		t.Fatal("Welcome sans jeton")
	}

	c.CloseNow() // coupure sans fermeture WebSocket
	_, back := enter(t, e, code, "Alice", first.Token)
	if back.PlayerID != first.PlayerID || back.Token != first.Token {
		t.Fatalf("reprise : %+v, avant : %+v", back, first)
	}
	waitPlayers(t, e, code, 1)
}

func TestCleanDepartureFreesTheSeat(t *testing.T) {
	cases := map[string]func(*websocket.Conn){
		"fermeture 1000": func(c *websocket.Conn) { c.Close(websocket.StatusNormalClosure, "") },
		"onglet fermé":   func(c *websocket.Conn) { c.Close(websocket.StatusGoingAway, "") },
		"paquet invalide": func(c *websocket.Conn) {
			write(t, c, []byte{protocol.MsgInput, 1, 2})
			expectClose(t, c, protocol.CloseBadPacket)
		},
	}
	for name, leave := range cases {
		t.Run(name, func(t *testing.T) {
			e := newEnv(t, nil)
			code := e.createRoom(t)
			c, first := enter(t, e, code, "Alice", protocol.Token{})
			leave(c)
			waitPlayers(t, e, code, 0)
			_, again := enter(t, e, code, "Alice", first.Token)
			if again.PlayerID == first.PlayerID {
				t.Fatal("un départ net ne doit pas garder la place")
			}
		})
	}
}

func TestSilentConnectionDetectedByPing(t *testing.T) {
	e := newEnv(t, func(c *Config, _ *room.ManagerConfig) {
		c.PingInterval = 50 * time.Millisecond
		c.PingTimeout = 100 * time.Millisecond
	})
	code := e.createRoom(t)
	c, first := enter(t, e, code, "Alice", protocol.Token{})

	// Le client ne lit plus : il ne répond plus aux pings, comme un réseau
	// coupé. Le serveur abandonne la connexion sans fermeture polie...
	time.Sleep(500 * time.Millisecond)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	for {
		if _, _, err := c.Read(ctx); err != nil {
			if st := websocket.CloseStatus(err); st != -1 {
				t.Fatalf("fermeture %d, coupure sans code attendue", st)
			}
			break
		}
	}

	// ... mais garde la place : le joueur la reprend avec son jeton.
	waitPlayers(t, e, code, 1)
	_, back := enter(t, e, code, "Alice", first.Token)
	if back.PlayerID != first.PlayerID {
		t.Fatalf("place perdue : %+v, avant : %+v", back, first)
	}
}

func TestResumeReplacesAnOpenConnection(t *testing.T) {
	e := newEnv(t, nil)
	code := e.createRoom(t)
	old, first := enter(t, e, code, "Alice", protocol.Token{})
	_, back := enter(t, e, code, "Alice", first.Token)
	if back.PlayerID != first.PlayerID {
		t.Fatalf("reprise : %+v, avant : %+v", back, first)
	}
	expectClose(t, old, protocol.CloseReplaced)
}
