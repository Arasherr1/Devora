package server

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

func TestLanguageLimits(t *testing.T) {
	var slots languageSlots
	if !slots.reserve("a") || !slots.reserve("a") || slots.reserve("a") {
		t.Fatal("workspace limit")
	}
	for i := 0; i < 14; i++ {
		if !slots.reserve(fmt.Sprint(i)) {
			t.Fatal("capacity")
		}
	}
	if slots.reserve("other") {
		t.Fatal("node limit")
	}
	slots.release("a")
	if !slots.reserve("other") {
		t.Fatal("slot not released")
	}
}
func TestLanguageBoundary(t *testing.T) {
	token := strings.Repeat("a", 32)
	handler, err := New(noEngine{}, token)
	if err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		language, token, origin string
		want                    int
	}{
		{"typescript", "", "", 401},
		{"javascript", "bad", "", 401},
		{"javascript", token, "https://example.invalid", 400},
		{"unknown", token, "", 400},
		{"../../bin/sh", token, "", 400},
	} {
		req := httptest.NewRequest("GET", "/v1/workspaces/a/lsp?language="+test.language, nil)
		req.Header.Set("Upgrade", "websocket")
		req.Header.Set("Connection", "upgrade")
		req.Header.Set("Origin", test.origin)
		req.Header.Set("Authorization", "Bearer "+test.token)
		res := httptest.NewRecorder()
		handler.ServeHTTP(res, req)
		if res.Code != test.want {
			t.Fatalf("expected %d, got %d", test.want, res.Code)
		}
	}
}

// Called only by the trusted Docker fixture test.
func testLanguage(t *testing.T, endpoint string, header http.Header) {
	t.Helper()
	ws, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(endpoint, "http")+"/lsp?language=typescript", header)
	if err != nil {
		t.Fatal(err)
	}
	defer ws.Close()
	ws.SetReadDeadline(time.Now().Add(30 * time.Second))
	send := func(message string) {
		t.Helper()
		if err := ws.WriteMessage(websocket.TextMessage, []byte(message)); err != nil {
			t.Fatal(err)
		}
	}
	receive := func(want string) {
		t.Helper()
		_, data, err := ws.ReadMessage()
		if err != nil || !strings.Contains(string(data), want) {
			t.Fatalf("missing %q in %s, error %v", want, data, err)
		}
	}
	send(`{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}`)
	receive(`"textDocumentSync":1`)
	send(`{"jsonrpc":"2.0","method":"initialized","params":{}}`)
	send(`{"jsonrpc":"2.0","method":"textDocument/didOpen","params":{
 "textDocument":{"uri":"file:///workspace/sample.ts","version":1,"languageId":"typescript","text":"let x: string = 42"}}}`)
	receive(`"code":2322`)
	send(`{"jsonrpc":"2.0","method":"textDocument/didChange","params":{"textDocument":{"uri":"file:///workspace/sample.ts","version":2},"contentChanges":[{"text":"let x = 'text'\nx.toUpperCase()"}]}}`)
	receive(`"diagnostics":[]`)
	send(`{"jsonrpc":"2.0","id":2,"method":"textDocument/completion","params":{"textDocument":{"uri":"file:///workspace/sample.ts"},"position":{"line":1,"character":3}}}`)
	receive(`"label":"toUpperCase"`)
	send(`{"jsonrpc":"2.0","id":3,"method":"shutdown"}`)
	receive(`"result":null`)
	send(`{"jsonrpc":"2.0","method":"exit"}`)
}
