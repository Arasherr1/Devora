// Package server exposes a private, authenticated control-plane API. User
// sessions and tenant ownership are enforced one boundary upstream.
package server

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	p "devora.local/compute/internal/protocol"
	"devora.local/compute/internal/runtime"
)

type node struct {
	engine    runtime.Engine
	token     string
	sessions  terminals
	languages languageSlots
	mutations [64]sync.Mutex
	slots     chan struct{}
	imports   chan struct{}
}

func New(engine runtime.Engine, token string) (http.Handler, error) {
	if len(token) < 32 || strings.TrimSpace(token) != token || engine == nil {
		return nil, runtime.ErrInvalid
	}
	n := &node{engine: engine, token: token, slots: make(chan struct{}, 64), imports: make(chan struct{}, 2)}
	n.sessions.items = make(map[string]*session)
	mux := http.NewServeMux()
	base := "/v1/workspaces/{id}"
	mux.HandleFunc("GET /v1/capabilities", n.capabilities)
	mux.HandleFunc("GET "+base, n.status)
	mux.HandleFunc("POST "+base, n.lifecycle)
	mux.HandleFunc("DELETE "+base, n.lifecycle)
	mux.HandleFunc("POST "+base+"/{operation}", n.lifecycle)
	mux.HandleFunc("GET "+base+"/files", n.files)
	mux.HandleFunc("GET "+base+"/devcontainer", n.devcontainer)
	mux.HandleFunc("GET "+base+"/metrics", func(w http.ResponseWriter, r *http.Request) {
		m, err := n.engine.Metrics(r.Context(), r.PathValue("id"))
		reply(w, p.Success(m), err)
	})
	mux.HandleFunc("PUT "+base+"/files", n.files)
	mux.HandleFunc("POST "+base+"/files", n.files)
	mux.HandleFunc("POST "+base+"/git", n.files)
	mux.HandleFunc("POST "+base+"/import", n.importArchive)
	mux.HandleFunc("GET "+base+"/terminal", n.terminal)
	mux.HandleFunc("GET "+base+"/lsp", n.language)
	mux.HandleFunc(base+"/preview/{port}/{path...}", n.preview)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if r.URL.Path == "/health" && r.Method == "GET" {
			reply(w, p.Success(map[string]string{"status": "ok"}), nil)
			return
		}
		if subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+n.token)) != 1 {
			reply(w, p.Fail(401, "Node authorization required"), nil)
			return
		}
		select {
		case n.slots <- struct{}{}:
			defer func() { <-n.slots }()
		default:
			reply(w, p.Fail(429, "Node request limit exceeded"), nil)
			return
		}
		limit := int64(p.MaxRequest)
		if r.Method == "POST" && strings.HasSuffix(r.URL.Path, "/import") {
			limit = p.MaxArchive
		}
		r.Body = http.MaxBytesReader(w, r.Body, limit)
		mux.ServeHTTP(w, r)
	}), nil
}

func reply(w http.ResponseWriter, result p.Response, err error) {
	if err != nil {
		switch {
		case errors.Is(err, runtime.ErrCapacity):
			result = p.Fail(429, "Node capacity exceeded")
		case errors.Is(err, runtime.ErrConflict):
			result = p.Fail(409, "Workspace state conflict")
		case errors.Is(err, runtime.ErrUnknown):
			result = p.Fail(404, "Workspace not found")
		case errors.Is(err, runtime.ErrInvalid):
			result = p.Fail(400, "Invalid configuration")
		default:
			result = p.Fail(503, "Runtime unavailable")
		}
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(result.Status)
	if result.Error != "" {
		json.NewEncoder(w).Encode(map[string]string{"error": result.Error})
		return
	}
	json.NewEncoder(w).Encode(result.Result)
}
func bad(w http.ResponseWriter) { reply(w, p.Fail(400, "Invalid request"), nil) }
func decode(r *http.Request, out any) bool {
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	return dec.Decode(out) == nil && dec.Decode(new(any)) == io.EOF
}

func (n *node) capabilities(w http.ResponseWriter, r *http.Request) {
	cap, err := n.engine.Capacity(r.Context())
	reply(w, p.Success(map[string]any{"version": "v1", "runtime": n.engine.Mode(), "capacity": cap, "profiles": runtime.Profiles,
		"features": []string{"terminal", "files", "git", "preview", "filesystemPersistence", "lsp.typescript", "lsp.javascript"}}), err)
}

func (n *node) status(w http.ResponseWriter, r *http.Request) {
	result, err := n.engine.Status(r.Context(), r.PathValue("id"))
	reply(w, p.Success(result), err)
}

func (n *node) lifecycle(w http.ResponseWriter, r *http.Request) {
	op := r.PathValue("operation")
	var body struct {
		Profile string `json:"profile"`
	}
	switch {
	case r.Method == "DELETE":
		op = "delete"
	case op == "":
		if !decode(r, &body) {
			bad(w)
			return
		}
		op = "create"
	case op == "start" || op == "resume" || op == "suspend" || op == "stop":
	default:
		bad(w)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 75*time.Second)
	defer cancel()
	workspace, err := n.engine.Change(ctx, r.PathValue("id"), op, body.Profile)
	reply(w, p.Success(workspace), err)
}

var fileActions = regexp.MustCompile(`^(mkdir|copy|rename|delete)$`)

func (n *node) files(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var arg p.Request
	domain := "files"
	switch r.Method {
	case "GET":
		arg.Action = "read"
		arg.Path = r.URL.Query().Get("path")
		if offset := r.URL.Query().Get("offset"); offset != "" {
			num, err := strconv.Atoi(offset)
			if err != nil {
				bad(w)
				return
			}
			arg.Offset = num
		}
	case "POST", "PUT":
		if !decode(r, &arg) {
			bad(w)
			return
		}
		if strings.HasSuffix(r.URL.Path, "/git") {
			domain = "git"
		} else if r.Method == "PUT" {
			arg.Action = "write"
		} else if !fileActions.MatchString(arg.Action) {
			bad(w)
			return
		}
		lock := n.lock(id)
		defer lock.Unlock()
	}
	result, err := n.engine.Call(r.Context(), id, domain, arg)
	reply(w, result, err)
}

func (n *node) lock(id string) *sync.Mutex {
	// Serialize editor compare-and-swap and Git writes per workspace. Fixed
	// shards cap lock allocation for arbitrary input IDs.
	var shard uint32
	for _, b := range []byte(id) {
		shard = 31*shard + uint32(b)
	}
	lock := &n.mutations[shard%uint32(len(n.mutations))]
	lock.Lock()
	return lock
}

func (n *node) importArchive(w http.ResponseWriter, r *http.Request) {
	if r.Header.Get("Content-Type") != "application/gzip" || r.Header.Get("Content-Encoding") != "" {
		reply(w, p.Fail(415, "Expected a raw gzip archive"), nil)
		return
	}
	select {
	case n.imports <- struct{}{}:
		defer func() { <-n.imports }()
	default:
		reply(w, p.Fail(429, "Import capacity exceeded"), nil)
		return
	}
	data, err := io.ReadAll(r.Body)
	if err != nil {
		reply(w, p.Fail(413, "Archive too large or incomplete"), nil)
		return
	}
	id := r.PathValue("id")
	lock := n.lock(id)
	defer lock.Unlock()
	result, err := n.engine.Call(r.Context(), id, "import", p.Request{Archive: data})
	reply(w, result, err)
}
