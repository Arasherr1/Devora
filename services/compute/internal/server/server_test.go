package server

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"devora.local/compute/internal/runtime"
)

type noEngine struct{ runtime.Engine }

func TestNodeGuard(t *testing.T) {
	if _, err := New(noEngine{}, "short"); err == nil {
		t.Fatal("weak token accepted")
	}
	token := strings.Repeat("x", 32)
	h, err := New(noEngine{}, token)
	if err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		method, path, body, token string
		want                      int
	}{
		{"GET", "/health", "", "", 200},
		{"GET", "/v1/workspaces/x/terminal?session=a", "", "", 401},
		{"GET", "/v1/workspaces/x/preview/3000/", "", "wrong", 401},
		{"POST", "/v1/workspaces/x", "{}", "", 401},
		{"POST", "/v1/workspaces/x/delete", "{}", token, 400},
		{"POST", "/v1/workspaces/x", `{"profile":"small","mount":"host"}`, token, 400},
		{"POST", "/v1/workspaces/x/files", `{"action":"write"}`, token, 400},
		{"GET", "/v1/workspaces/x/preview/22/", "", token, 400},
		{"GET", "/v1/workspaces/x/preview/65536/", "", token, 400},
		{"GET", "/v1/workspaces/x/terminal?session=../../bad", "", token, 400},
	} {
		r := httptest.NewRequest(test.method, test.path, strings.NewReader(test.body))
		if test.token != "" {
			r.Header.Set("Authorization", "Bearer "+test.token)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != test.want {
			t.Fatalf("%s got %d, expected %d", test.path, w.Code, test.want)
		}
	}
}

func TestDevContainer(t *testing.T) {
	workspace := runtime.Workspace{Image: "devora-workspace:local", Profile: "standard"}
	valid := `{"name":"Hello","image":"devora-workspace:local","forwardPorts":[3000],"workspaceFolder":"/workspace","hostRequirements":{"cpus":2,"memory":"4gb"}}`
	if v := validateContainer(valid, workspace); v.Status != http.StatusOK {
		t.Fatal(v)
	}
	for _, bad := range []string{
		`null`, `{"privileged":true}`, `{"image":"latest"}`, `{"postCreateCommand":"run"}`, `{"forwardPorts":[80]}`,
		`{"mounts":[]}`, `{"build":{"dockerfile":"Dockerfile"}}`, `{"hostRequirements":{"memory":"8gb"}}`, `{}{}`,
	} {
		if v := validateContainer(bad, workspace); v.Status != 422 {
			t.Fatal(bad)
		}
	}
}
