package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"

	"riftarena/internal/game"
	"riftarena/internal/protocol"
	"riftarena/internal/room"
)

var quiet = slog.New(slog.NewTextHandler(io.Discard, nil))

type env struct {
	srv   *httptest.Server
	rooms *room.Manager
}

// newEnv démarre un vrai serveur HTTP en mémoire. edit ajuste la configuration
// du serveur et des salons avant le démarrage.
func newEnv(t *testing.T, edit func(*Config, *room.ManagerConfig)) *env {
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
	mcfg := room.ManagerConfig{Rules: rules, Map: arena, MaxPlayers: 10, MaxRooms: 10, Logger: quiet}
	cfg := Config{AllowedOrigins: []string{"localhost:*"}, Logger: quiet}
	if edit != nil {
		edit(&cfg, &mcfg)
	}
	ctx, cancel := context.WithCancel(context.Background())
	rooms := room.NewManager(ctx, mcfg)
	cfg.Rooms = rooms
	srv := httptest.NewServer(New(cfg))
	t.Cleanup(func() {
		cancel()
		rooms.Wait()
		srv.Close()
	})
	return &env{srv: srv, rooms: rooms}
}

func (e *env) createRoom(t *testing.T) string {
	t.Helper()
	res, err := http.Post(e.srv.URL+"/api/rooms", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var body struct{ Code string }
	if err := json.NewDecoder(res.Body).Decode(&body); err != nil || res.StatusCode != http.StatusCreated {
		t.Fatalf("création : %d %v", res.StatusCode, err)
	}
	return body.Code
}

func (e *env) wsURL(code string) string {
	return "ws" + strings.TrimPrefix(e.srv.URL, "http") + "/ws?room=" + code
}

func dial(t *testing.T, url string) *websocket.Conn {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	c, _, err := websocket.Dial(ctx, url, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { c.CloseNow() })
	return c
}

func write(t *testing.T, c *websocket.Conn, b []byte) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := c.Write(ctx, websocket.MessageBinary, b); err != nil {
		t.Fatal(err)
	}
}

func read(t *testing.T, c *websocket.Conn) any {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_, b, err := c.Read(ctx)
	if err != nil {
		t.Fatal(err)
	}
	msg, err := protocol.DecodeServer(b)
	if err != nil {
		t.Fatal(err)
	}
	return msg
}

// expectClose lit jusqu'à la fermeture et vérifie son code.
func expectClose(t *testing.T, c *websocket.Conn, want websocket.StatusCode) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	for {
		_, _, err := c.Read(ctx)
		if err == nil {
			continue
		}
		if got := websocket.CloseStatus(err); got != want {
			t.Fatalf("fermeture %d (%v), %d attendu", got, err, want)
		}
		return
	}
}

func joined(t *testing.T, e *env, code, name string) *websocket.Conn {
	t.Helper()
	c := dial(t, e.wsURL(code))
	write(t, c, protocol.AppendJoin(nil, name))
	if _, ok := read(t, c).(protocol.Welcome); !ok {
		t.Fatal("Welcome attendu")
	}
	return c
}

func TestHealthz(t *testing.T) {
	e := newEnv(t, nil)
	res, err := http.Get(e.srv.URL + "/healthz")
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(res.Body)
	if res.StatusCode != http.StatusOK || string(body) != "ok\n" {
		t.Fatalf("%d %q", res.StatusCode, body)
	}
}

func TestCreateRoomRateLimit(t *testing.T) {
	var mu sync.Mutex
	now := time.Unix(1_000_000, 0)
	e := newEnv(t, func(c *Config, _ *room.ManagerConfig) {
		c.Now = func() time.Time {
			mu.Lock()
			defer mu.Unlock()
			return now
		}
	})
	for range 5 {
		if code := e.createRoom(t); !room.ValidCode(code) {
			t.Fatalf("code %q", code)
		}
	}
	res, err := http.Post(e.srv.URL+"/api/rooms", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusTooManyRequests || res.Header.Get("Retry-After") != "60" {
		t.Fatalf("6e création : %d", res.StatusCode)
	}
	mu.Lock()
	now = now.Add(61 * time.Second)
	mu.Unlock()
	e.createRoom(t)
}

func TestCreateRoomWhenServerFull(t *testing.T) {
	e := newEnv(t, func(_ *Config, m *room.ManagerConfig) { m.MaxRooms = 1 })
	e.createRoom(t)
	res, err := http.Post(e.srv.URL+"/api/rooms", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusServiceUnavailable {
		t.Fatalf("%d", res.StatusCode)
	}
}

func TestCORS(t *testing.T) {
	e := newEnv(t, func(c *Config, _ *room.ManagerConfig) {
		c.AllowedOrigins = []string{"localhost:*", "https://*.itch.zone"}
	})
	for origin, allowed := range map[string]bool{
		"http://localhost:5173":       true,
		"https://html.itch.zone":      true,
		"http://html.itch.zone":       false,
		"https://evil.example":        false,
		"https://localhost.evil.test": false,
		"pas une url":                 false,
	} {
		req, _ := http.NewRequest(http.MethodGet, e.srv.URL+"/healthz", nil)
		req.Header.Set("Origin", origin)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if got := res.Header.Get("Access-Control-Allow-Origin") == origin; got != allowed {
			t.Errorf("%s : autorisée %v", origin, got)
		}
	}
	req, _ := http.NewRequest(http.MethodOptions, e.srv.URL+"/api/rooms", nil)
	req.Header.Set("Origin", "http://localhost:5173")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusNoContent || res.Header.Get("Access-Control-Allow-Methods") == "" {
		t.Fatalf("pré-vérification : %d", res.StatusCode)
	}
}

func TestMetrics(t *testing.T) {
	e := newEnv(t, nil)
	joined(t, e, e.createRoom(t), "Alice")
	res, err := http.Get(e.srv.URL + "/debug/metrics")
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var m struct {
		Rooms, Players int
		HeapBytes      uint64
	}
	if err := json.NewDecoder(res.Body).Decode(&m); err != nil || m.Rooms != 1 || m.Players != 1 || m.HeapBytes == 0 {
		t.Fatalf("%+v %v", m, err)
	}
}

func TestOriginRejected(t *testing.T) {
	e := newEnv(t, nil)
	code := e.createRoom(t)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_, res, err := websocket.Dial(ctx, e.wsURL(code), &websocket.DialOptions{
		HTTPHeader: http.Header{"Origin": {"https://evil.example"}},
	})
	if err == nil || res == nil || res.StatusCode != http.StatusForbidden {
		t.Fatalf("origine étrangère acceptée : %v", err)
	}
	c, _, err := websocket.Dial(ctx, e.wsURL(code), &websocket.DialOptions{
		HTTPHeader: http.Header{"Origin": {"http://localhost:5173"}},
	})
	if err != nil {
		t.Fatalf("origine de dev refusée : %v", err)
	}
	c.CloseNow()
}

func TestWebSocketRefusals(t *testing.T) {
	e := newEnv(t, func(c *Config, m *room.ManagerConfig) {
		c.JoinTimeout = 100 * time.Millisecond
		c.MaxConnsPerIP = 10
		m.MaxPlayers = 2
	})
	code := e.createRoom(t)
	cases := []struct {
		name  string
		room  string
		send  func(c *websocket.Conn)
		close websocket.StatusCode
	}{
		{"salon inconnu", "zzzzzz", nil, protocol.CloseRoomUnknown},
		{"code invalide", "../etc", nil, protocol.CloseRoomUnknown},
		{"pas de Join", code, nil, protocol.CloseJoinTimeout},
		{"Ping avant Join", code, func(c *websocket.Conn) { write(t, c, protocol.AppendPing(nil, 1)) }, protocol.CloseBadPacket},
		{"pseudo invalide", code, func(c *websocket.Conn) { write(t, c, protocol.AppendJoin(nil, "ab")) }, protocol.CloseBadPacket},
		{"pseudo interdit", code, func(c *websocket.Conn) { write(t, c, protocol.AppendJoin(nil, "c0nnard")) }, protocol.CloseBadName},
		{"message texte", code, func(c *websocket.Conn) {
			_ = c.Write(context.Background(), websocket.MessageText, []byte("salut"))
		}, protocol.CloseBadPacket},
		{"message trop gros", code, func(c *websocket.Conn) { write(t, c, make([]byte, 100)) }, websocket.StatusMessageTooBig},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			c := dial(t, e.wsURL(tc.room))
			if tc.send != nil {
				tc.send(c)
			}
			expectClose(t, c, tc.close)
		})
	}

	t.Run("paquets invalides après Join", func(t *testing.T) {
		for _, bad := range [][]byte{protocol.AppendJoin(nil, "Encore"), {protocol.MsgInput, 1, 2}} {
			c := joined(t, e, code, "Alice")
			write(t, c, bad)
			expectClose(t, c, protocol.CloseBadPacket)
		}
	})

	t.Run("salon plein", func(t *testing.T) {
		joined(t, e, code, "Alice")
		joined(t, e, code, "Bruno")
		c := dial(t, e.wsURL(code))
		write(t, c, protocol.AppendJoin(nil, "Chloe"))
		expectClose(t, c, protocol.CloseRoomFull)
	})
}

func TestTooManyConnectionsPerIP(t *testing.T) {
	e := newEnv(t, func(c *Config, _ *room.ManagerConfig) { c.MaxConnsPerIP = 2 })
	code := e.createRoom(t)
	joined(t, e, code, "Alice")
	joined(t, e, code, "Bruno")
	expectClose(t, dial(t, e.wsURL(code)), protocol.CloseTooMany)
}

func TestClientIP(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.RemoteAddr = "10.0.0.1:1234"
	req.Header.Set("X-Forwarded-For", "6.6.6.6, 203.0.113.9")
	direct := &handler{cfg: Config{}}
	proxied := &handler{cfg: Config{TrustProxy: true}}
	if ip := direct.clientIP(req); ip != "10.0.0.1" {
		t.Fatalf("sans proxy : %s", ip)
	}
	if ip := proxied.clientIP(req); ip != "203.0.113.9" {
		t.Fatalf("derrière un proxy : %s", ip)
	}
	req.Header.Del("X-Forwarded-For")
	if ip := proxied.clientIP(req); ip != "10.0.0.1" {
		t.Fatalf("proxy sans en-tête : %s", ip)
	}
}

func TestClientIPHeader(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.RemoteAddr = "10.0.0.1:1234"
	req.Header.Set("X-Forwarded-For", "6.6.6.6, 203.0.113.9")
	h := &handler{cfg: Config{
		TrustProxy:     true,
		ClientIPHeader: "True-Client-IP",
		Logger:         slog.New(slog.DiscardHandler),
	}}
	req.Header.Set("True-Client-IP", " 198.51.100.7 ")
	if ip := h.clientIP(req); ip != "198.51.100.7" {
		t.Fatalf("en-tête du proxy : %s", ip)
	}
	// Une valeur qui n'est pas une adresse unique est ignorée.
	req.Header.Set("True-Client-IP", "6.6.6.6, 198.51.100.7")
	if ip := h.clientIP(req); ip != "203.0.113.9" {
		t.Fatalf("en-tête invalide : %s", ip)
	}
	req.Header.Del("True-Client-IP")
	if ip := h.clientIP(req); ip != "203.0.113.9" {
		t.Fatalf("en-tête absent, repli sur X-Forwarded-For : %s", ip)
	}
	direct := &handler{cfg: Config{ClientIPHeader: "True-Client-IP", Logger: slog.New(slog.DiscardHandler)}}
	if ip := direct.clientIP(req); ip != "10.0.0.1" {
		t.Fatalf("en-tête absent, sans proxy : %s", ip)
	}
}

func TestRateLimiterForgetsIdleAddresses(t *testing.T) {
	l := rateLimiter{max: 1, window: time.Minute, hits: map[string][]time.Time{}}
	t0 := time.Unix(0, 0)
	for i := range 255 {
		l.allow(fmt.Sprint(i), t0)
	}
	l.allow("dernier", t0.Add(2*time.Minute)) // 256e appel : nettoyage
	if len(l.hits) != 1 {
		t.Fatalf("%d adresses gardées", len(l.hits))
	}
}

// TestTenBotsPlayARound : 10 bots jouent une manche courte complète sur un
// vrai serveur WebSocket, à 60 inputs par seconde chacun.
func TestTenBotsPlayARound(t *testing.T) {
	e := newEnv(t, func(c *Config, m *room.ManagerConfig) {
		c.MaxConnsPerIP = 10
		rules := *m.Rules
		rules.Round.Duration = 2
		rules.Round.Intermission = 0.5
		m.Rules = &rules
	})
	code := e.createRoom(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	results := make(chan botResult, 10)
	for i := range 10 {
		go func() { results <- runBot(ctx, e.wsURL(code), i) }()
	}
	ids := map[game.PlayerID]bool{}
	for range 10 {
		r := <-results
		if r.err != nil {
			t.Fatal(r.err)
		}
		if ids[r.id] || r.id == 0 || r.id > 10 {
			t.Fatalf("identifiant %d en double ou hors limites", r.id)
		}
		ids[r.id] = true
		if r.acked == 0 || r.acked > r.sent {
			t.Fatalf("bot %d : %d inputs envoyés, dernier appliqué %d", r.id, r.sent, r.acked)
		}
		if r.maxScoreEntries != 10 {
			t.Fatalf("bot %d : tableau de %d joueurs au plus", r.id, r.maxScoreEntries)
		}
	}
	// Les salons se vident une fois les bots partis.
	deadline := time.Now().Add(5 * time.Second)
	for e.rooms.Stats().Players != 0 {
		if time.Now().After(deadline) {
			t.Fatalf("joueurs restants : %+v", e.rooms.Stats())
		}
		time.Sleep(10 * time.Millisecond)
	}
}

type botResult struct {
	id              game.PlayerID
	sent, acked     uint32
	maxScoreEntries int
	err             error
}

// runBot rejoint le salon, joue jusqu'au début de la manche suivante, puis part.
func runBot(ctx context.Context, url string, n int) (res botResult) {
	c, _, err := websocket.Dial(ctx, url, nil)
	if err != nil {
		return botResult{err: err}
	}
	defer c.CloseNow()
	if err := c.Write(ctx, websocket.MessageBinary, protocol.AppendJoin(nil, fmt.Sprintf("bot_%d", n))); err != nil {
		return botResult{err: err}
	}
	_, b, err := c.Read(ctx)
	if err != nil {
		return botResult{err: err}
	}
	msg, err := protocol.DecodeServer(b)
	welcome, ok := msg.(protocol.Welcome)
	if err != nil || !ok {
		return botResult{err: fmt.Errorf("Welcome attendu : %v", err)}
	}
	res.id = welcome.PlayerID

	stop := make(chan struct{})
	sent := make(chan uint32, 1)
	go func() {
		ticker := time.NewTicker(time.Second / 60)
		defer ticker.Stop()
		var seq uint32
		defer func() { sent <- seq }()
		dirs := []game.Buttons{game.ButtonUp, game.ButtonRight, game.ButtonDown, game.ButtonLeft}
		for {
			select {
			case <-stop:
				return
			case <-ticker.C:
				seq++
				in := game.Input{
					Seq:     seq,
					Buttons: dirs[(n+int(seq)/60)%4],
					Angle:   uint16(n * 6553),
					Weapon:  uint8(n % 3),
				}
				if seq%2 == 0 {
					in.Buttons |= game.ButtonFire
				}
				if c.Write(ctx, websocket.MessageBinary, protocol.AppendInput(nil, in)) != nil {
					return
				}
			}
		}
	}()

	ended := false
	for {
		_, b, err := c.Read(ctx)
		if err != nil {
			close(stop)
			return botResult{err: fmt.Errorf("bot %d : %w", n, err)}
		}
		msg, err := protocol.DecodeServer(b)
		if err != nil {
			close(stop)
			return botResult{err: err}
		}
		switch m := msg.(type) {
		case protocol.Score:
			res.maxScoreEntries = max(res.maxScoreEntries, len(m.Entries))
		case protocol.Snapshot:
			res.acked = max(res.acked, m.LastSeq)
			for _, e := range m.Events {
				switch e.Kind {
				case game.EventRoundEnd:
					ended = true
				case game.EventRoundStart:
					if !ended {
						close(stop)
						return botResult{err: errors.New("nouvelle manche sans fin de manche")}
					}
					close(stop)
					res.sent = <-sent
					c.Close(websocket.StatusNormalClosure, "")
					return res
				}
			}
		}
	}
}
