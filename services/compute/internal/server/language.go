package server

import (
	"bufio"
	"bytes"
	"encoding/json"
	"net/http"
	"sync"
	"time"
	"unicode/utf8"

	p "devora.local/compute/internal/protocol"
	"github.com/gorilla/websocket"
)

// Allocate before starting a process. Leave headroom for a second editor
// during a tab switch and for control requests during high usage.
type languageSlots struct {
	mu          sync.Mutex
	total       int
	byWorkspace map[string]int
}

func (s *languageSlots) reserve(id string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.total >= 16 || s.byWorkspace[id] >= 2 {
		return false
	}
	if s.byWorkspace == nil {
		s.byWorkspace = make(map[string]int)
	}
	s.byWorkspace[id]++
	s.total++
	return true
}

func (s *languageSlots) release(id string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.byWorkspace[id]--
	if s.byWorkspace[id] == 0 {
		delete(s.byWorkspace, id)
	}
	s.total--
}

const languageFrame = 1 << 20

func (n *node) language(w http.ResponseWriter, r *http.Request) {
	id, language := r.PathValue("id"), r.URL.Query().Get("language")
	if !sessionID.MatchString(id) || (language != "typescript" && language != "javascript") ||
		!websocket.IsWebSocketUpgrade(r) || r.Header.Get("Origin") != "" {
		bad(w)
		return
	}
	if !n.languages.reserve(id) {
		reply(w, p.Fail(429, "Language server capacity exceeded"), nil)
		return
	}
	defer n.languages.release(id)
	upgrader := websocket.Upgrader{HandshakeTimeout: 5 * time.Second}
	ws, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer ws.Close()
	stream, err := n.engine.Language(r.Context(), id, language)
	if err != nil {
		ws.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(1011, "Language server unavailable"), time.Now().Add(time.Second))
		return
	}
	defer stream.Close()
	ws.SetReadLimit(languageFrame)
	// No unbounded queues. A slow client or a stalled language server gets
	// disconnected. Workspace output is never interpreted by this process.
	go func() {
		defer ws.Close()
		scanner := bufio.NewScanner(stream)
		scanner.Buffer(make([]byte, 4096), languageFrame)
		for scanner.Scan() {
			data := scanner.Bytes()
			if !utf8.Valid(data) || !json.Valid(data) {
				return
			}
			ws.SetWriteDeadline(time.Now().Add(5 * time.Second))
			if ws.WriteMessage(websocket.TextMessage, data) != nil {
				return
			}
		}
	}()
	ws.SetReadDeadline(time.Now().Add(75 * time.Second))
	ws.SetPongHandler(func(string) error { return ws.SetReadDeadline(time.Now().Add(75 * time.Second)) })
	done := make(chan struct{})
	defer close(done)
	go func() {
		ticker := time.NewTicker(25 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-done:
				return
			case <-ticker.C:
				if ws.WriteControl(websocket.PingMessage, nil, time.Now().Add(3*time.Second)) != nil {
					ws.Close()
					return
				}
			}
		}
	}()
	next := time.Now().Add(time.Second)
	frames := 0
	for {
		t, data, err := ws.ReadMessage()
		if err != nil || t != websocket.TextMessage || !utf8.Valid(data) {
			return
		}
		if time.Now().After(next) {
			next = time.Now().Add(time.Second)
			frames = 0
		}
		frames++
		if frames > 30 {
			return
		}
		var line bytes.Buffer
		if json.Compact(&line, data) != nil {
			return
		}
		line.WriteByte('\n')
		stream.SetWriteDeadline(time.Now().Add(5 * time.Second))
		if _, err = stream.Write(line.Bytes()); err != nil {
			return
		}
	}
}
