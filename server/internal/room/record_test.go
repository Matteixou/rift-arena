package room

import (
	"bytes"
	"context"
	"testing"

	"riftarena/internal/game"
	"riftarena/internal/protocol"
	"riftarena/internal/replay"
)

type memFile struct{ bytes.Buffer }

func (*memFile) Close() error { return nil }

// Le salon enregistre tout ce qui entre dans le monde : sa partie, rejouée,
// passe par les mêmes empreintes.
func TestRoomRecordingReplays(t *testing.T) {
	f := &memFile{}
	r := newRoom(t, func(c *Config) {
		rules := *c.Rules
		rules.Round.Duration = 2
		rules.Round.Intermission = 1
		c.Rules = &rules
		c.Seed = 99
		c.Recorder = replay.NewRecorder(f, 99)
	})
	a, b := join(t, r, "Alice"), join(t, r, "Bruno")
	for i := range uint32(150) {
		for _, s := range []*Session{a, b} {
			r.input(s, game.Input{Seq: 2*i + 1, Buttons: game.ButtonRight | game.ButtonFire, Angle: uint16(i * 700)})
			r.input(s, game.Input{Seq: 2*i + 2, Buttons: game.ButtonDown, Angle: uint16(i * 700)})
		}
		if i == 100 {
			r.remove(kick{b, protocol.CloseGoingAway, "test"})
		}
		r.tick()
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	r.Run(ctx) // s'arrête aussitôt, et ferme l'enregistrement
	want := r.world.Hash()

	var got []byte
	sum, err := replay.Play(f, r.cfg.Rules, r.cfg.Map, func(w *game.World, _ []game.Event) { got = w.Hash() })
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got, want) || sum.Checks < 2 {
		t.Errorf("relecture différente de la partie : %+v", sum)
	}
}
