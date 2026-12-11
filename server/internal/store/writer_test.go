package store

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
)

var quiet = slog.New(slog.NewTextHandler(io.Discard, nil))

// fakeSaver enregistre les manches reçues ; errs donne l'erreur de chaque
// appel successif (nil au-delà), gate retient chaque appel s'il n'est pas nil.
type fakeSaver struct {
	mu    sync.Mutex
	saved []Match
	calls int
	errs  []error
	gate  chan struct{}
}

func (f *fakeSaver) SaveMatch(_ context.Context, m Match) error {
	if f.gate != nil {
		<-f.gate
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls++
	if f.calls <= len(f.errs) && f.errs[f.calls-1] != nil {
		return f.errs[f.calls-1]
	}
	f.saved = append(f.saved, m)
	return nil
}

func newTestWriter(f *fakeSaver) *Writer {
	w := NewWriter(f, quiet)
	w.retries = []time.Duration{0, 0}
	return w
}

func TestWriterSavesEverythingBeforeClosing(t *testing.T) {
	f := &fakeSaver{}
	w := newTestWriter(f)
	for _, room := range []string{"a", "b", "c"} {
		if !w.Submit(Match{Room: room}) {
			t.Fatal("manche refusée")
		}
	}
	if err := w.Close(context.Background()); err != nil {
		t.Fatal(err)
	}
	if len(f.saved) != 3 || f.saved[0].Room != "a" || f.saved[2].Room != "c" {
		t.Fatalf("manches écrites : %+v", f.saved)
	}
	if w.Submit(Match{Room: "d"}) {
		t.Fatal("une manche reçue après Close doit être refusée")
	}
	if err := w.Close(context.Background()); err != nil {
		t.Fatal("un second Close ne doit pas échouer")
	}
}

func TestWriterRetriesTransientErrors(t *testing.T) {
	f := &fakeSaver{errs: []error{errors.New("réseau"), errors.New("réseau")}}
	w := newTestWriter(f)
	w.Submit(Match{Room: "a"})
	_ = w.Close(context.Background())
	if f.calls != 3 || len(f.saved) != 1 {
		t.Fatalf("%d essais, %d écrites : 2 échecs puis une réussite attendus", f.calls, len(f.saved))
	}

	f = &fakeSaver{errs: []error{errors.New("a"), errors.New("b"), errors.New("c")}}
	w = newTestWriter(f)
	w.Submit(Match{Room: "a"})
	_ = w.Close(context.Background())
	if f.calls != 3 || len(f.saved) != 0 {
		t.Fatalf("%d essais : abandon après 3 attendu", f.calls)
	}
}

func TestWriterDoesNotRetryPermanentErrors(t *testing.T) {
	for _, err := range []error{
		ErrInvalidMatch,
		&pgconn.PgError{Code: "23505"}, // clé en double
	} {
		f := &fakeSaver{errs: []error{err}}
		w := newTestWriter(f)
		w.Submit(Match{Room: "a"})
		_ = w.Close(context.Background())
		if f.calls != 1 {
			t.Fatalf("%v : %d essais, 1 attendu", err, f.calls)
		}
	}
	if permanent(&pgconn.PgError{Code: "08006"}) { // connexion perdue
		t.Fatal("une coupure réseau n'est pas définitive")
	}
}

func TestWriterDropsWhenTheQueueIsFull(t *testing.T) {
	f := &fakeSaver{gate: make(chan struct{})}
	w := newTestWriter(f)
	accepted := 0
	for range WriterQueueSize + 5 {
		if w.Submit(Match{Room: "a"}) {
			accepted++
		}
	}
	// Une manche peut être en cours d'écriture, les autres attendent en file.
	if accepted < WriterQueueSize || accepted > WriterQueueSize+1 {
		t.Fatalf("%d manches acceptées", accepted)
	}

	// Close s'arrête à la fin de ctx si la base ne répond pas.
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	if err := w.Close(ctx); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("Close : %v", err)
	}
	close(f.gate)
	<-w.done
	if len(f.saved) != accepted {
		t.Fatalf("%d écrites, %d acceptées", len(f.saved), accepted)
	}
}
