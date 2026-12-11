package store

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// testStore ouvre la base de test (RIFT_TEST_DATABASE_URL) dans un schéma neuf,
// supprimé à la fin du test. Sans la variable, le test est ignoré : jamais de
// test sur la base de production par erreur.
func testStore(t *testing.T) (*Store, *pgx.Conn) {
	t.Helper()
	base := os.Getenv("RIFT_TEST_DATABASE_URL")
	if base == "" {
		t.Skip("RIFT_TEST_DATABASE_URL absente : tests de la base ignorés")
	}
	ctx := context.Background()
	admin, err := pgx.Connect(ctx, base)
	if err != nil {
		t.Fatal(err)
	}
	var b [6]byte
	_, _ = rand.Read(b[:])
	schema := "test_" + hex.EncodeToString(b[:])
	if _, err := admin.Exec(ctx, "CREATE SCHEMA "+schema); err != nil {
		t.Fatal(err)
	}
	u, err := url.Parse(base)
	if err != nil {
		t.Fatal(err)
	}
	q := u.Query()
	q.Set("search_path", schema)
	u.RawQuery = q.Encode()
	s, err := Open(ctx, u.String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		s.Close()
		_, _ = admin.Exec(ctx, "DROP SCHEMA "+schema+" CASCADE")
		_ = admin.Close(ctx)
	})
	if _, err := s.Migrate(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := admin.Exec(ctx, "SET search_path TO "+schema); err != nil {
		t.Fatal(err)
	}
	return s, admin
}

func day(d int) time.Time { return time.Date(2026, 12, d, 0, 0, 0, 0, time.UTC) }

// match crée une manche finie le jour d à l'heure h (UTC).
func match(d, h int, scores ...Score) Match {
	end := day(d).Add(time.Duration(h) * time.Hour)
	return Match{Room: "abcdef", Map: "arena", StartedAt: end.Add(-3 * time.Minute), EndedAt: end, Seed: 42, Scores: scores}
}

func TestMigrateIsIdempotent(t *testing.T) {
	s, _ := testStore(t) // première migration faite par testStore
	names, err := s.Migrate(context.Background())
	if err != nil || len(names) != 0 {
		t.Fatalf("deuxième migration : %v, %v", names, err)
	}
}

func TestLeaderboard(t *testing.T) {
	s, _ := testStore(t)
	ctx := context.Background()
	for _, m := range []Match{
		match(10, 12, Score{"Alice", 9, 0}),                                           // hors de la semaine
		match(5, 12, Score{"Zoe", 20, 0}),                                             // bien plus tôt
		match(11, 9, Score{"Alice", 3, 1}, Score{"Bruno", 5, 2}),                      // hier
		match(16, 1, Score{"Alice", 4, 3}, Score{"Bruno", 4, 1}, Score{"Cleo", 0, 6}), // aujourd'hui
		match(16, 2, Score{"Alice", 4, 3}, Score{"Dan", 2, 0}),                        // égalité d'Alice : la plus ancienne compte
		match(16, 3, Score{"Alice", 1, 0}),
	} {
		if err := s.SaveMatch(ctx, m); err != nil {
			t.Fatal(err)
		}
	}
	names := func(entries []Entry) string {
		var b []string
		for _, e := range entries {
			b = append(b, e.Nickname)
		}
		return strings.Join(b, ",")
	}

	today, err := s.Top(ctx, day(16), day(16), 10)
	if err != nil {
		t.Fatal(err)
	}
	// Bruno et Alice ont 4 éliminations : Bruno passe devant avec moins de
	// morts. Cleo n'a aucune élimination : absente.
	if got := names(today); got != "Bruno,Alice,Dan" {
		t.Fatalf("classement du jour : %s (%+v)", got, today)
	}
	if a := today[1]; a.Kills != 4 || a.Deaths != 3 || !a.Day.Equal(day(16)) {
		t.Fatalf("meilleure manche d'Alice : %+v", a)
	}

	week, err := s.Top(ctx, day(10), day(16), 10)
	if err != nil {
		t.Fatal(err)
	}
	// Une ligne par pseudo : la meilleure manche de la période.
	if got := names(week); got != "Alice,Bruno,Dan" || week[0].Kills != 9 || week[1].Kills != 5 {
		t.Fatalf("classement de la semaine : %+v", week)
	}

	if top, _ := s.Top(ctx, day(10), day(16), 2); len(top) != 2 {
		t.Fatalf("limite : %d lignes", len(top))
	}
}

func TestSeedKeepsAll64Bits(t *testing.T) {
	s, admin := testStore(t)
	ctx := context.Background()
	m := match(16, 1, Score{"Alice", 1, 0})
	m.Seed = 1<<63 + 5
	if err := s.SaveMatch(ctx, m); err != nil {
		t.Fatal(err)
	}
	var stored int64
	if err := admin.QueryRow(ctx, "SELECT seed FROM match").Scan(&stored); err != nil {
		t.Fatal(err)
	}
	if uint64(stored) != m.Seed {
		t.Fatalf("graine relue : %d, attendue %d", uint64(stored), m.Seed)
	}
}

func TestSaveMatchIsAllOrNothing(t *testing.T) {
	s, admin := testStore(t)
	ctx := context.Background()
	// Le même pseudo deux fois viole la clé primaire (match_id, nickname).
	err := s.SaveMatch(ctx, match(16, 1, Score{"Alice", 1, 0}, Score{"Alice", 2, 0}))
	if err == nil || !permanent(err) {
		t.Fatalf("erreur de contrainte attendue, définitive : %v", err)
	}
	var n int
	if err := admin.QueryRow(ctx, "SELECT count(*) FROM match").Scan(&n); err != nil || n != 0 {
		t.Fatalf("aucune manche ne doit rester : %d (%v)", n, err)
	}
}

func TestSaveMatchRejectsBadPlayerCounts(t *testing.T) {
	s := &Store{} // jamais utilisée : refus avant tout accès à la base
	for _, n := range []int{0, MaxPlayers + 1} {
		m := match(16, 1, make([]Score, n)...)
		if err := s.SaveMatch(context.Background(), m); !errors.Is(err, ErrInvalidMatch) {
			t.Fatalf("%d joueurs : %v", n, err)
		}
	}
}

func TestPlayedOnIsTheUTCDay(t *testing.T) {
	paris := time.FixedZone("UTC+1", 3600)
	// 00 h 30 à Paris le 17 : encore le 16 en UTC.
	if got := PlayedOn(time.Date(2026, 12, 17, 0, 30, 0, 0, paris)); !got.Equal(day(16)) {
		t.Fatalf("jour : %v", got)
	}
	if smallint(-3) != 0 || smallint(40000) != 32767 || smallint(12) != 12 {
		t.Fatal("bornes SMALLINT")
	}
}

// La chaîne que donne Neon porte channel_binding : pgx doit la comprendre,
// sinon il l'enverrait au serveur comme un réglage inconnu.
func TestNeonConnectionStringParses(t *testing.T) {
	const u = "postgresql://rift:pw@ep-x-123456.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require"
	cfg, err := pgxpool.ParseConfig(u)
	if err != nil {
		t.Fatal(err)
	}
	if _, unknown := cfg.ConnConfig.RuntimeParams["channel_binding"]; unknown {
		t.Fatal("channel_binding envoyé au serveur comme un réglage")
	}
}

func TestOpenNeverLeaksThePassword(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	for _, u := range []string{
		"postgres://rift:s3cr3t-pass@127.0.0.1:1/rift?connect_timeout=2", // refusé
		"postgres://rift:s3cr3t-pass@127.0.0.1:notaport/rift",            // illisible
	} {
		_, err := Open(ctx, u)
		if err == nil {
			t.Fatalf("%s : erreur attendue", u)
		}
		if strings.Contains(err.Error(), "s3cr3t") {
			t.Fatalf("le mot de passe apparaît dans l'erreur : %v", err)
		}
	}
}
