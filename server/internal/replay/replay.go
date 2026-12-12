// Package replay enregistre ce qui entre dans la simulation d'un salon (graine,
// entrées et sorties des joueurs, inputs appliqués, pas de temps) et le rejoue.
// La simulation étant déterministe, cela suffit à retrouver chaque manche bit
// pour bit ; des empreintes de l'état, enregistrées à chaque fin de manche, le
// vérifient à la relecture.
//
// Format : un flux gzip. En-tête « RIFTREC1 » et graine (u64), puis une suite
// d'opérations, un octet de type et son contenu en petit-boutiste :
//
//	1 entrée   id u16, longueur u8, pseudo
//	2 sortie   id u16
//	3 input    id u16, seq u32, touches u8, angle u16, arme u8, tick vu u32, fraction u8
//	4 pas      (rien)
//	5 contrôle empreinte SHA-256 de l'état (32 octets)
package replay

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"encoding/binary"
	"errors"
	"fmt"
	"io"

	"riftarena/internal/game"
)

const magic = "RIFTREC1"

const (
	opJoin byte = iota + 1
	opLeave
	opInput
	opStep
	opCheck
)

const (
	inputSize = 15
	hashSize  = 32
)

// Recorder écrit l'enregistrement d'un salon. Un *Recorder nil n'enregistre
// rien : le salon l'appelle sans se demander si l'enregistrement est actif. Il
// n'est pas sûr pour un accès concurrent : il appartient à la goroutine du salon.
type Recorder struct {
	dst io.WriteCloser
	gz  *gzip.Writer
	buf *bufio.Writer
	err error
	tmp []byte
}

// NewRecorder commence un enregistrement dans dst, fermé par Close.
func NewRecorder(dst io.WriteCloser, seed uint64) *Recorder {
	gz := gzip.NewWriter(dst)
	r := &Recorder{dst: dst, gz: gz, buf: bufio.NewWriter(gz)}
	r.write(binary.LittleEndian.AppendUint64([]byte(magic), seed))
	return r
}

// Join note l'entrée d'un joueur, avec son pseudo définitif.
func (r *Recorder) Join(id game.PlayerID, name string) {
	if r == nil {
		return
	}
	b := binary.LittleEndian.AppendUint16(append(r.tmp[:0], opJoin), uint16(id))
	b = append(b, byte(len(name)))
	r.write(append(b, name...))
}

// Leave note la sortie d'un joueur.
func (r *Recorder) Leave(id game.PlayerID) {
	if r == nil {
		return
	}
	r.write(binary.LittleEndian.AppendUint16(append(r.tmp[:0], opLeave), uint16(id)))
}

// Input note un input au moment où il est appliqué au monde.
func (r *Recorder) Input(id game.PlayerID, in game.Input) {
	if r == nil {
		return
	}
	b := binary.LittleEndian.AppendUint16(append(r.tmp[:0], opInput), uint16(id))
	b = binary.LittleEndian.AppendUint32(b, in.Seq)
	b = append(b, byte(in.Buttons))
	b = binary.LittleEndian.AppendUint16(b, in.Angle)
	b = append(b, in.Weapon)
	b = binary.LittleEndian.AppendUint32(b, in.ViewTick)
	r.write(append(b, in.ViewFrac))
}

// Step note un pas de simulation.
func (r *Recorder) Step() {
	if r == nil {
		return
	}
	r.write(append(r.tmp[:0], opStep))
}

// Check note l'empreinte du monde et envoie au disque ce qui est en mémoire :
// un arrêt brutal du serveur ne perd que la manche en cours.
func (r *Recorder) Check(w *game.World) {
	if r == nil {
		return
	}
	r.write(append(append(r.tmp[:0], opCheck), w.Hash()...))
	r.flush()
}

// Close termine l'enregistrement et rend la première erreur rencontrée.
func (r *Recorder) Close() error {
	if r == nil {
		return nil
	}
	r.flush()
	return errors.Join(r.err, r.gz.Close(), r.dst.Close())
}

// write garde la première erreur et n'écrit plus rien ensuite : un disque
// plein ne doit pas gêner la partie.
func (r *Recorder) write(b []byte) {
	r.tmp = b
	if r.err == nil {
		_, r.err = r.buf.Write(b)
	}
}

func (r *Recorder) flush() {
	if r.err == nil {
		r.err = r.buf.Flush()
	}
	if r.err == nil {
		r.err = r.gz.Flush()
	}
}

// Summary décrit une relecture.
type Summary struct {
	Seed      uint64
	Ticks     uint32
	Checks    int  // empreintes vérifiées, toutes identiques
	Truncated bool // fin de fichier brutale : le serveur ne s'est pas arrêté proprement
}

// ErrDiverged est rendue quand l'état rejoué n'est pas celui de la partie :
// règles, carte ou simulation ont changé depuis l'enregistrement.
var ErrDiverged = errors.New("replay: l'état rejoué diffère de la partie enregistrée")

// Play rejoue un enregistrement avec les règles et la carte de la partie.
// onStep, facultatif, voit le monde après chaque pas, avec les événements du
// pas ; il ne doit pas modifier le monde.
func Play(src io.Reader, rules *game.Rules, m *game.Map, onStep func(*game.World, []game.Event)) (Summary, error) {
	var sum Summary
	gz, err := gzip.NewReader(src)
	if err != nil {
		return sum, fmt.Errorf("replay: enregistrement illisible : %w", err)
	}
	in := bufio.NewReader(gz)
	var head [len(magic) + 8]byte
	if _, err := io.ReadFull(in, head[:]); err != nil || string(head[:len(magic)]) != magic {
		return sum, errors.New("replay: ce fichier n'est pas un enregistrement de Rift Arena")
	}
	sum.Seed = binary.LittleEndian.Uint64(head[len(magic):])
	w := game.NewWorld(game.Config{Seed: sum.Seed, Map: m, Rules: rules})

	for {
		err := playOp(in, w, &sum, onStep)
		switch {
		case err == nil:
		case errors.Is(err, io.EOF):
			return sum, nil
		case errors.Is(err, io.ErrUnexpectedEOF):
			sum.Truncated = true
			return sum, nil
		default:
			return sum, fmt.Errorf("au tick %d : %w", w.Tick(), err)
		}
	}
}

// playOp applique l'opération suivante. io.EOF : fin normale, entre deux
// opérations ; io.ErrUnexpectedEOF : opération ou flux coupé.
func playOp(in *bufio.Reader, w *game.World, sum *Summary, onStep func(*game.World, []game.Event)) error {
	op, err := in.ReadByte()
	if err != nil {
		return err
	}
	var b [hashSize]byte
	read := func(n int) ([]byte, error) {
		_, err := io.ReadFull(in, b[:n])
		if errors.Is(err, io.EOF) {
			err = io.ErrUnexpectedEOF
		}
		return b[:n], err
	}
	switch op {
	case opJoin:
		p, err := read(3)
		if err != nil {
			return err
		}
		id := game.PlayerID(binary.LittleEndian.Uint16(p))
		name := make([]byte, p[2])
		if _, err := io.ReadFull(in, name); err != nil {
			return io.ErrUnexpectedEOF
		}
		return w.AddPlayer(id, string(name))
	case opLeave:
		p, err := read(2)
		if err != nil {
			return err
		}
		w.RemovePlayer(game.PlayerID(binary.LittleEndian.Uint16(p)))
	case opInput:
		p, err := read(inputSize)
		if err != nil {
			return err
		}
		w.ApplyInput(game.PlayerID(binary.LittleEndian.Uint16(p)), game.Input{
			Seq:      binary.LittleEndian.Uint32(p[2:]),
			Buttons:  game.Buttons(p[6]),
			Angle:    binary.LittleEndian.Uint16(p[7:]),
			Weapon:   p[9],
			ViewTick: binary.LittleEndian.Uint32(p[10:]),
			ViewFrac: p[14],
		})
	case opStep:
		w.Step(1 / float64(w.Rules().TickRate))
		sum.Ticks++
		events := w.DrainEvents()
		if onStep != nil {
			onStep(w, events)
		}
	case opCheck:
		want, err := read(hashSize)
		if err != nil {
			return err
		}
		if !bytes.Equal(want, w.Hash()) {
			return ErrDiverged
		}
		sum.Checks++
	default:
		return fmt.Errorf("replay: opération %d inconnue", op)
	}
	return nil
}
