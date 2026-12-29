package server

import (
	"context"
	"io"
	"net/http"
	"regexp"
	"sync"
	"time"
	"unicode/utf8"

	p "devora.local/compute/internal/protocol"
	"devora.local/compute/internal/runtime"
	"github.com/gorilla/websocket"
)

type terminals struct {
	mu    sync.Mutex
	items map[string]*session
}

type session struct {
	terminal runtime.Terminal
	output   chan event
	attached bool
}
type event struct {
	Type string `json:"type"`
	Data string `json:"data,omitempty"`
	Code *int   `json:"code,omitempty"`
}

var sessionID = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,64}$`)

// Reserve a slot before asking Docker for a shell. Only one socket may own
// input at a time. A disconnected client can reattach to its existing PTY.
func (t *terminals) claim(key, workspace string) (*session, bool) {
	t.mu.Lock()
	defer t.mu.Unlock()
	s := t.items[key]
	if s != nil {
		if s.attached {
			return nil, false
		}
		s.attached = true
		return s, false
	}
	count := 0
	for k := range t.items {
		if len(k) > len(workspace) && k[:len(workspace)+1] == workspace+"/" {
			count++
		}
	}
	if count >= 4 || len(t.items) >= 32 {
		return nil, false
	}
	s = &session{attached: true, output: make(chan event, 32)}
	t.items[key] = s
	return s, true
}

func (t *terminals) release(key string, s *session) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.items[key] == s {
		s.attached = false
	}
}

func (t *terminals) remove(key string, s *session) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.items[key] == s {
		delete(t.items, key)
	}
}

func (s *session) pump() {
	defer close(s.output)
	defer s.terminal.Close()
	// Bound reconnect time by the shell lifetime, and bound each buffered
	// session to 32 chunks. Backpressure propagates to the PTY.
	deadline := time.Now().Add(2 * time.Hour)
	s.terminal.SetReadDeadline(deadline)
	timer := time.NewTimer(time.Until(deadline))
	defer timer.Stop()
	buf := make([]byte, 4096)
	tail := 0
	for {
		n, err := s.terminal.Read(buf[tail:])
		end := tail + n
		cut := end
		if err == nil {
			for i := end - 1; i >= 0 && i >= end-utf8.UTFMax; i-- {
				if utf8.RuneStart(buf[i]) {
					if !utf8.FullRune(buf[i:end]) {
						cut = i
					}
					break
				}
			}
		}
		if cut > 0 {
			select {
			case s.output <- event{Type: "output", Data: string(buf[:cut])}:
			case <-timer.C:
				return
			}
		}
		tail = copy(buf, buf[cut:end])
		if err != nil {
			ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			code := s.terminal.ExitStatus(ctx)
			cancel()
			select {
			case s.output <- event{Type: "exit", Code: &code}:
			case <-timer.C:
			}
			return
		}
	}
}

func (n *node) terminal(w http.ResponseWriter, r *http.Request) {
	id, sid := r.PathValue("id"), r.URL.Query().Get("session")
	if !sessionID.MatchString(id) || !sessionID.MatchString(sid) || !websocket.IsWebSocketUpgrade(r) || r.Header.Get("Origin") != "" {
		bad(w)
		return
	}
	key := id + "/" + sid
	s, fresh := n.sessions.claim(key, id)
	if s == nil {
		reply(w, p.Fail(409, "Terminal busy or session limit exceeded"), nil)
		return
	}
	defer n.sessions.release(key, s)
	if fresh {
		term, err := n.engine.Shell(r.Context(), id)
		if err != nil {
			n.sessions.remove(key, s)
			reply(w, p.Response{}, err)
			return
		}
		s.terminal = term
		go func() { s.pump(); n.sessions.remove(key, s) }()
	}
	upgrader := websocket.Upgrader{HandshakeTimeout: 5 * time.Second}
	ws, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer ws.Close()
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	ws.SetReadLimit(64 << 10)
	ws.SetReadDeadline(time.Now().Add(75 * time.Second))
	ws.SetPongHandler(func(string) error { return ws.SetReadDeadline(time.Now().Add(75 * time.Second)) })
	go func() {
		defer cancel()
		for {
			var input struct {
				Type, Data string
				Cols, Rows int
			}
			if ws.ReadJSON(&input) != nil {
				return
			}
			switch input.Type {
			case "input":
				s.terminal.SetWriteDeadline(time.Now().Add(5 * time.Second))
				if _, err := io.WriteString(s.terminal, input.Data); err != nil {
					return
				}
			case "resize":
				if s.terminal.Resize(ctx, input.Cols, input.Rows) != nil {
					return
				}
			default:
				return
			}
		}
	}()
	keepalive := time.NewTicker(25 * time.Second)
	defer keepalive.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-keepalive.C:
			if ws.WriteControl(websocket.PingMessage, nil, time.Now().Add(3*time.Second)) != nil {
				return
			}
		case data, ok := <-s.output:
			if !ok {
				return
			}
			ws.SetWriteDeadline(time.Now().Add(5 * time.Second))
			if ws.WriteJSON(data) != nil {
				return
			}
		}
	}
}
