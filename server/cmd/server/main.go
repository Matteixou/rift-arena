// Commande server : point d'entrée du serveur de jeu Rift Arena.
//
// Variables d'environnement (voir .env.example à la racine du dépôt) :
//
//	PORT              port HTTP (8080)
//	SHARED_DIR        dossier des fichiers partagés (../shared)
//	DATABASE_URL      base PostgreSQL du classement (postgres://…) ; absente,
//	                  le jeu tourne sans classement
//	ALLOWED_ORIGINS   origines autorisées, séparées par des virgules (localhost:*,127.0.0.1:*)
//	TRUST_PROXY       1 derrière Render ou un tunnel Cloudflare
//	CLIENT_IP_HEADER  en-tête posé par le proxy avec l'adresse du client
//	                  (True-Client-IP sur Render, Cf-Connecting-Ip derrière cloudflared)
//	MAX_CONNS_PER_IP  connexions WebSocket simultanées par adresse (3)
//	MAX_ROOMS         salons ouverts en même temps (50)
//	REPLAY_DIR        dossier où enregistrer les parties, à rejouer avec
//	                  cmd/replay ; absent, rien n'est enregistré
package main

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"riftarena/internal/assets"
	"riftarena/internal/game"
	"riftarena/internal/replay"
	"riftarena/internal/room"
	"riftarena/internal/server"
	"riftarena/internal/store"
)

func main() {
	log := slog.New(slog.NewTextHandler(os.Stderr, nil))
	if err := run(log); err != nil {
		log.Error("arrêt sur erreur", "err", err)
		os.Exit(1)
	}
}

func run(log *slog.Logger) error {
	dir := cmp.Or(os.Getenv("SHARED_DIR"), filepath.Join("..", "shared"))
	rules, arena, err := assets.Load(dir)
	if err != nil {
		return err
	}
	maxConns, err := envInt("MAX_CONNS_PER_IP", 3)
	if err != nil {
		return err
	}
	maxRooms, err := envInt("MAX_ROOMS", 50)
	if err != nil {
		return err
	}
	origins := splitList(cmp.Or(os.Getenv("ALLOWED_ORIGINS"), "localhost:*,127.0.0.1:*"))
	trustProxy := os.Getenv("TRUST_PROXY") == "1" || strings.EqualFold(os.Getenv("TRUST_PROXY"), "true")
	ipHeader := strings.TrimSpace(os.Getenv("CLIENT_IP_HEADER"))

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	// Le classement : migrations appliquées avant d'accepter des joueurs. Une
	// DATABASE_URL présente mais inutilisable arrête le serveur, pour qu'un
	// mauvais réglage se voie au déploiement au lieu de perdre les scores.
	var (
		board      server.Leaderboard
		writer     *store.Writer
		onRoundEnd func(room.Result)
	)
	if url := strings.TrimSpace(os.Getenv("DATABASE_URL")); url != "" {
		st, err := openStore(ctx, url, log)
		if err != nil {
			return err
		}
		defer st.Close()
		board = st
		writer = store.NewWriter(st, log)
		onRoundEnd = func(res room.Result) { writer.Submit(matchOf(res)) }
	} else {
		log.Warn("DATABASE_URL absente : classement désactivé")
	}

	rooms := room.NewManager(ctx, room.ManagerConfig{
		Rules:      rules,
		Map:        arena,
		MaxPlayers: 10,
		MaxRooms:   maxRooms,
		Logger:     log,
		OnRoundEnd: onRoundEnd,
		Record:     recordTo(strings.TrimSpace(os.Getenv("REPLAY_DIR")), log),
	})
	srv := &http.Server{
		Addr: ":" + cmp.Or(os.Getenv("PORT"), "8080"),
		Handler: server.New(server.Config{
			Rooms:          rooms,
			Leaderboard:    board,
			AllowedOrigins: origins,
			TrustProxy:     trustProxy,
			ClientIPHeader: ipHeader,
			MaxConnsPerIP:  maxConns,
			Logger:         log,
		}),
		ReadHeaderTimeout: 5 * time.Second,
	}

	errc := make(chan error, 1)
	go func() { errc <- srv.ListenAndServe() }()
	log.Info("serveur prêt", "adresse", srv.Addr, "carte", arena.ID, "origines", origins, "proxy", trustProxy, "en-tête d'adresse", ipHeader)

	select {
	case err := <-errc:
		return err
	case <-ctx.Done():
	}
	log.Info("arrêt demandé")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	err = srv.Shutdown(shutdownCtx)
	rooms.Wait() // les salons ont reçu l'annulation de ctx et ferment leurs connexions
	if writer != nil {
		if werr := writer.Close(shutdownCtx); werr != nil {
			log.Warn("classement : des manches n'ont pas pu être écrites avant l'arrêt", "err", werr)
		}
	}
	if errors.Is(err, http.ErrServerClosed) {
		err = nil
	}
	return err
}

// openStore se connecte à la base et applique les migrations. Il réessaie
// pendant 30 s : une base qui dort (Neon) ou qui démarre (Docker) met quelques
// secondes à répondre.
func openStore(ctx context.Context, url string, log *slog.Logger) (*store.Store, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	for {
		st, err := store.Open(ctx, url)
		if err == nil {
			applied, err := st.Migrate(ctx)
			if err != nil {
				st.Close()
				return nil, err
			}
			log.Info("base du classement prête", "migrations appliquées", applied)
			return st, nil
		}
		log.Warn("base du classement injoignable, nouvel essai", "err", err)
		select {
		case <-ctx.Done():
			return nil, fmt.Errorf("base du classement injoignable après 30 s : %w", err)
		case <-time.After(3 * time.Second):
		}
	}
}

// recordTo enregistre chaque salon dans un fichier de dir. Pour le
// développement : l'écriture se fait dans la goroutine du salon. Un fichier
// impossible à créer se signale dans le journal et laisse la partie se jouer.
func recordTo(dir string, log *slog.Logger) func(string, uint64) *replay.Recorder {
	if dir == "" {
		return nil
	}
	return func(code string, seed uint64) *replay.Recorder {
		path := filepath.Join(dir, time.Now().UTC().Format("20060102-150405")+"-"+code+".rift")
		err := os.MkdirAll(dir, 0o750)
		var f *os.File
		if err == nil {
			f, err = os.Create(path)
		}
		if err != nil {
			log.Warn("partie non enregistrée", "salon", code, "err", err)
			return nil
		}
		log.Info("partie enregistrée", "salon", code, "fichier", path)
		return replay.NewRecorder(f, seed)
	}
}

// matchOf convertit une manche du salon en ligne de la base.
func matchOf(res room.Result) store.Match {
	m := store.Match{
		Room:      res.Room,
		Map:       res.Map,
		StartedAt: res.StartedAt,
		EndedAt:   res.EndedAt,
		Seed:      res.Seed,
		Scores:    make([]store.Score, len(res.Scores)),
	}
	for i, sc := range res.Scores {
		m.Scores[i] = scoreOf(sc)
	}
	return m
}

func scoreOf(sc game.Score) store.Score {
	return store.Score{Nickname: sc.Name, Kills: sc.Kills, Deaths: sc.Deaths}
}

func envInt(name string, def int) (int, error) {
	v := os.Getenv(name)
	if v == "" {
		return def, nil
	}
	n, err := strconv.Atoi(v)
	if err != nil || n <= 0 {
		return 0, fmt.Errorf("%s doit être un entier positif, pas %q", name, v)
	}
	return n, nil
}

func splitList(s string) []string {
	var out []string
	for part := range strings.SplitSeq(s, ",") {
		if p := strings.TrimSpace(part); p != "" {
			out = append(out, p)
		}
	}
	return out
}
