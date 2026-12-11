package server

import (
	"cmp"
	"context"
	"encoding/json"
	"net/http"
	"sync"
	"time"

	"riftarena/internal/store"
)

// Leaderboard lit le classement global ; *store.Store en est un.
type Leaderboard interface {
	Top(ctx context.Context, first, last time.Time, limit int) ([]store.Entry, error)
}

const (
	leaderboardTTL     = 30 * time.Second // le cahier des charges : ne pas réveiller la base à chaque visite
	leaderboardSize    = 10
	leaderboardTimeout = 5 * time.Second
)

// leaderboardDays donne la durée de chaque période, aujourd'hui compris (UTC).
var leaderboardDays = map[string]int{"day": 1, "week": 7}

type leaderboardJSON struct {
	Period  string           `json:"period"`
	From    string           `json:"from"` // jours UTC, AAAA-MM-JJ, inclus
	To      string           `json:"to"`
	Entries []leaderboardRow `json:"entries"`
}

type leaderboardRow struct {
	Rank     int    `json:"rank"`
	Nickname string `json:"nickname"`
	Kills    int    `json:"kills"`
	Deaths   int    `json:"deaths"`
	Day      string `json:"day"`
}

// boardCache garde la dernière réponse de chaque période. Son verrou est tenu
// pendant la requête à la base : des visiteurs simultanés attendent la même
// lecture au lieu d'en lancer chacun une.
type boardCache struct {
	mu      sync.Mutex
	entries map[string]cachedBoard
}

type cachedBoard struct {
	at   time.Time
	body []byte
}

func (c *boardCache) get(period string, now time.Time, fetch func() ([]byte, error)) ([]byte, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if e, ok := c.entries[period]; ok && now.Sub(e.at) < leaderboardTTL {
		return e.body, nil
	}
	body, err := fetch()
	if err != nil {
		return nil, err // une erreur n'est pas gardée : la visite suivante réessaie
	}
	if c.entries == nil {
		c.entries = map[string]cachedBoard{}
	}
	c.entries[period] = cachedBoard{at: now, body: body}
	return body, nil
}

// leaderboard sert GET /api/leaderboard?period=day|week, en lecture seule :
// aucun point d'entrée public n'écrit dans le classement.
func (h *handler) leaderboard(w http.ResponseWriter, r *http.Request) {
	if h.cfg.Leaderboard == nil {
		http.Error(w, "classement désactivé sur ce serveur", http.StatusServiceUnavailable)
		return
	}
	period := cmp.Or(r.URL.Query().Get("period"), "day")
	days, ok := leaderboardDays[period]
	if !ok {
		http.Error(w, `period vaut "day" ou "week"`, http.StatusBadRequest)
		return
	}
	now := h.cfg.Now()
	body, err := h.board.get(period, now, func() ([]byte, error) {
		ctx, cancel := context.WithTimeout(r.Context(), leaderboardTimeout)
		defer cancel()
		last := store.PlayedOn(now)
		first := last.AddDate(0, 0, 1-days)
		entries, err := h.cfg.Leaderboard.Top(ctx, first, last, leaderboardSize)
		if err != nil {
			return nil, err
		}
		out := leaderboardJSON{Period: period, From: first.Format(time.DateOnly), To: last.Format(time.DateOnly), Entries: []leaderboardRow{}}
		for i, e := range entries {
			out.Entries = append(out.Entries, leaderboardRow{
				Rank: i + 1, Nickname: e.Nickname, Kills: e.Kills, Deaths: e.Deaths, Day: e.Day.Format(time.DateOnly),
			})
		}
		return json.Marshal(out)
	})
	if err != nil {
		h.cfg.Logger.Warn("classement illisible", "période", period, "err", err)
		http.Error(w, "classement momentanément indisponible", http.StatusServiceUnavailable)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "public, max-age=30")
	_, _ = w.Write(body)
}
