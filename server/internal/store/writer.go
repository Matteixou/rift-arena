package store

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
)

// Saver enregistre une manche ; *Store en est un.
type Saver interface {
	SaveMatch(ctx context.Context, m Match) error
}

// Writer écrit les manches en arrière-plan, pour que la goroutine d'un salon
// n'attende jamais la base. Sa file est bornée : si la base est trop lente, les
// manches en trop sont perdues (et signalées) plutôt que de ralentir le jeu.
type Writer struct {
	s       Saver
	log     *slog.Logger
	timeout time.Duration
	retries []time.Duration // attentes avant chaque nouvel essai

	mu     sync.Mutex
	closed bool
	queue  chan Match
	done   chan struct{}
}

// WriterQueueSize est le nombre de manches qui peuvent attendre leur écriture.
const WriterQueueSize = 64

// NewWriter démarre l'écriture en arrière-plan. Close l'arrête.
func NewWriter(s Saver, log *slog.Logger) *Writer {
	if log == nil {
		log = slog.Default()
	}
	w := &Writer{
		s:       s,
		log:     log,
		timeout: 10 * time.Second,
		retries: []time.Duration{time.Second, 5 * time.Second},
		queue:   make(chan Match, WriterQueueSize),
		done:    make(chan struct{}),
	}
	go w.run()
	return w
}

// Submit met une manche en file sans jamais bloquer. Il rend faux si la
// manche est perdue : file pleine, ou Writer fermé.
func (w *Writer) Submit(m Match) bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.closed {
		w.log.Warn("classement : manche reçue après l'arrêt, perdue", "salon", m.Room)
		return false
	}
	select {
	case w.queue <- m:
		return true
	default:
		w.log.Warn("classement : file d'écriture pleine, manche perdue", "salon", m.Room)
		return false
	}
}

// Close finit d'écrire les manches en file, dans la limite de ctx.
func (w *Writer) Close(ctx context.Context) error {
	w.mu.Lock()
	if !w.closed {
		w.closed = true
		close(w.queue)
	}
	w.mu.Unlock()
	select {
	case <-w.done:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (w *Writer) run() {
	defer close(w.done)
	for m := range w.queue {
		w.save(m)
	}
}

func (w *Writer) save(m Match) {
	for attempt := 0; ; attempt++ {
		ctx, cancel := context.WithTimeout(context.Background(), w.timeout)
		err := w.s.SaveMatch(ctx, m)
		cancel()
		if err == nil {
			return
		}
		if attempt == len(w.retries) || permanent(err) {
			w.log.Error("classement : manche non enregistrée", "salon", m.Room, "joueurs", len(m.Scores), "err", err)
			return
		}
		w.log.Warn("classement : écriture ratée, nouvel essai", "salon", m.Room, "err", err)
		time.Sleep(w.retries[attempt])
	}
}

// permanent indique une erreur qu'un nouvel essai ne corrigerait pas : une
// manche invalide, ou une contrainte du schéma violée (classe SQLSTATE 23).
func permanent(err error) bool {
	if errors.Is(err, ErrInvalidMatch) {
		return true
	}
	var pg *pgconn.PgError
	return errors.As(err, &pg) && strings.HasPrefix(pg.Code, "23")
}
