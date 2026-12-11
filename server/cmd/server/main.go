// Commande server : point d'entrée du serveur de jeu Rift Arena.
//
// Variables d'environnement (voir .env.example à la racine du dépôt) :
//
//	PORT              port HTTP (8080)
//	SHARED_DIR        dossier des fichiers partagés (../shared)
//	ALLOWED_ORIGINS   origines autorisées, séparées par des virgules (localhost:*,127.0.0.1:*)
//	TRUST_PROXY       1 derrière Render ou un tunnel Cloudflare
//	CLIENT_IP_HEADER  en-tête posé par le proxy avec l'adresse du client
//	                  (True-Client-IP sur Render, Cf-Connecting-Ip derrière cloudflared)
//	MAX_CONNS_PER_IP  connexions WebSocket simultanées par adresse (3)
//	MAX_ROOMS         salons ouverts en même temps (50)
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
	"riftarena/internal/room"
	"riftarena/internal/server"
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
	rooms := room.NewManager(ctx, room.ManagerConfig{
		Rules:      rules,
		Map:        arena,
		MaxPlayers: 10,
		MaxRooms:   maxRooms,
		Logger:     log,
	})
	srv := &http.Server{
		Addr: ":" + cmp.Or(os.Getenv("PORT"), "8080"),
		Handler: server.New(server.Config{
			Rooms:          rooms,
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
	if errors.Is(err, http.ErrServerClosed) {
		err = nil
	}
	return err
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
