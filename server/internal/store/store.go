// Package store enregistre les manches terminées dans PostgreSQL et lit le
// classement global. La base ne voit jamais l'état d'une partie en cours :
// seulement le résultat de chaque manche, écrit une fois à sa fin.
//
// Les requêtes vivent dans queries.sql et sont compilées en Go par sqlc
// (sous-paquet db) ; le schéma vient des migrations goose de server/migrations.
package store

import (
	"context"
	"errors"
	"fmt"
	"math"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"
	"github.com/pressly/goose/v3/lock"

	"riftarena/internal/store/db"
	"riftarena/migrations"
)

// MaxPlayers est le nombre de joueurs maximum d'une manche, comme le CHECK de
// la table match.
const MaxPlayers = 10

// Match est une manche terminée.
type Match struct {
	Room      string
	Map       string
	StartedAt time.Time
	EndedAt   time.Time
	Seed      uint64
	Scores    []Score
}

// Score est la ligne d'un joueur dans une manche.
type Score struct {
	Nickname string
	Kills    int
	Deaths   int
}

// Entry est une ligne du classement global : la meilleure manche d'un pseudo
// sur la période.
type Entry struct {
	Nickname string
	Kills    int
	Deaths   int
	Day      time.Time // jour de cette manche (UTC)
}

// Store est la connexion à la base.
type Store struct {
	pool *pgxpool.Pool
	q    *db.Queries
}

// Open se connecte à la base décrite par url (une chaîne postgres://) et
// vérifie qu'elle répond. Le pool reste petit et rend ses connexions après une
// minute d'inactivité : une base qui s'endort quand personne ne joue (Neon)
// peut s'endormir.
func Open(ctx context.Context, url string) (*Store, error) {
	cfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		return nil, fmt.Errorf("store : DATABASE_URL illisible : %w", err)
	}
	cfg.MaxConns = 4
	cfg.MinConns = 0
	cfg.MaxConnIdleTime = time.Minute
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, fmt.Errorf("store : %w", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("store : la base ne répond pas : %w", err)
	}
	return &Store{pool: pool, q: db.New(pool)}, nil
}

// Close ferme les connexions.
func (s *Store) Close() { s.pool.Close() }

// Migrate applique les migrations en attente et rend leurs noms. Un verrou de
// session PostgreSQL empêche deux serveurs qui démarrent en même temps (un
// redéploiement) de les appliquer deux fois.
func (s *Store) Migrate(ctx context.Context) ([]string, error) {
	sqlDB := stdlib.OpenDBFromPool(s.pool)
	defer sqlDB.Close() // ne ferme pas le pool
	locker, err := lock.NewPostgresSessionLocker()
	if err != nil {
		return nil, fmt.Errorf("store : %w", err)
	}
	p, err := goose.NewProvider(goose.DialectPostgres, sqlDB, migrations.FS,
		goose.WithDisableGlobalRegistry(true), goose.WithSessionLocker(locker))
	if err != nil {
		return nil, fmt.Errorf("store : migrations : %w", err)
	}
	results, err := p.Up(ctx)
	if err != nil {
		return nil, fmt.Errorf("store : migrations : %w", err)
	}
	names := make([]string, len(results))
	for i, r := range results {
		names[i] = r.Source.Path
	}
	return names, nil
}

// ErrInvalidMatch signale une manche qui ne respecte pas le schéma.
var ErrInvalidMatch = errors.New("store : manche invalide")

// SaveMatch écrit la manche et les scores de ses joueurs dans une seule
// transaction : tout ou rien. Le jour de chaque score est celui de la fin de
// la manche, en UTC.
func (s *Store) SaveMatch(ctx context.Context, m Match) error {
	if len(m.Scores) == 0 || len(m.Scores) > MaxPlayers {
		return fmt.Errorf("%w : %d joueurs", ErrInvalidMatch, len(m.Scores))
	}
	day := PlayedOn(m.EndedAt)
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		q := s.q.WithTx(tx)
		id, err := q.InsertMatch(ctx, db.InsertMatchParams{
			RoomCode:    m.Room,
			Map:         m.Map,
			StartedAt:   m.StartedAt,
			EndedAt:     m.EndedAt,
			PlayerCount: int16(len(m.Scores)),
			Seed:        int64(m.Seed), // même 64 bits : une graine ≥ 2^63 devient négative
		})
		if err != nil {
			return fmt.Errorf("store : manche : %w", err)
		}
		for _, sc := range m.Scores {
			err := q.InsertScore(ctx, db.InsertScoreParams{
				MatchID:  id,
				Nickname: sc.Nickname,
				Kills:    smallint(sc.Kills),
				Deaths:   smallint(sc.Deaths),
				PlayedOn: day,
			})
			if err != nil {
				return fmt.Errorf("store : score de %q : %w", sc.Nickname, err)
			}
		}
		return nil
	})
}

// Top rend le classement entre deux jours inclus (UTC) : la meilleure manche
// de chaque pseudo, au plus limit lignes.
func (s *Store) Top(ctx context.Context, first, last time.Time, limit int) ([]Entry, error) {
	rows, err := s.q.Leaderboard(ctx, db.LeaderboardParams{
		FirstDay: PlayedOn(first),
		LastDay:  PlayedOn(last),
		MaxRows:  int32(min(max(limit, 0), math.MaxInt32)),
	})
	if err != nil {
		return nil, fmt.Errorf("store : classement : %w", err)
	}
	out := make([]Entry, len(rows))
	for i, r := range rows {
		out[i] = Entry{Nickname: r.Nickname, Kills: int(r.Kills), Deaths: int(r.Deaths), Day: r.PlayedOn}
	}
	return out, nil
}

// PlayedOn rend le jour UTC d'un instant, à minuit.
func PlayedOn(t time.Time) time.Time {
	y, mo, d := t.UTC().Date()
	return time.Date(y, mo, d, 0, 0, 0, 0, time.UTC)
}

// smallint borne un compteur à la colonne SMALLINT (jamais atteint en 3 min).
func smallint(n int) int16 { return int16(min(max(n, 0), math.MaxInt16)) }
