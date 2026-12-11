// Package protocol encode et décode les messages binaires échangés avec le
// client (spécification : shared/protocol.md). Il ne fait aucune I/O.
//
// Toute modification du format doit être reportée dans
// client/src/net/protocol.ts, puis le fichier de référence régénéré :
// go test ./internal/protocol -run Golden -update.
package protocol

import (
	"encoding/binary"
	"errors"
	"fmt"
	"regexp"

	"riftarena/internal/game"
)

// Types de messages (premier octet de chaque trame).
const (
	MsgJoin     byte = 0x01
	MsgInput    byte = 0x02
	MsgPing     byte = 0x03
	MsgWelcome  byte = 0x10
	MsgSnapshot byte = 0x11
	MsgPong     byte = 0x12
	MsgScore    byte = 0x13
)

// Codes de fermeture WebSocket propres au jeu (plage 4000-4999 de la RFC 6455).
// Un navigateur ne lit pas le statut HTTP d'une poignée de main refusée : toute
// erreur passe donc par une fermeture avec l'un de ces codes.
const (
	CloseNormal      = 1000 // départ du joueur
	CloseGoingAway   = 1001 // arrêt du serveur
	CloseBadPacket   = 4000 // paquet malformé ou inattendu
	CloseRoomFull    = 4001 // salon plein
	CloseBadName     = 4002 // pseudo refusé
	CloseRoomUnknown = 4004 // salon introuvable ou fermé
	CloseTooSlow     = 4005 // le client ne lit pas assez vite
	CloseJoinTimeout = 4008 // pas de message Join à temps
	CloseFlood       = 4009 // inputs en rafale pendant trop longtemps
	CloseReplaced    = 4010 // la place a été reprise par une autre connexion (même jeton)
	CloseTooMany     = 4029 // trop de connexions depuis la même adresse

	// CloseSilence est envoyé par le client qui ne reçoit plus rien : il
	// abandonne la connexion pour en ouvrir une autre. Comme une coupure, il
	// garde la place du joueur pendant le délai de reprise.
	CloseSilence = 4100
)

// TokenSize est la taille du jeton de reprise, en octets (128 bits).
const TokenSize = 16

// Token est le jeton de reprise : tiré au hasard par le serveur à l'entrée du
// joueur, envoyé dans Welcome et renvoyé dans Join pour reprendre sa place
// après une coupure. Le jeton nul n'est jamais attribué : il veut dire « pas
// de jeton ».
type Token [TokenSize]byte

// IsZero indique l'absence de jeton.
func (t Token) IsZero() bool { return t == Token{} }

// Limites du pseudo (règles de gestion du cahier des charges).
const (
	MinNameLen = 3
	MaxNameLen = 16
)

var nameRe = regexp.MustCompile(`^[A-Za-z0-9_-]{3,16}$`)

// ValidName indique si un pseudo respecte la forme imposée : 3 à 16 lettres
// ASCII, chiffres, « _ » ou « - ».
func ValidName(name string) bool {
	return nameRe.MatchString(name)
}

// ErrMalformed signale un paquet invalide : la connexion doit être fermée.
var ErrMalformed = errors.New("protocol: paquet invalide")

func malformed(format string, args ...any) error {
	return fmt.Errorf("%w : %s", ErrMalformed, fmt.Sprintf(format, args...))
}

// --- Client → serveur --------------------------------------------------------

// Join est le premier message d'un client : son pseudo, et le jeton de
// reprise s'il revient après une coupure.
type Join struct {
	Name  string
	Token Token // nul pour une première entrée
}

// Ping demande un Pong, pour mesurer la latence.
type Ping struct {
	ClientTime uint32
}

// MaxInputs est le nombre d'inputs qu'un message Input peut porter. Le client
// en produit 60 par seconde et les envoie par deux : deux fois moins de
// messages à lire pour le serveur.
const MaxInputs = 2

// Inputs est un message Input : un ou deux inputs, dans l'ordre de leurs
// numéros. Un tableau plutôt qu'une tranche : le décodage n'alloue rien.
type Inputs struct {
	N  int
	In [MaxInputs]game.Input
}

// List rend les inputs du message.
func (m *Inputs) List() []game.Input { return m.In[:m.N] }

// Taille d'un input dans un message Input, et taille exacte du Ping.
const (
	inputRecord = 13
	pingSize    = 5
)

// AppendJoin ajoute un message Join à b, sans jeton.
func AppendJoin(b []byte, name string) []byte {
	b = append(b, MsgJoin, byte(len(name)))
	return append(b, name...)
}

// AppendRejoin ajoute un message Join à b, avec le jeton de reprise reçu dans
// Welcome.
func AppendRejoin(b []byte, name string, token Token) []byte {
	return append(AppendJoin(b, name), token[:]...)
}

// AppendInput ajoute un message Input à b, avec un seul input.
func AppendInput(b []byte, in game.Input) []byte {
	return AppendInputs(b, in)
}

// AppendInputs ajoute un message Input à b, avec un ou deux inputs. Il n'en
// vérifie pas le nombre : un message de trois inputs est refusé à la lecture.
func AppendInputs(b []byte, ins ...game.Input) []byte {
	b = append(b, MsgInput)
	for _, in := range ins {
		b = binary.LittleEndian.AppendUint32(b, in.Seq)
		b = append(b, byte(in.Buttons))
		b = binary.LittleEndian.AppendUint16(b, in.Angle)
		b = append(b, in.Weapon)
		b = binary.LittleEndian.AppendUint32(b, in.ViewTick)
		b = append(b, in.ViewFrac)
	}
	return b
}

// AppendPing ajoute un message Ping à b.
func AppendPing(b []byte, clientTime uint32) []byte {
	b = append(b, MsgPing)
	return binary.LittleEndian.AppendUint32(b, clientTime)
}

// DecodeClient décode un message du client : Join, Inputs ou Ping. La taille
// est vérifiée avant toute lecture.
func DecodeClient(b []byte) (any, error) {
	if len(b) == 0 {
		return nil, malformed("message vide")
	}
	switch b[0] {
	case MsgJoin:
		// Le pseudo, puis rien ou un jeton entier : aucune autre longueur.
		if len(b) < 2 {
			return nil, malformed("Join de %d octets", len(b))
		}
		end := 2 + int(b[1])
		if tail := len(b) - end; tail != 0 && tail != TokenSize {
			return nil, malformed("Join de %d octets", len(b))
		}
		j := Join{Name: string(b[2:end])}
		if !ValidName(j.Name) {
			return nil, malformed("pseudo invalide")
		}
		copy(j.Token[:], b[end:])
		return j, nil
	case MsgInput:
		n := (len(b) - 1) / inputRecord
		if len(b) != 1+n*inputRecord || n < 1 || n > MaxInputs {
			return nil, malformed("Input de %d octets", len(b))
		}
		m := Inputs{N: n}
		for i := range n {
			r := b[1+i*inputRecord:]
			m.In[i] = game.Input{
				Seq:      binary.LittleEndian.Uint32(r),
				Buttons:  game.Buttons(r[4]),
				Angle:    binary.LittleEndian.Uint16(r[5:]),
				Weapon:   r[7],
				ViewTick: binary.LittleEndian.Uint32(r[8:]),
				ViewFrac: r[12],
			}
		}
		return m, nil
	case MsgPing:
		if len(b) != pingSize {
			return nil, malformed("Ping de %d octets", len(b))
		}
		return Ping{ClientTime: binary.LittleEndian.Uint32(b[1:])}, nil
	default:
		return nil, malformed("type client 0x%02x inconnu", b[0])
	}
}

// --- Serveur → client --------------------------------------------------------

// Welcome confirme l'entrée dans le salon, ou la reprise de la place du joueur
// (même PlayerID qu'avant la coupure).
type Welcome struct {
	PlayerID game.PlayerID
	Seed     uint32 // graine de la manche en cours (32 bits de poids faible)
	Tick     uint32
	Token    Token // jeton de reprise, à garder en mémoire par le client
}

// Pong répond à un Ping.
type Pong struct {
	ClientTime uint32
	Tick       uint32
}

// ScoreEntry est une ligne du tableau des scores.
type ScoreEntry struct {
	ID     game.PlayerID `json:"id"`
	Kills  uint16        `json:"kills"`
	Deaths uint16        `json:"deaths"`
	Name   string        `json:"name"`
}

// Score est le tableau des scores complet, envoyé à chaque changement (entrée,
// sortie, élimination, nouvelle manche). Il porte aussi les pseudos.
type Score struct {
	Entries []ScoreEntry
}

// AppendWelcome ajoute un message Welcome à b.
func AppendWelcome(b []byte, w Welcome) []byte {
	b = append(b, MsgWelcome)
	b = binary.LittleEndian.AppendUint16(b, uint16(w.PlayerID))
	b = binary.LittleEndian.AppendUint32(b, w.Seed)
	b = binary.LittleEndian.AppendUint32(b, w.Tick)
	return append(b, w.Token[:]...)
}

// AppendPong ajoute un message Pong à b.
func AppendPong(b []byte, p Pong) []byte {
	b = append(b, MsgPong)
	b = binary.LittleEndian.AppendUint32(b, p.ClientTime)
	return binary.LittleEndian.AppendUint32(b, p.Tick)
}

// AppendScore ajoute un message Score à b. Les pseudos sont ceux validés par
// ValidName : 16 octets au plus.
func AppendScore(b []byte, s Score) []byte {
	b = append(b, MsgScore, byte(len(s.Entries)))
	for _, e := range s.Entries {
		b = binary.LittleEndian.AppendUint16(b, uint16(e.ID))
		b = binary.LittleEndian.AppendUint16(b, e.Kills)
		b = binary.LittleEndian.AppendUint16(b, e.Deaths)
		b = append(b, byte(len(e.Name)))
		b = append(b, e.Name...)
	}
	return b
}

// DecodeServer décode un message du serveur : Welcome, Snapshot, Pong ou
// Score. Il sert aux bots de test ; le client a son propre décodeur.
func DecodeServer(b []byte) (any, error) {
	if len(b) == 0 {
		return nil, malformed("message vide")
	}
	r := reader{b: b, off: 1}
	var msg any
	switch b[0] {
	case MsgWelcome:
		w := Welcome{PlayerID: game.PlayerID(r.u16()), Seed: r.u32(), Tick: r.u32()}
		copy(w.Token[:], r.bytes(TokenSize))
		msg = w
	case MsgPong:
		msg = Pong{ClientTime: r.u32(), Tick: r.u32()}
	case MsgScore:
		n := int(r.u8())
		s := Score{Entries: make([]ScoreEntry, 0, n)}
		for range n {
			e := ScoreEntry{ID: game.PlayerID(r.u16()), Kills: r.u16(), Deaths: r.u16()}
			e.Name = string(r.bytes(int(r.u8())))
			s.Entries = append(s.Entries, e)
		}
		msg = s
	case MsgSnapshot:
		s, err := decodeSnapshot(&r)
		if err != nil {
			return nil, err
		}
		msg = s
	default:
		return nil, malformed("type serveur 0x%02x inconnu", b[0])
	}
	if r.err != nil {
		return nil, r.err
	}
	if r.off != len(b) {
		return nil, malformed("%d octets en trop", len(b)-r.off)
	}
	return msg, nil
}

// reader lit des entiers little-endian ; la première lecture hors limites
// est mémorisée dans err et les suivantes rendent zéro.
type reader struct {
	b   []byte
	off int
	err error
}

func (r *reader) bytes(n int) []byte {
	if r.err != nil || r.off+n > len(r.b) {
		if r.err == nil {
			r.err = malformed("message tronqué")
		}
		return nil
	}
	v := r.b[r.off : r.off+n]
	r.off += n
	return v
}

func (r *reader) u8() uint8 {
	if v := r.bytes(1); v != nil {
		return v[0]
	}
	return 0
}

func (r *reader) u16() uint16 {
	if v := r.bytes(2); v != nil {
		return binary.LittleEndian.Uint16(v)
	}
	return 0
}

func (r *reader) u32() uint32 {
	if v := r.bytes(4); v != nil {
		return binary.LittleEndian.Uint32(v)
	}
	return 0
}
