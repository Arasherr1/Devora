package server

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	p "devora.local/compute/internal/protocol"
	"devora.local/compute/internal/runtime"
	"github.com/gorilla/websocket"
)

func TestLifecycle(t *testing.T) {
	if os.Getenv("COMPUTE_INTEGRATION") != "1" {
		t.Skip("opt in with make test-integration on a dedicated Docker daemon")
	}
	img := os.Getenv("COMPUTE_IMAGE")
	if img == "" {
		img = "devora-workspace:local"
	}
	d, err := runtime.NewDocker(runtime.Config{Mode: "trusted-local", Socket: "/var/run/docker.sock", Image: img, Limit: runtime.Resources{CPU: 1, MemoryMiB: 2048, PIDs: 128}})
	if err != nil {
		t.Fatal(err)
	}
	id := "test-" + strings.ToLower(rand.Text())
	ctx := t.Context()
	t.Cleanup(func() {
		cleanup, done := context.WithTimeout(context.Background(), 60*time.Second)
		defer done()
		d.Change(cleanup, id, "stop", "")
		if _, err := d.Change(cleanup, id, "delete", ""); err != nil {
			t.Error(err)
		}
	})
	change := func(action string) runtime.Workspace {
		t.Helper()
		w, err := d.Change(ctx, id, action, "small")
		if err != nil {
			t.Fatal(action, err)
		}
		return w
	}
	invoke := func(domain string, r p.Request) string {
		t.Helper()
		result, err := d.Call(ctx, id, domain, r)
		if err != nil || result.Status != 200 {
			t.Fatal(domain, r.Action, result, err)
		}
		data, err := json.Marshal(result.Result)
		if err != nil {
			t.Fatal(err)
		}
		return string(data)
	}
	if !change("create").Running || !change("create").Running {
		t.Fatal("not running")
	}
	if _, err := d.Change(ctx, id+"x", "create", "small"); !errors.Is(err, runtime.ErrCapacity) {
		t.Fatal(err)
	}
	testArchive(t, d, id)
	invoke("files", p.Request{Action: "write", Path: "hello.js", Content: "console.log('hello')"})
	invoke("git", p.Request{Action: "init"})
	invoke("git", p.Request{Action: "stage"})
	invoke("git", p.Request{Action: "commit", Message: "Fixture"})
	if !strings.Contains(invoke("git", p.Request{Action: "log"}), "Fixture") {
		t.Fatal("commit missing")
	}
	invoke("git", p.Request{Action: "branch", Branch: "fixture/edit"})
	if !strings.Contains(invoke("git", p.Request{Action: "status"}), "fixture/edit") {
		t.Fatal("branch missing")
	}
	invoke("files", p.Request{Action: "write", Path: ".devcontainer.json", Content: `{"forwardPorts":[3100]}`})
	interactive(t, d, id)
	if change("suspend").Running || !change("resume").Running {
		t.Fatal("resume failed")
	}
	if !strings.Contains(invoke("files", p.Request{Action: "read", Path: "hello.js"}), "console.log") {
		t.Fatal("file missing")
	}
}

func interactive(t *testing.T, d runtime.Engine, id string) {
	token := rand.Text() + rand.Text()
	handler, err := New(d, token)
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(handler)
	defer srv.Close()
	endpoint := srv.URL + "/v1/workspaces/" + id
	header := http.Header{"Authorization": {"Bearer " + token}}
	testLanguage(t, endpoint, header)
	check := func(path string) string {
		req, _ := http.NewRequest("GET", endpoint+path, nil)
		req.Header = header.Clone()
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		data, err := io.ReadAll(res.Body)
		if err != nil || res.StatusCode != 200 {
			t.Fatalf("GET %s failed %d", path, res.StatusCode)
		}
		return string(data)
	}
	if !strings.Contains(check("/metrics"), `"complete":true`) {
		t.Fatal("storage accounting incomplete")
	}
	if !strings.Contains(check("/devcontainer"), "3100") {
		t.Fatal("missing Dev Container port metadata")
	}
	if !strings.Contains(check("/files"), "hello.js") {
		t.Fatal("missing fixture file")
	}
	dial := func() *websocket.Conn {
		t.Helper()
		for i := 0; i < 10; i++ {
			ws, resp, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(endpoint, "http")+"/terminal?session=smoke", header)
			if err == nil {
				ws.SetReadDeadline(time.Now().Add(10 * time.Second))
				return ws
			}
			if resp == nil || resp.StatusCode != 409 {
				t.Fatal(err)
			}
			resp.Body.Close()
			time.Sleep(50 * time.Millisecond)
		}
		t.Fatal("terminal busy")
		return nil
	}
	ws := dial()
	defer func() { ws.Close() }()
	send := func(data string) {
		t.Helper()
		if err := ws.WriteJSON(event{Type: "input", Data: data + "\r"}); err != nil {
			t.Fatal(err)
		}
	}
	receive := func(s string) {
		t.Helper()
		var out string
		for !strings.Contains(out, s) {
			var e event
			if err := ws.ReadJSON(&e); err != nil {
				t.Fatal(err, out)
			}
			if e.Type == "exit" || len(out) > 4096 {
				t.Fatalf("unexpected output %s", out)
			}
			out += e.Data
		}
	}
	if err := ws.WriteJSON(map[string]any{"type": "resize", "cols": 89, "rows": 31}); err != nil {
		t.Fatal(err)
	}
	send("stty size; printf 'greeting=%s\\n' '世界'; export BOOKMARK=reconnected")
	receive("greeting=世界")
	ws.Close()
	ws = dial()
	send("test \"$BOOKMARK\" = reconnected && stty size")
	receive("31 89")
	send(`node -e 'require("node:http").createServer((req,res)=>{res.setHeader("Set-Cookie","test=1");res.end(JSON.stringify({path:req.url,headers:req.headers}))}).on("upgrade",(req,s)=>{const digest=require("node:crypto").createHash("sha1").update(req.headers["sec-websocket-key"]+"258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");s.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: "+digest+"\r\n\r\n");s.write(Buffer.from([129,2,79,75]))}).listen(3100,"127.0.0.1",()=>console.log("listener"+" ready"))' &`)
	receive("listener ready")
	req, _ := http.NewRequest("GET", endpoint+"/preview/3100/check?q=1", nil)
	req.Header = header.Clone()
	req.Header.Set("Cookie", "session=secret")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(resp.Body)
	if err != nil || resp.StatusCode != 200 || resp.Header.Get("Set-Cookie") != "" || !strings.Contains(string(data), "/check?q=1") || strings.Contains(string(data), "secret") || strings.Contains(string(data), token) {
		t.Fatalf("unsafe preview or bad response, status %d", resp.StatusCode)
	}
	preview, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(endpoint, "http")+"/preview/3100/events", header)
	if err != nil {
		t.Fatal("preview WS handshake", err)
	}
	preview.SetReadDeadline(time.Now().Add(5 * time.Second))
	_, msg, err := preview.ReadMessage()
	preview.Close()
	if err != nil || string(msg) != "OK" {
		t.Fatal("preview WS payload", err)
	}
	send("exit 7")
	for {
		var e event
		if err := ws.ReadJSON(&e); err != nil {
			t.Fatal(err)
		}
		if e.Type == "exit" {
			if e.Code == nil || *e.Code != 7 {
				t.Fatalf("expected exit status 7, got %v", e.Code)
			}
			break
		}
	}
}

func testArchive(t *testing.T, d runtime.Engine, id string) {
	token := rand.Text() + rand.Text()
	handler, err := New(d, token)
	if err != nil {
		t.Fatal(err)
	}
	buf := new(bytes.Buffer)
	gz := gzip.NewWriter(buf)
	tw := tar.NewWriter(gz)
	if err = tw.WriteHeader(&tar.Header{Name: "fixture-sha/src/app.ts", Size: 2, Mode: 0644}); err != nil {
		t.Fatal(err)
	}
	if _, err = tw.Write([]byte("ok")); err != nil {
		t.Fatal(err)
	}
	if tw.Close() != nil || gz.Close() != nil {
		t.Fatal("fixture failed")
	}
	for _, want := range []int{200, 409} {
		req := httptest.NewRequest("POST", "/v1/workspaces/"+id+"/import", bytes.NewReader(buf.Bytes()))
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("Content-Type", "application/gzip")
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, req)
		if w.Code != want {
			t.Fatalf("archive status %d, expected %d: %s", w.Code, want, w.Body.String())
		}
	}
}
