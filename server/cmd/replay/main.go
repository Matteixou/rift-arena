// Commande replay : rejoue une partie enregistrée par le serveur (REPLAY_DIR)
// et vérifie qu'elle redonne le même état, bit pour bit.
//
//	go run ./cmd/replay [-round 2] [-shared ../shared] partie.rift
package main

import (
	"flag"
	"fmt"
	"io"
	"os"

	"riftarena/internal/assets"
	"riftarena/internal/game"
	"riftarena/internal/replay"
)

func main() {
	shared := flag.String("shared", "../shared", "dossier des fichiers partagés, tel qu'il était pendant la partie")
	round := flag.Uint("round", 0, "n'afficher que cette manche (0 : toutes)")
	flag.Parse()
	if flag.NArg() != 1 {
		fmt.Fprintln(os.Stderr, "usage : replay [-round n] [-shared dossier] partie.rift")
		os.Exit(2)
	}
	if err := run(flag.Arg(0), *shared, uint32(*round)); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run(path, shared string, round uint32) error {
	rules, arena, err := assets.Load(shared)
	if err != nil {
		return err
	}
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	return show(os.Stdout, f, rules, arena, round)
}

// show rejoue src et écrit le déroulé des manches : éliminations datées depuis
// le début de la manche, puis classement.
func show(out io.Writer, src io.Reader, rules *game.Rules, arena *game.Map, only uint32) error {
	names := map[game.PlayerID]string{}
	wanted := func(n uint32) bool { return only == 0 || only == n }
	start := uint32(0)
	sum, err := replay.Play(src, rules, arena, func(w *game.World, events []game.Event) {
		for _, s := range w.Scoreboard() {
			names[s.ID] = s.Name
		}
		for _, e := range events {
			switch e.Kind {
			case game.EventRoundStart:
				start = w.Tick()
			case game.EventKill:
				if wanted(w.Round()) {
					at := int(w.Tick()-start) / rules.TickRate
					fmt.Fprintf(out, "manche %d  %d:%02d  %s élimine %s\n",
						w.Round(), at/60, at%60, names[e.Actor], names[e.Target])
				}
			case game.EventRoundEnd:
				res := w.LastRound()
				if !wanted(res.Round) || len(res.Scores) == 0 {
					continue
				}
				fmt.Fprintf(out, "manche %d  classement (graine %d)\n", res.Round, res.Seed)
				for i, s := range res.Scores {
					fmt.Fprintf(out, "  %2d. %-16s %3d éliminations %3d morts\n", i+1, s.Name, s.Kills, s.Deaths)
				}
			}
		}
	})
	if err != nil {
		return err
	}
	fmt.Fprintf(out, "%d ticks rejoués, %d empreintes vérifiées : partie identique bit pour bit\n", sum.Ticks, sum.Checks)
	if sum.Truncated {
		fmt.Fprintln(out, "fichier coupé : le serveur ne s'est pas arrêté proprement, la fin manque")
	}
	return nil
}
