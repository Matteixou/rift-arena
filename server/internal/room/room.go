// Package room fait vivre un salon : une goroutine possède le monde et le fait
// avancer à tick fixe. Les connexions lui parlent par un canal : il n'y a aucun
// mutex sur l'état du jeu.
package room

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"errors"
	"log/slog"
	"math"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"riftarena/internal/game"
	"riftarena/internal/protocol"
	"riftarena/internal/replay"
)

// Erreurs rendues par Join.
var (
	ErrFull    = errors.New("room: salon plein")
	ErrBadName = errors.New("room: pseudo refusé")
	ErrClosed  = errors.New("room: salon fermé")
)

const (
	// outQueueSize borne les messages en attente d'envoi vers un joueur. Les
	// snapshots ne sont mis en file que si elle est à moitié vide ; un message
	// fiable (Welcome, Score) qui ne rentre plus fait déconnecter le joueur.
	outQueueSize = 64

	// inputQueueSize borne les inputs en attente d'un joueur : 30 inputs, soit
	// 500 ms d'avance. Au-delà, les inputs reçus sont ignorés.
	inputQueueSize = 30

	// maxCredits plafonne le rattrapage : un joueur reçoit InputsPerTick crédits
	// par tick et dépense un crédit par input appliqué. Après un trou dans son
	// flux (retransmission TCP, gigue), il rattrape jusqu'à maxCredits inputs
	// d'un coup, mais sa vitesse moyenne reste celle d'un client honnête. Le
	// plafond couvre un blocage de 333 ms : en dessous, l'arriéré se résorbe
	// au tick suivant au lieu d'ajouter un retard permanent.
	maxCredits = 20

	// floodDuration est la durée de débordement continu qui fait déconnecter.
	floodDuration = 5 * time.Second

	defaultIdleTimeout    = 5 * time.Minute
	defaultReconnectGrace = 15 * time.Second
	inboxSize             = 256
)

// Config paramètre un salon.
type Config struct {
	Code        string
	Rules       *game.Rules
	Map         *game.Map
	Seed        uint64
	MaxPlayers  int
	IdleTimeout time.Duration // fermeture après ce temps sans joueur (5 min par défaut)

	// ReconnectGrace est le temps pendant lequel un joueur coupé garde sa
	// place (15 s par défaut) : son personnage reste dans le monde, immobile,
	// et il le reprend en revenant avec son jeton. Le délai court à partir du
	// moment où le serveur constate la coupure : une coupure de moins de 10 s
	// (cahier des charges, US-08) laisse au client le temps de la constater
	// puis de revenir (calcul dans client/src/online/reconnect.ts).
	ReconnectGrace time.Duration

	Logger *slog.Logger

	// OnRoundEnd reçoit chaque manche terminée avec au moins un joueur, pour
	// le classement. Il est appelé par la goroutine du salon : il ne doit
	// jamais bloquer (store.Writer.Submit met en file et rend la main).
	OnRoundEnd func(Result)

	// Recorder garde de quoi rejouer les manches du salon (US-13). Facultatif :
	// nil n'enregistre rien. Le salon le ferme en s'arrêtant.
	Recorder *replay.Recorder
}

// Result est une manche terminée.
type Result struct {
	Room      string
	Map       string
	Round     uint32
	Seed      uint64
	StartedAt time.Time
	EndedAt   time.Time
	Scores    []game.Score // classement final, à ne pas modifier
}

// Room est un salon. Seule la goroutine de Run touche au monde et aux joueurs ;
// les autres méthodes passent par la boîte de réception.
type Room struct {
	cfg   Config
	world *game.World
	inbox chan any
	done  chan struct{}
	log   *slog.Logger

	// État possédé par la goroutine du salon.
	members    map[game.PlayerID]*member
	order      []game.PlayerID // identifiants triés : ordre d'application des inputs
	nextID     game.PlayerID
	emptyTicks int
	idleTicks  int
	graceTicks int
	floodTicks int
	kicks      []kick
	expired    []*member // places libérées à la fin du délai de reprise
	scoreDirty bool
	roundStart time.Time // heure de début de la manche en cours

	// Mesures, lues par d'autres goroutines.
	players  atomic.Int32
	lastTick atomic.Int64 // durée du dernier tick, en nanosecondes
	maxTick  atomic.Int64
	bytesOut atomic.Uint64
}

type member struct {
	s           *Session
	token       protocol.Token // jeton de reprise, jamais journalisé
	detached    bool           // coupé : place gardée jusqu'à la fin du délai
	graceLeft   int            // ticks restants avant de libérer la place
	queue       []game.Input
	lastRecv    uint32 // dernier numéro accepté dans la file
	lastApplied uint32 // dernier numéro appliqué au monde
	credits     int
	overflow    bool // un input a été ignoré depuis le dernier tick
	floodTicks  int  // ticks consécutifs avec débordement
}

type kick struct {
	s      *Session
	code   int
	reason string
}

type (
	joinReq struct {
		name  string
		token protocol.Token
		reply chan joinResult
	}
	joinResult struct {
		s   *Session
		err error
	}
	inputMsg struct {
		s     *Session
		batch protocol.Inputs
	}
	pingMsg struct {
		s *Session
		t uint32
	}
	leaveMsg  struct{ s *Session }
	detachMsg struct{ s *Session }
)

// New crée un salon, sans le démarrer : voir Run.
func New(cfg Config) *Room {
	if cfg.Rules == nil || cfg.Map == nil || cfg.MaxPlayers <= 0 {
		panic("room: configuration incomplète")
	}
	if cfg.IdleTimeout <= 0 {
		cfg.IdleTimeout = defaultIdleTimeout
	}
	if cfg.ReconnectGrace <= 0 {
		cfg.ReconnectGrace = defaultReconnectGrace
	}
	if cfg.Logger == nil {
		cfg.Logger = slog.Default()
	}
	tickRate := float64(cfg.Rules.TickRate)
	return &Room{
		cfg:        cfg,
		world:      game.NewWorld(game.Config{Seed: cfg.Seed, Map: cfg.Map, Rules: cfg.Rules}),
		inbox:      make(chan any, inboxSize),
		done:       make(chan struct{}),
		log:        cfg.Logger.With("salon", cfg.Code),
		members:    map[game.PlayerID]*member{},
		nextID:     1,
		idleTicks:  max(1, int(math.Ceil(cfg.IdleTimeout.Seconds()*tickRate))),
		graceTicks: max(1, int(math.Ceil(cfg.ReconnectGrace.Seconds()*tickRate))),
		floodTicks: int(floodDuration.Seconds() * tickRate),
		roundStart: time.Now(), // le monde démarre sa première manche tout de suite
	}
}

// Code rend le code du salon.
func (r *Room) Code() string { return r.cfg.Code }

// Done est fermé quand le salon s'arrête.
func (r *Room) Done() <-chan struct{} { return r.done }

// Run fait tourner le salon jusqu'à l'annulation de ctx ou jusqu'à ce qu'il
// reste vide pendant IdleTimeout.
func (r *Room) Run(ctx context.Context) {
	defer close(r.done)
	defer r.closeRecorder()
	ticker := time.NewTicker(time.Second / time.Duration(r.cfg.Rules.TickRate))
	defer ticker.Stop()
	r.log.Info("salon ouvert")
	for {
		select {
		case <-ctx.Done():
			r.shutdown()
			r.log.Info("salon fermé : arrêt du serveur")
			return
		case m := <-r.inbox:
			r.handle(m)
		case <-ticker.C:
			if !r.tick() {
				r.log.Info("salon fermé : vide trop longtemps")
				return
			}
		}
	}
}

// Join fait entrer un joueur. Le pseudo doit respecter protocol.ValidName et
// ne contenir aucun mot interdit ; un suffixe numérique départage les doublons.
func (r *Room) Join(ctx context.Context, name string) (*Session, error) {
	return r.Rejoin(ctx, name, protocol.Token{})
}

// Rejoin rend au joueur sa place si le jeton est celui d'un joueur du salon,
// coupé ou non : même identifiant, même personnage, même score. Une connexion
// encore ouverte avec ce jeton est fermée (CloseReplaced). Sinon, jeton nul,
// inconnu ou expiré, c'est une entrée normale, comme Join.
func (r *Room) Rejoin(ctx context.Context, name string, token protocol.Token) (*Session, error) {
	req := joinReq{name: name, token: token, reply: make(chan joinResult, 1)}
	select {
	case r.inbox <- req:
	case <-r.done:
		return nil, ErrClosed
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	select {
	case res := <-req.reply:
		return res.s, res.err
	case <-r.done:
		select {
		case res := <-req.reply:
			return res.s, res.err
		default:
			return nil, ErrClosed
		}
	}
}

// Stats décrit l'activité du salon.
type Stats struct {
	Players  int
	LastTick time.Duration
	MaxTick  time.Duration
	BytesOut uint64
}

// Stats rend les mesures du salon ; elle peut être appelée de n'importe où.
func (r *Room) Stats() Stats {
	return Stats{
		Players:  int(r.players.Load()),
		LastTick: time.Duration(r.lastTick.Load()),
		MaxTick:  time.Duration(r.maxTick.Load()),
		BytesOut: r.bytesOut.Load(),
	}
}

func (r *Room) handle(m any) {
	switch m := m.(type) {
	case joinReq:
		if mb := r.byToken(m.token); mb != nil {
			m.reply <- joinResult{r.resume(mb), nil}
			break
		}
		s, err := r.join(m.name)
		m.reply <- joinResult{s, err}
	case inputMsg:
		for _, in := range m.batch.List() {
			r.input(m.s, in)
		}
	case pingMsg:
		if mb := r.member(m.s); mb != nil {
			r.sendDroppable(mb, protocol.AppendPong(nil, protocol.Pong{ClientTime: m.t, Tick: r.world.Tick()}))
		}
	case leaveMsg:
		r.kicks = append(r.kicks, kick{m.s, protocol.CloseNormal, ""})
	case detachMsg:
		r.detach(m.s)
	}
	r.flush()
}

// member rend la place que tient la session, ou nil si elle ne la tient plus
// (joueur sorti, coupé, ou place reprise par une autre connexion) : ses
// messages tardifs sont alors ignorés.
func (r *Room) member(s *Session) *member {
	if mb := r.members[s.ID]; mb != nil && mb.s == s && !mb.detached {
		return mb
	}
	return nil
}

// byToken rend la place qui porte ce jeton, ou nil. La comparaison se fait en
// temps constant.
func (r *Room) byToken(t protocol.Token) *member {
	if t.IsZero() {
		return nil
	}
	for _, mb := range r.members {
		if subtle.ConstantTimeCompare(mb.token[:], t[:]) == 1 {
			return mb
		}
	}
	return nil
}

// detach garde la place d'un joueur dont la connexion s'est coupée : son
// personnage reste dans le monde, sans input, jusqu'à son retour ou la fin du
// délai de reprise.
func (r *Room) detach(s *Session) {
	mb := r.member(s)
	if mb == nil {
		return
	}
	mb.detached = true
	mb.graceLeft = r.graceTicks
	mb.queue = mb.queue[:0]
	s.close(protocol.CloseGoingAway, "connexion coupée")
	r.log.Info("joueur coupé, place gardée", "id", s.ID, "délai", r.cfg.ReconnectGrace)
}

// resume rend sa place au joueur sur une nouvelle connexion. Seul le transport
// change : personnage, vie, munitions et score restent ceux du monde. Les
// numéros d'input repartent de zéro avec la nouvelle connexion.
func (r *Room) resume(mb *member) *Session {
	old := mb.s
	if !mb.detached {
		old.close(protocol.CloseReplaced, "partie reprise par une autre connexion")
	}
	s := &Session{ID: old.ID, Name: old.Name, Resumed: true, room: r, out: make(chan []byte, outQueueSize), done: make(chan struct{})}
	mb.s = s
	mb.detached = false
	mb.graceLeft = 0
	// Nouvelle connexion, numéros d'input repartis de zéro. Les crédits aussi :
	// reprendre sa place ne donne aucun input d'avance. Le compte des ticks de
	// rafale, lui, continue : se reconnecter en boucle n'efface pas un flood.
	mb.queue = mb.queue[:0]
	mb.lastRecv, mb.lastApplied = 0, 0
	mb.credits = 0
	mb.overflow = false
	r.sendReliable(mb, protocol.AppendWelcome(nil, protocol.Welcome{
		PlayerID: s.ID,
		Seed:     uint32(r.world.RoundSeed()),
		Tick:     r.world.Tick(),
		Token:    mb.token,
	}))
	r.scoreDirty = true
	r.log.Info("joueur revenu", "id", s.ID)
	return s
}

// newToken tire un jeton de reprise au hasard, jamais nul.
func newToken() protocol.Token {
	var t protocol.Token
	for t.IsZero() {
		_, _ = rand.Read(t[:]) // ne rend jamais d'erreur (Go 1.24 et plus)
	}
	return t
}

func (r *Room) join(name string) (*Session, error) {
	if !protocol.ValidName(name) || !nameAllowed(name) {
		return nil, ErrBadName
	}
	if len(r.members) >= r.cfg.MaxPlayers {
		return nil, ErrFull
	}
	id := r.allocID()
	name = r.uniqueName(name)
	if err := r.world.AddPlayer(id, name); err != nil {
		return nil, err // impossible : allocID rend un identifiant libre
	}
	r.cfg.Recorder.Join(id, name)
	s := &Session{ID: id, Name: name, room: r, out: make(chan []byte, outQueueSize), done: make(chan struct{})}
	mb := &member{s: s, token: newToken(), queue: make([]game.Input, 0, inputQueueSize)}
	r.members[id] = mb
	i, _ := slices.BinarySearch(r.order, id)
	r.order = slices.Insert(r.order, i, id)
	r.players.Store(int32(len(r.members)))
	r.sendReliable(mb, protocol.AppendWelcome(nil, protocol.Welcome{
		PlayerID: id,
		Seed:     uint32(r.world.RoundSeed()),
		Tick:     r.world.Tick(),
		Token:    mb.token,
	}))
	r.scoreDirty = true
	r.log.Info("joueur entré", "id", id, "joueurs", len(r.members))
	return s, nil
}

func (r *Room) allocID() game.PlayerID {
	for {
		id := r.nextID
		r.nextID++
		if id != 0 && r.members[id] == nil {
			return id
		}
	}
}

func (r *Room) uniqueName(base string) string {
	taken := func(name string) bool {
		for _, mb := range r.members {
			if strings.EqualFold(mb.s.Name, name) {
				return true
			}
		}
		return false
	}
	if !taken(base) {
		return base
	}
	for n := 2; ; n++ {
		suffix := strconv.Itoa(n)
		name := base[:min(len(base), protocol.MaxNameLen-len(suffix))] + suffix
		if !taken(name) {
			return name
		}
	}
}

func (r *Room) input(s *Session, in game.Input) {
	mb := r.member(s)
	if mb == nil || in.Seq <= mb.lastRecv {
		return // numéro déjà vu : rejeté
	}
	if len(mb.queue) >= inputQueueSize {
		mb.overflow = true
		return
	}
	mb.lastRecv = in.Seq
	mb.queue = append(mb.queue, in)
}

// tick avance le salon d'un pas. Il rend false quand le salon doit fermer.
func (r *Room) tick() bool {
	start := time.Now()
	rules := r.cfg.Rules
	// 1. Les inputs en attente, joueur par joueur dans l'ordre des identifiants
	// (une map Go se parcourt dans un ordre aléatoire), puis par numéro.
	for _, id := range r.order {
		mb := r.members[id]
		if mb.detached {
			// Place gardée sans connexion : aucun input, et un compte à rebours.
			if mb.graceLeft--; mb.graceLeft <= 0 {
				r.expired = append(r.expired, mb)
			}
			continue
		}
		mb.credits = min(mb.credits+rules.InputsPerTick(), maxCredits)
		n := min(len(mb.queue), mb.credits)
		for _, in := range mb.queue[:n] {
			r.world.ApplyInput(id, in)
			r.cfg.Recorder.Input(id, in)
			mb.lastApplied = in.Seq
		}
		mb.credits -= n
		mb.queue = append(mb.queue[:0], mb.queue[n:]...)
		if mb.overflow {
			mb.floodTicks++
		} else {
			mb.floodTicks = 0
		}
		mb.overflow = false
		if mb.floodTicks >= r.floodTicks {
			r.kicks = append(r.kicks, kick{mb.s, protocol.CloseFlood, "inputs en rafale"})
		}
	}
	for _, mb := range r.expired {
		r.removeMember(mb, protocol.CloseGoingAway, "pas revenu à temps")
	}
	r.expired = r.expired[:0]
	// 2. La simulation pure.
	r.world.Step(1 / float64(rules.TickRate))
	r.cfg.Recorder.Step()
	events := r.world.DrainEvents()
	// 3. Un snapshot par joueur, avec son dernier input appliqué.
	r.broadcastSnapshot(events)
	for _, e := range events {
		switch e.Kind {
		case game.EventRoundEnd:
			r.cfg.Recorder.Check(r.world)
			r.roundEnded(start)
		case game.EventKill:
			r.scoreDirty = true
		case game.EventRoundStart:
			r.scoreDirty = true
			r.roundStart = start
		}
	}
	r.flush()

	d := int64(time.Since(start))
	r.lastTick.Store(d)
	if d > r.maxTick.Load() {
		r.maxTick.Store(d)
	}
	if len(r.members) > 0 {
		r.emptyTicks = 0
		return true
	}
	r.emptyTicks++
	return r.emptyTicks < r.idleTicks
}

// roundEnded transmet la manche qui vient de finir, si elle avait des joueurs.
func (r *Room) roundEnded(now time.Time) {
	res := r.world.LastRound()
	if r.cfg.OnRoundEnd == nil || len(res.Scores) == 0 {
		return
	}
	r.cfg.OnRoundEnd(Result{
		Room:      r.cfg.Code,
		Map:       r.cfg.Map.ID,
		Round:     res.Round,
		Seed:      res.Seed,
		StartedAt: r.roundStart,
		EndedAt:   now,
		Scores:    res.Scores,
	})
}

func (r *Room) broadcastSnapshot(events []game.Event) {
	if len(r.members) == 0 {
		return
	}
	snap := protocol.BuildSnapshot(r.world, events)
	for _, id := range r.order {
		mb := r.members[id]
		if mb.detached {
			continue
		}
		snap.LastSeq = mb.lastApplied
		snap.Ammo = 0
		if p, ok := r.world.Player(id); ok {
			snap.Ammo = uint8(min(p.Ammo[p.Weapon], math.MaxUint8))
		}
		r.sendDroppable(mb, protocol.AppendSnapshot(make([]byte, 0, protocol.SnapshotSize(&snap)), &snap))
	}
}

func (r *Room) broadcastScore() {
	if len(r.members) == 0 {
		return
	}
	board := r.world.Scoreboard()
	score := protocol.Score{Entries: make([]protocol.ScoreEntry, len(board))}
	for i, e := range board {
		score.Entries[i] = protocol.ScoreEntry{
			ID:     e.ID,
			Kills:  uint16(min(e.Kills, math.MaxUint16)),
			Deaths: uint16(min(e.Deaths, math.MaxUint16)),
			Name:   e.Name,
		}
	}
	b := protocol.AppendScore(nil, score)
	for _, id := range r.order {
		if mb := r.members[id]; !mb.detached {
			r.sendReliable(mb, b)
		}
	}
}

// sendDroppable met en file un message qu'on peut perdre sans dommage
// (snapshot, pong) : le suivant le remplace.
func (r *Room) sendDroppable(mb *member, b []byte) {
	if len(mb.s.out) < cap(mb.s.out)/2 {
		mb.s.out <- b
		r.bytesOut.Add(uint64(len(b)))
	}
}

// sendReliable met en file un message qui doit arriver. Un joueur dont la
// file est pleine ne lit plus : il est déconnecté.
func (r *Room) sendReliable(mb *member, b []byte) {
	select {
	case mb.s.out <- b:
		r.bytesOut.Add(uint64(len(b)))
	default:
		r.kicks = append(r.kicks, kick{mb.s, protocol.CloseTooSlow, "connexion trop lente"})
	}
}

// flush applique les départs en attente et diffuse le tableau des scores s'il
// a changé. Une diffusion peut elle-même déconnecter un joueur trop lent.
func (r *Room) flush() {
	for len(r.kicks) > 0 || r.scoreDirty {
		kicks := r.kicks
		r.kicks = nil
		for _, k := range kicks {
			r.remove(k)
		}
		if r.scoreDirty {
			r.scoreDirty = false
			r.broadcastScore()
		}
	}
}

func (r *Room) remove(k kick) {
	if mb := r.member(k.s); mb != nil {
		r.removeMember(mb, k.code, k.reason)
	}
}

// removeMember libère la place : le personnage quitte le monde et le jeton
// ne vaut plus rien.
func (r *Room) removeMember(mb *member, code int, reason string) {
	if r.members[mb.s.ID] != mb {
		return
	}
	r.world.RemovePlayer(mb.s.ID)
	r.cfg.Recorder.Leave(mb.s.ID)
	delete(r.members, mb.s.ID)
	if i, ok := slices.BinarySearch(r.order, mb.s.ID); ok {
		r.order = slices.Delete(r.order, i, i+1)
	}
	r.players.Store(int32(len(r.members)))
	mb.s.close(code, reason)
	r.scoreDirty = true
	r.log.Info("joueur sorti", "id", mb.s.ID, "code", code, "raison", reason, "joueurs", len(r.members))
}

// closeRecorder termine l'enregistrement par une dernière empreinte.
func (r *Room) closeRecorder() {
	r.cfg.Recorder.Check(r.world)
	if err := r.cfg.Recorder.Close(); err != nil {
		r.log.Warn("enregistrement incomplet", "err", err)
	}
}

func (r *Room) shutdown() {
	for _, mb := range r.members {
		mb.s.close(protocol.CloseGoingAway, "serveur arrêté")
	}
}

// Session est la place d'un joueur dans un salon, vue par sa connexion.
type Session struct {
	ID      game.PlayerID
	Name    string // pseudo retenu, suffixe compris
	Resumed bool   // place reprise après une coupure, avec le jeton

	room   *Room
	out    chan []byte
	done   chan struct{}
	once   sync.Once
	code   int
	reason string
}

// Out rend les messages binaires à envoyer au joueur, dans l'ordre.
func (s *Session) Out() <-chan []byte { return s.out }

// Done est fermé quand le salon a retiré le joueur.
func (s *Session) Done() <-chan struct{} { return s.done }

// CloseStatus rend le code et la raison de fermeture à transmettre au client.
// Elle attend que Done soit fermé.
func (s *Session) CloseStatus() (int, string) {
	<-s.done
	return s.code, s.reason
}

// Input transmet au salon les inputs d'un message (un ou deux).
func (s *Session) Input(m protocol.Inputs) { s.send(inputMsg{s, m}) }

// Ping demande un Pong au salon.
func (s *Session) Ping(clientTime uint32) { s.send(pingMsg{s, clientTime}) }

// Leave retire le joueur du salon.
func (s *Session) Leave() { s.send(leaveMsg{s}) }

// Detach signale une connexion coupée sans au revoir : le salon garde la
// place du joueur pendant le délai de reprise.
func (s *Session) Detach() { s.send(detachMsg{s}) }

func (s *Session) send(m any) {
	select {
	case <-s.done:
		return
	default:
	}
	select {
	case s.room.inbox <- m:
	case <-s.room.done:
	case <-s.done:
	}
}

func (s *Session) close(code int, reason string) {
	s.once.Do(func() {
		s.code, s.reason = code, reason
		close(s.done)
	})
}
