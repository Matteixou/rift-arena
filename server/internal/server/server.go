// Package server expose le jeu en HTTP : santé, création de salon, métriques
// et WebSocket. Le spec le nomme internal/net ; ce nom masquerait le paquet
// net de la bibliothèque standard.
package server

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"path"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"

	"riftarena/internal/game"
	"riftarena/internal/protocol"
	"riftarena/internal/room"
)

// Config paramètre le serveur HTTP.
type Config struct {
	Rooms *room.Manager

	// Leaderboard lit le classement global (GET /api/leaderboard). Nil : le
	// serveur tourne sans base, et ce point d'entrée répond 503.
	Leaderboard Leaderboard

	// AllowedOrigins liste les origines autorisées pour le WebSocket et les
	// appels HTTP depuis un autre domaine, sous forme de motifs d'hôte
	// (« localhost:* », « html.itch.zone ») ; un motif qui contient « :// »
	// porte aussi sur le schéma. Le domaine du serveur est toujours autorisé.
	AllowedOrigins []string

	// TrustProxy lit l'adresse du client dans X-Forwarded-For, à activer
	// seulement derrière un proxy de confiance (Render, tunnel Cloudflare).
	TrustProxy bool

	// ClientIPHeader nomme un en-tête que le proxy de confiance remplit avec
	// la seule adresse du client, en écrasant celle qu'enverrait le client
	// (True-Client-IP derrière Render, Cf-Connecting-Ip derrière un tunnel
	// Cloudflare). Il passe avant X-Forwarded-For ; absent ou invalide, on
	// revient à la règle précédente. Un en-tête que le proxy n'écrase pas
	// serait falsifiable : n'en nommer qu'un qu'il pose lui-même.
	ClientIPHeader string

	MaxConnsPerIP       int           // 3 par défaut
	MaxCreatesPerMinute int           // créations de salon par adresse, 5 par défaut
	JoinTimeout         time.Duration // délai pour envoyer Join, 5 s par défaut
	WriteTimeout        time.Duration // délai d'écriture d'un message, 5 s par défaut

	// Une connexion muette (réseau coupé sans fermeture) est repérée par un
	// ping WebSocket toutes les PingInterval (2 s par défaut) : sans pong
	// sous PingTimeout (3 s par défaut), elle est abandonnée et le joueur
	// garde sa place pendant le délai de reprise du salon. Le navigateur
	// répond seul aux pings, même dans un onglet en arrière-plan.
	PingInterval time.Duration
	PingTimeout  time.Duration

	Logger *slog.Logger
	Now    func() time.Time // horloge du limiteur et du classement, injectable pour les tests
}

type handler struct {
	cfg     Config
	conns   connLimiter
	creates rateLimiter
	board   boardCache

	missingIPHeader sync.Once // signale une seule fois un ClientIPHeader absent
}

// New rend le gestionnaire HTTP du serveur de jeu.
func New(cfg Config) http.Handler {
	cfg.MaxConnsPerIP = cmp.Or(cfg.MaxConnsPerIP, 3)
	cfg.MaxCreatesPerMinute = cmp.Or(cfg.MaxCreatesPerMinute, 5)
	cfg.JoinTimeout = cmp.Or(cfg.JoinTimeout, 5*time.Second)
	cfg.WriteTimeout = cmp.Or(cfg.WriteTimeout, 5*time.Second)
	cfg.PingInterval = cmp.Or(cfg.PingInterval, 2*time.Second)
	cfg.PingTimeout = cmp.Or(cfg.PingTimeout, 3*time.Second)
	if cfg.Logger == nil {
		cfg.Logger = slog.Default()
	}
	if cfg.Now == nil {
		cfg.Now = time.Now
	}
	h := &handler{
		cfg:     cfg,
		conns:   connLimiter{max: cfg.MaxConnsPerIP, n: map[string]int{}},
		creates: rateLimiter{max: cfg.MaxCreatesPerMinute, window: time.Minute, hits: map[string][]time.Time{}},
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", h.healthz)
	mux.HandleFunc("POST /api/rooms", h.createRoom)
	mux.HandleFunc("GET /api/leaderboard", h.leaderboard)
	mux.HandleFunc("GET /debug/metrics", h.metrics)
	mux.HandleFunc("GET /ws", h.serveWS)
	return h.cors(mux)
}

// cors autorise les origines de la liste à lire les réponses HTTP (le client
// est servi par itch.io, le serveur par Render).
func (h *handler) cors(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if origin := r.Header.Get("Origin"); origin != "" && h.originAllowed(origin) {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Add("Vary", "Origin")
			if r.Method == http.MethodOptions {
				w.Header().Set("Access-Control-Allow-Methods", "GET, POST")
				w.WriteHeader(http.StatusNoContent)
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

// originAllowed applique les mêmes règles que github.com/coder/websocket.
func (h *handler) originAllowed(origin string) bool {
	u, err := url.Parse(origin)
	if err != nil || u.Host == "" {
		return false
	}
	for _, pattern := range h.cfg.AllowedOrigins {
		target := u.Host
		if strings.Contains(pattern, "://") {
			target = u.Scheme + "://" + u.Host
		}
		if ok, _ := path.Match(strings.ToLower(pattern), strings.ToLower(target)); ok {
			return true
		}
	}
	return false
}

func (h *handler) healthz(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write([]byte("ok\n"))
}

func (h *handler) createRoom(w http.ResponseWriter, r *http.Request) {
	if !h.creates.allow(h.clientIP(r), h.cfg.Now()) {
		w.Header().Set("Retry-After", "60")
		http.Error(w, "trop de salons créés, réessaie dans une minute", http.StatusTooManyRequests)
		return
	}
	rm, err := h.cfg.Rooms.Create()
	if err != nil {
		http.Error(w, "serveur complet, réessaie plus tard", http.StatusServiceUnavailable)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]string{"code": rm.Code()})
}

func (h *handler) metrics(w http.ResponseWriter, _ *http.Request) {
	var mem runtime.MemStats
	runtime.ReadMemStats(&mem)
	writeJSON(w, http.StatusOK, struct {
		room.ManagerStats
		HeapBytes  uint64 `json:"heapBytes"`
		SysBytes   uint64 `json:"sysBytes"`
		Goroutines int    `json:"goroutines"`
	}{h.cfg.Rooms.Stats(), mem.HeapAlloc, mem.Sys, runtime.NumGoroutine()})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// serveWS fait le lien entre une connexion et un salon. Tout refus passe par
// une fermeture WebSocket avec un code 4xxx, que le navigateur sait lire.
func (h *handler) serveWS(w http.ResponseWriter, r *http.Request) {
	ip := h.clientIP(r)
	c, err := websocket.Accept(w, r, &websocket.AcceptOptions{OriginPatterns: h.cfg.AllowedOrigins})
	if err != nil {
		return // Accept a déjà répondu (origine refusée, requête invalide)
	}
	defer c.CloseNow()
	c.SetReadLimit(64) // le plus gros message client (Join avec jeton) fait 34 octets

	if !h.conns.acquire(ip) {
		c.Close(protocol.CloseTooMany, "trop de connexions depuis cette adresse")
		return
	}
	defer h.conns.release(ip)

	rm, ok := h.cfg.Rooms.Get(r.URL.Query().Get("room"))
	if !ok {
		c.Close(protocol.CloseRoomUnknown, "salon introuvable")
		return
	}

	ctx := r.Context()
	join, ok := h.readJoin(ctx, c)
	if !ok {
		return
	}
	s, err := rm.Rejoin(ctx, join.Name, join.Token)
	switch {
	case errors.Is(err, room.ErrFull):
		c.Close(protocol.CloseRoomFull, "salon plein")
		return
	case errors.Is(err, room.ErrBadName):
		c.Close(protocol.CloseBadName, "pseudo refusé")
		return
	case err != nil:
		c.Close(protocol.CloseRoomUnknown, "salon fermé")
		return
	}

	stop := make(chan struct{})
	var wg sync.WaitGroup
	wg.Go(func() { h.writeLoop(ctx, c, s, stop) })
	wg.Go(func() { h.pingLoop(ctx, c, stop) })
	lost := h.readLoop(ctx, c, s)
	// L'écriture s'arrête avant que le salon ne ferme la session : elle ne
	// tente pas de fermeture polie sur une connexion morte.
	close(stop)
	wg.Wait()
	if lost {
		s.Detach()
	} else {
		s.Leave()
	}
}

// readJoin lit le premier message, qui doit être Join. En cas de refus, la
// connexion est déjà fermée et ok vaut false.
func (h *handler) readJoin(ctx context.Context, c *websocket.Conn) (join protocol.Join, ok bool) {
	// Un contexte expiré ferme la connexion sans code : le délai passe donc par
	// une fermeture explicite, concurrente de la lecture.
	timer := time.AfterFunc(h.cfg.JoinTimeout, func() {
		c.Close(protocol.CloseJoinTimeout, "pseudo attendu")
	})
	typ, data, err := c.Read(ctx)
	if !timer.Stop() || err != nil {
		return join, false
	}
	if typ != websocket.MessageBinary {
		c.Close(protocol.CloseBadPacket, "message binaire attendu")
		return join, false
	}
	msg, err := protocol.DecodeClient(data)
	if join, ok = msg.(protocol.Join); err != nil || !ok {
		c.Close(protocol.CloseBadPacket, "message Join attendu")
		return join, false
	}
	return join, true
}

// readLoop transmet les messages du client au salon jusqu'à la déconnexion.
// Tout paquet invalide ferme la connexion. Elle rend true si la connexion a
// été perdue sans au revoir du client (réseau coupé, pas de pong, client qui
// abandonne une connexion muette) : le joueur garde alors sa place. Un départ
// net (fermeture 1000 ou 1001, onglet fermé) ou un paquet invalide la libère.
func (h *handler) readLoop(ctx context.Context, c *websocket.Conn, s *room.Session) (lost bool) {
	for {
		typ, data, err := c.Read(ctx)
		if err != nil {
			st := websocket.CloseStatus(err)
			return st != websocket.StatusNormalClosure && st != websocket.StatusGoingAway
		}
		if typ != websocket.MessageBinary {
			c.Close(protocol.CloseBadPacket, "message binaire attendu")
			return false
		}
		msg, err := protocol.DecodeClient(data)
		if err != nil {
			c.Close(protocol.CloseBadPacket, "paquet invalide")
			return false
		}
		switch m := msg.(type) {
		case game.Input:
			s.Input(m)
		case protocol.Ping:
			s.Ping(m.ClientTime)
		default: // un second Join
			c.Close(protocol.CloseBadPacket, "paquet inattendu")
			return false
		}
	}
}

// pingLoop vérifie que le client répond : une connexion sans pong est fermée
// net, ce qui fait sortir readLoop comme pour une coupure.
func (h *handler) pingLoop(ctx context.Context, c *websocket.Conn, stop <-chan struct{}) {
	t := time.NewTicker(h.cfg.PingInterval)
	defer t.Stop()
	for {
		select {
		case <-t.C:
			pctx, cancel := context.WithTimeout(ctx, h.cfg.PingTimeout)
			err := c.Ping(pctx)
			cancel()
			if err != nil {
				c.CloseNow()
				return
			}
		case <-stop:
			return
		}
	}
}

// writeLoop envoie les messages du salon au client, puis la fermeture que le
// salon a décidée (salon arrêté, joueur trop lent, inputs en rafale).
func (h *handler) writeLoop(ctx context.Context, c *websocket.Conn, s *room.Session, stop <-chan struct{}) {
	for {
		select {
		case b := <-s.Out():
			wctx, cancel := context.WithTimeout(ctx, h.cfg.WriteTimeout)
			err := c.Write(wctx, websocket.MessageBinary, b)
			cancel()
			if err != nil {
				c.CloseNow()
				return
			}
		case <-s.Done():
			code, reason := s.CloseStatus()
			c.Close(websocket.StatusCode(code), reason)
			return
		case <-stop:
			return
		}
	}
}

// clientIP rend l'adresse du client, sans la conserver au-delà des limites en
// mémoire (aucune adresse n'est écrite en base ni dans les journaux).
func (h *handler) clientIP(r *http.Request) string {
	if name := h.cfg.ClientIPHeader; name != "" {
		v := strings.TrimSpace(r.Header.Get(name))
		if net.ParseIP(v) != nil {
			return v
		}
		// Nom de l'en-tête seulement : jamais d'adresse dans les journaux.
		h.missingIPHeader.Do(func() {
			h.cfg.Logger.Warn("en-tête d'adresse client absent ou invalide, repli sur la règle précédente", "en-tête", name)
		})
	}
	if h.cfg.TrustProxy {
		// Le proxy de confiance ajoute l'adresse qu'il voit en dernier : les
		// entrées précédentes viennent du client et peuvent être falsifiées.
		parts := strings.Split(r.Header.Get("X-Forwarded-For"), ",")
		if ip := strings.TrimSpace(parts[len(parts)-1]); ip != "" {
			return ip
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// connLimiter compte les connexions ouvertes par adresse.
type connLimiter struct {
	mu  sync.Mutex
	max int
	n   map[string]int
}

func (l *connLimiter) acquire(ip string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.n[ip] >= l.max {
		return false
	}
	l.n[ip]++
	return true
}

func (l *connLimiter) release(ip string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.n[ip]--; l.n[ip] <= 0 {
		delete(l.n, ip)
	}
}

// rateLimiter autorise au plus max actions par adresse sur une fenêtre
// glissante. Les adresses inactives sont oubliées.
type rateLimiter struct {
	mu     sync.Mutex
	max    int
	window time.Duration
	hits   map[string][]time.Time
	calls  int
}

func (l *rateLimiter) allow(ip string, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.calls++; l.calls%256 == 0 {
		for k, times := range l.hits {
			if now.Sub(times[len(times)-1]) >= l.window {
				delete(l.hits, k)
			}
		}
	}
	times := l.hits[ip]
	for len(times) > 0 && now.Sub(times[0]) >= l.window {
		times = times[1:]
	}
	if len(times) >= l.max {
		l.hits[ip] = times
		return false
	}
	l.hits[ip] = append(times, now)
	return true
}
