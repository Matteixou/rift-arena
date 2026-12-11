// Commande bot : des joueurs automatiques qui chassent les autres joueurs d'un
// salon. Pour tester une partie seul, ou mettre le serveur en charge.
//
//	go run ./cmd/bot -room abc234        # un bot dans un salon existant
//	go run ./cmd/bot -n 9 -duration 10m  # crée un salon, y lance 9 bots
//
// Les bots produisent 60 inputs par seconde et les envoient par deux, comme
// un vrai client (-batch 1 : un par message, pour comparer la charge). Ils ne
// trichent pas : ils ne voient que les snapshots.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"

	"riftarena/internal/assets"
	"riftarena/internal/game"
	"riftarena/internal/protocol"
	"riftarena/internal/room"
)

func main() {
	server := flag.String("server", "http://localhost:8080", "adresse HTTP du serveur")
	code := flag.String("room", "", "code du salon (vide : un salon est créé)")
	n := flag.Int("n", 1, "nombre de bots")
	weapon := flag.Int("weapon", 1, "arme des bots (0 pistolet, 1 fusil d'assaut, 2 fusil à pompe)")
	duration := flag.Duration("duration", 0, "durée de la partie (0 : jusqu'à Ctrl+C)")
	shared := flag.String("shared", "../shared", "dossier des fichiers partagés")
	batch := flag.Int("batch", protocol.MaxInputs, "inputs par message (1 ou 2)")
	flag.Parse()

	rules, arena, err := assets.Load(*shared)
	if err != nil {
		log.Fatal(err)
	}
	if *weapon < 0 || *weapon >= len(rules.Weapons) || *n < 1 || *batch < 1 || *batch > protocol.MaxInputs {
		log.Fatal("-weapon, -n ou -batch hors limites")
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	if *duration > 0 {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, *duration)
		defer cancel()
	}

	base := strings.TrimSuffix(*server, "/")
	if *code == "" {
		if *code, err = createRoom(ctx, base); err != nil {
			log.Fatal(err)
		}
		log.Printf("salon créé : %s (client de dev : http://localhost:5173/?salon=%s)", *code, *code)
	} else if !room.ValidCode(*code) {
		log.Fatalf("code de salon invalide : %q", *code)
	}
	url := strings.Replace(base, "http", "ws", 1) + "/ws?room=" + *code

	var wg sync.WaitGroup
	failed := false
	var mu sync.Mutex
	for i := range *n {
		wg.Go(func() {
			name := fmt.Sprintf("Bot%d", i+1)
			b := newBrain(arena, rules, uint8(*weapon))
			st, err := play(ctx, url, name, b, *batch)
			mu.Lock()
			defer mu.Unlock()
			log.Printf("%s : %d éliminations, %d morts, %d inputs, %d snapshots", name, st.kills, st.deaths, st.inputs, st.snapshots)
			if err != nil && ctx.Err() == nil {
				log.Printf("%s : %v", name, err)
				failed = true
			}
		})
	}
	wg.Wait()
	if failed {
		os.Exit(1)
	}
}

// stats résume la partie d'un bot.
type stats struct {
	kills, deaths, inputs, snapshots int
}

func createRoom(ctx context.Context, base string) (string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/api/rooms", nil)
	if err != nil {
		return "", err
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	var body struct{ Code string }
	if err := json.NewDecoder(res.Body).Decode(&body); err != nil || res.StatusCode != http.StatusCreated {
		return "", fmt.Errorf("création du salon : HTTP %d", res.StatusCode)
	}
	return body.Code, nil
}

// play connecte un bot et le fait jouer jusqu'à l'annulation de ctx.
func play(ctx context.Context, url, name string, b *brain, batch int) (st stats, err error) {
	c, _, err := websocket.Dial(ctx, url, nil)
	if err != nil {
		return st, err
	}
	defer c.CloseNow()
	if err := c.Write(ctx, websocket.MessageBinary, protocol.AppendJoin(nil, name)); err != nil {
		return st, err
	}

	var (
		mu     sync.Mutex
		self   uint16
		latest *protocol.Snapshot
	)
	defer func() {
		mu.Lock()
		defer mu.Unlock()
		st.kills, st.deaths, st.snapshots = b.kills, b.deaths, b.snapshots
	}()
	readErr := make(chan error, 1)
	go func() {
		for {
			_, data, err := c.Read(ctx)
			if err != nil {
				readErr <- err
				return
			}
			msg, err := protocol.DecodeServer(data)
			if err != nil {
				readErr <- err
				return
			}
			mu.Lock()
			switch m := msg.(type) {
			case protocol.Welcome:
				self = uint16(m.PlayerID)
			case protocol.Snapshot:
				latest = &m
				b.count(&m, self)
			}
			mu.Unlock()
		}
	}()

	ticker := time.NewTicker(time.Second / 60)
	defer ticker.Stop()
	var seq uint32
	pending := make([]game.Input, 0, protocol.MaxInputs)
	for {
		select {
		case <-ctx.Done():
			c.Close(websocket.StatusNormalClosure, "")
			return st, nil
		case err := <-readErr:
			if websocket.CloseStatus(err) != -1 {
				return st, fmt.Errorf("déconnecté : %w", err)
			}
			return st, errors.Join(errors.New("lecture"), err)
		case <-ticker.C:
			mu.Lock()
			snap, id := latest, self
			mu.Unlock()
			if snap == nil {
				continue
			}
			in := b.decide(snap, id)
			seq++
			in.Seq = seq
			b.sent(in)
			st.inputs++
			if pending = append(pending, in); len(pending) < batch {
				continue
			}
			if err := c.Write(ctx, websocket.MessageBinary, protocol.AppendInputs(nil, pending...)); err != nil {
				return st, err
			}
			pending = pending[:0]
		}
	}
}
