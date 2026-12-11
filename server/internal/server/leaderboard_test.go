package server

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"sync"
	"testing"
	"time"

	"riftarena/internal/room"
	"riftarena/internal/store"
)

// fakeBoard compte les lectures et rend toujours les mêmes lignes, ou err.
type fakeBoard struct {
	mu          sync.Mutex
	calls       int
	first, last time.Time
	limit       int
	err         error
}

func (f *fakeBoard) Top(_ context.Context, first, last time.Time, limit int) ([]store.Entry, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls++
	f.first, f.last, f.limit = first, last, limit
	if f.err != nil {
		return nil, f.err
	}
	return []store.Entry{
		{Nickname: "Alice", Kills: 7, Deaths: 2, Day: time.Date(2026, 12, 16, 0, 0, 0, 0, time.UTC)},
		{Nickname: "<b>Bruno</b>", Kills: 3, Deaths: 0, Day: time.Date(2026, 12, 14, 0, 0, 0, 0, time.UTC)},
	}, nil
}

func (f *fakeBoard) count() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.calls
}

type boardEnv struct {
	*env
	board *fakeBoard
	clock *time.Time
	mu    *sync.Mutex
}

func newBoardEnv(t *testing.T, board *fakeBoard) boardEnv {
	var mu sync.Mutex
	now := time.Date(2026, 12, 16, 23, 30, 0, 0, time.FixedZone("UTC+2", 7200)) // le 16 à 21 h 30 UTC
	e := newEnv(t, func(c *Config, _ *room.ManagerConfig) {
		if board != nil {
			c.Leaderboard = board
		}
		c.Now = func() time.Time {
			mu.Lock()
			defer mu.Unlock()
			return now
		}
	})
	return boardEnv{env: e, board: board, clock: &now, mu: &mu}
}

func (b boardEnv) advance(d time.Duration) {
	b.mu.Lock()
	*b.clock = b.clock.Add(d)
	b.mu.Unlock()
}

func (b boardEnv) get(t *testing.T, query string) (int, http.Header, []byte) {
	t.Helper()
	res, err := http.Get(b.srv.URL + "/api/leaderboard" + query)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(res.Body)
	return res.StatusCode, res.Header, body
}

func TestLeaderboardPeriods(t *testing.T) {
	e := newBoardEnv(t, &fakeBoard{})
	for query, want := range map[string]struct{ period, from string }{
		"":             {"day", "2026-12-16"},
		"?period=day":  {"day", "2026-12-16"},
		"?period=week": {"week", "2026-12-10"},
	} {
		status, header, body := e.get(t, query)
		if status != http.StatusOK || header.Get("Content-Type") != "application/json" {
			t.Fatalf("%q : %d %s", query, status, body)
		}
		var got leaderboardJSON
		if err := json.Unmarshal(body, &got); err != nil {
			t.Fatal(err)
		}
		if got.Period != want.period || got.From != want.from || got.To != "2026-12-16" {
			t.Fatalf("%q : période %+v", query, got)
		}
		if len(got.Entries) != 2 || got.Entries[1].Rank != 2 || got.Entries[1].Nickname != "<b>Bruno</b>" ||
			got.Entries[0].Kills != 7 || got.Entries[1].Day != "2026-12-14" {
			t.Fatalf("%q : lignes %+v", query, got.Entries)
		}
	}
	if e.board.limit != leaderboardSize {
		t.Fatalf("limite demandée : %d", e.board.limit)
	}
}

func TestLeaderboardIsCachedFor30Seconds(t *testing.T) {
	e := newBoardEnv(t, &fakeBoard{})
	e.get(t, "?period=day")
	e.get(t, "?period=day")
	e.get(t, "?period=week") // chaque période a sa propre lecture
	if n := e.board.count(); n != 2 {
		t.Fatalf("%d lectures de la base, 2 attendues", n)
	}
	e.advance(29 * time.Second)
	e.get(t, "?period=day")
	if n := e.board.count(); n != 2 {
		t.Fatalf("relu avant 30 s : %d lectures", n)
	}
	e.advance(time.Second)
	_, header, _ := e.get(t, "?period=day")
	if n := e.board.count(); n != 3 || header.Get("Cache-Control") != "public, max-age=30" {
		t.Fatalf("après 30 s : %d lectures, Cache-Control %q", n, header.Get("Cache-Control"))
	}
}

func TestLeaderboardErrors(t *testing.T) {
	e := newBoardEnv(t, &fakeBoard{err: errors.New("base endormie")})
	if status, _, _ := e.get(t, "?period=day"); status != http.StatusServiceUnavailable {
		t.Fatalf("base en erreur : %d", status)
	}
	e.get(t, "?period=day")
	if n := e.board.count(); n != 2 {
		t.Fatalf("une erreur ne doit pas être gardée en cache : %d lectures", n)
	}
	if status, _, _ := e.get(t, "?period=year"); status != http.StatusBadRequest {
		t.Fatalf("période inconnue : %d", status)
	}

	off := newBoardEnv(t, nil) // serveur sans base
	if status, _, body := off.get(t, ""); status != http.StatusServiceUnavailable {
		t.Fatalf("sans base : %d %s", status, body)
	}
}

func TestLeaderboardIsReadOnly(t *testing.T) {
	e := newBoardEnv(t, &fakeBoard{})
	for _, method := range []string{http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete} {
		req, _ := http.NewRequest(method, e.srv.URL+"/api/leaderboard", nil)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != http.StatusMethodNotAllowed {
			t.Fatalf("%s : %d, 405 attendu", method, res.StatusCode)
		}
	}
	if n := e.board.count(); n != 0 {
		t.Fatalf("%d lectures pour des requêtes refusées", n)
	}
}
