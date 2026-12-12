package room

import (
	"context"
	"crypto/rand"
	"encoding/binary"
	"errors"
	"log/slog"
	"strings"
	"sync"
	"time"

	"riftarena/internal/game"
	"riftarena/internal/replay"
)

// ErrTooManyRooms est rendue par Create quand le serveur a atteint MaxRooms.
var ErrTooManyRooms = errors.New("room: trop de salons ouverts")

// Les codes de salon évitent les caractères qu'on confond à l'écrit (0/o, 1/l/i).
const (
	codeAlphabet = "abcdefghjkmnpqrstuvwxyz23456789"
	codeLen      = 6
)

// ValidCode indique si code a la forme d'un code de salon.
func ValidCode(code string) bool {
	if len(code) != codeLen {
		return false
	}
	for _, c := range []byte(code) {
		if strings.IndexByte(codeAlphabet, c) < 0 {
			return false
		}
	}
	return true
}

// ManagerConfig paramètre les salons créés par un Manager.
type ManagerConfig struct {
	Rules          *game.Rules
	Map            *game.Map
	MaxPlayers     int           // par salon
	MaxRooms       int           // salons ouverts en même temps
	IdleTimeout    time.Duration // voir Config.IdleTimeout
	ReconnectGrace time.Duration // voir Config.ReconnectGrace
	Logger         *slog.Logger
	OnRoundEnd     func(Result) // voir Config.OnRoundEnd

	// Record ouvre l'enregistrement d'un nouveau salon (voir Config.Recorder).
	// nil : aucun salon n'est enregistré.
	Record func(code string, seed uint64) *replay.Recorder
}

// Manager crée les salons et les retrouve par leur code.
type Manager struct {
	ctx   context.Context
	cfg   ManagerConfig
	mu    sync.Mutex
	rooms map[string]*Room
	wg    sync.WaitGroup
}

// NewManager crée un gestionnaire. Ses salons s'arrêtent avec ctx.
func NewManager(ctx context.Context, cfg ManagerConfig) *Manager {
	if cfg.Logger == nil {
		cfg.Logger = slog.Default()
	}
	return &Manager{ctx: ctx, cfg: cfg, rooms: map[string]*Room{}}
}

// Create ouvre un salon et lance sa goroutine.
func (m *Manager) Create() (*Room, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.ctx.Err() != nil {
		return nil, ErrClosed
	}
	if len(m.rooms) >= m.cfg.MaxRooms {
		return nil, ErrTooManyRooms
	}
	code := randomCode()
	for m.rooms[code] != nil {
		code = randomCode()
	}
	var seed [8]byte
	_, _ = rand.Read(seed[:]) // ne rend jamais d'erreur
	cfg := Config{
		Code:           code,
		Rules:          m.cfg.Rules,
		Map:            m.cfg.Map,
		Seed:           binary.LittleEndian.Uint64(seed[:]),
		MaxPlayers:     m.cfg.MaxPlayers,
		IdleTimeout:    m.cfg.IdleTimeout,
		ReconnectGrace: m.cfg.ReconnectGrace,
		Logger:         m.cfg.Logger,
		OnRoundEnd:     m.cfg.OnRoundEnd,
	}
	if m.cfg.Record != nil {
		cfg.Recorder = m.cfg.Record(code, cfg.Seed)
	}
	r := New(cfg)
	m.rooms[code] = r
	m.wg.Add(1)
	go func() {
		defer m.wg.Done()
		r.Run(m.ctx)
		m.mu.Lock()
		delete(m.rooms, code)
		m.mu.Unlock()
	}()
	return r, nil
}

// Get rend le salon ouvert sous ce code.
func (m *Manager) Get(code string) (*Room, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	r, ok := m.rooms[code]
	return r, ok
}

// Wait attend l'arrêt de tous les salons, après l'annulation du contexte.
func (m *Manager) Wait() { m.wg.Wait() }

// ManagerStats résume l'activité du serveur, sans aucun code de salon.
type ManagerStats struct {
	Rooms          int    `json:"rooms"`
	Players        int    `json:"players"`
	LastTickMicros int64  `json:"lastTickMicros"` // plus long des derniers ticks des salons
	MaxTickMicros  int64  `json:"maxTickMicros"`  // plus long tick depuis le démarrage
	BytesOut       uint64 `json:"bytesOut"`       // octets mis en file vers les joueurs
}

// Stats rend les mesures agrégées des salons ouverts.
func (m *Manager) Stats() ManagerStats {
	m.mu.Lock()
	defer m.mu.Unlock()
	s := ManagerStats{Rooms: len(m.rooms)}
	for _, r := range m.rooms {
		rs := r.Stats()
		s.Players += rs.Players
		s.LastTickMicros = max(s.LastTickMicros, rs.LastTick.Microseconds())
		s.MaxTickMicros = max(s.MaxTickMicros, rs.MaxTick.Microseconds())
		s.BytesOut += rs.BytesOut
	}
	return s
}

func randomCode() string {
	b := make([]byte, 0, codeLen)
	var buf [16]byte
	for len(b) < codeLen {
		_, _ = rand.Read(buf[:])
		for _, c := range buf {
			// Rejet des octets au-delà du dernier multiple de len(codeAlphabet) :
			// chaque caractère reste équiprobable.
			if int(c) < 256-256%len(codeAlphabet) && len(b) < codeLen {
				b = append(b, codeAlphabet[int(c)%len(codeAlphabet)])
			}
		}
	}
	return string(b)
}
