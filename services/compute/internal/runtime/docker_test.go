package runtime

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"strings"
	"testing"
)

func local(t *testing.T) *Docker {
	t.Helper()
	img := os.Getenv("COMPUTE_IMAGE")
	if img == "" {
		img = "devora-workspace:local"
	}
	d, err := NewDocker(Config{Mode: "trusted-local", Socket: "/var/run/docker.sock", Image: img, Limit: Resources{1, 2048, 128}})
	if err != nil {
		t.Fatal(err)
	}
	return d
}

func TestSandboxSpec(t *testing.T) {
	d := local(t)
	cfg := d.spec("abc", "standard")
	host := cfg["HostConfig"].(object)
	if cfg["User"] != "1000:1000" || host["ReadonlyRootfs"] != true || host["NetworkMode"] != "none" || host["CapDrop"].([]string)[0] != "ALL" || host["Memory"] != 4096<<20 || host["PidsLimit"] != 256 || host["NanoCpus"] != int64(2e9) {
		t.Fatal("unexpected runtime configuration")
	}
	mounts := host["Mounts"].([]object)
	if len(mounts) != 1 || mounts[0]["Type"] != "volume" || mounts[0]["Target"] != "/workspace" {
		t.Fatal(mounts)
	}
	if _, err := d.Status(t.Context(), "../../unrelated"); !errors.Is(err, ErrInvalid) {
		t.Fatal(err)
	}
}

func TestIsolationPolicy(t *testing.T) {
	cfg := Config{Mode: GVisor, Socket: "/var/run/docker.sock", Image: "devora-workspace:latest", Limit: Resources{2, 4096, 256}}
	if _, err := NewDocker(cfg); err == nil {
		t.Fatal("mutable image accepted")
	}
	cfg.Image = "sha256:" + strings.Repeat("a", 64)
	cfg.Network = "devora-egress-foo"
	if _, err := NewDocker(cfg); err == nil {
		t.Fatal("egress accepted")
	}
	cfg.Network = "none"
	d, err := NewDocker(cfg)
	if err != nil {
		t.Fatal(err)
	}
	spec := d.spec("a", "standard")
	host := spec["HostConfig"].(object)
	if host["Runtime"] != "runsc" {
		t.Fatal("missing hardened runtime")
	}
	data, _ := json.Marshal(host)
	var h hostConfig
	if json.Unmarshal(data, &h) != nil || !d.compatible(h, "a", "standard") {
		t.Fatal("valid configuration rejected")
	}
	h.Runtime = "runc"
	if d.compatible(h, "a", "standard") {
		t.Fatal("accepted isolation downgrade")
	}
	hostInfo := capabilities{CgroupVersion: "2", MemoryLimit: true, SwapLimit: true, PidsLimit: true, CPUCfsPeriod: true, CPUCfsQuota: true}
	if hostInfo.supportsEvaluation() == nil {
		t.Fatal("missing runsc accepted")
	}
	hostInfo.Runtimes = map[string]any{"runsc": nil}
	if err := hostInfo.supportsEvaluation(); err != nil {
		t.Fatal(err)
	}
	hostInfo.PidsLimit = false
	if hostInfo.supportsEvaluation() == nil {
		t.Fatal("missing PID controller accepted")
	}
}

// The daemon persists containers across node restarts. A label alone must not
// make an old (or operator-modified) container eligible for reuse.
func TestRejectStaleBoundary(t *testing.T) {
	d := local(t)
	data, err := json.Marshal(d.spec("a", "small")["HostConfig"])
	if err != nil {
		t.Fatal(err)
	}
	var h hostConfig
	if json.Unmarshal(data, &h) != nil || !d.compatible(h, "a", "small") {
		t.Fatal("invalid spec")
	}
	for _, change := range []string{
		`{"PidMode":"host"}`, `{"UsernsMode":"host"}`, `{"IpcMode":"host"}`, `{"UTSMode":"host"}`,
		`{"Privileged":true}`, `{"CapAdd":["SYS_ADMIN"]}`, `{"GroupAdd":["0"]}`,
		`{"SecurityOpt":["no-new-privileges:true","seccomp=unconfined"]}`,
		`{"Devices":[{"PathOnHost":"/dev/kvm"}]}`, `{"DeviceRequests":[{}]}`, `{"DeviceCgroupRules":["a *:* rwm"]}`,
		`{"PortBindings":{"3000/tcp":[]}}`, `{"PublishAllPorts":true}`, `{"VolumesFrom":["sibling"]}`,
		`{"Binds":["/:/host"]}`, `{"Tmpfs":{"/tmp":"rw,exec"}}`,
	} {
		var stale hostConfig
		if json.Unmarshal(data, &stale) != nil || json.Unmarshal([]byte(change), &stale) != nil {
			t.Fatal("bad fixture")
		}
		if d.compatible(stale, "a", "small") {
			t.Fatalf("accepted stale setting %s", change)
		}
	}
}

type dockerReply func(*http.Request) (*http.Response, error)

func (r dockerReply) RoundTrip(req *http.Request) (*http.Response, error) { return r(req) }

func TestRejectBeforeStart(t *testing.T) {
	d := local(t)
	created := false
	started := false
	d.client.Transport = dockerReply(func(r *http.Request) (*http.Response, error) {
		status := http.StatusOK
		body := "{}"
		switch r.Method + " " + strings.TrimPrefix(r.URL.Path, "/v1.44") {
		case "GET /containers/devora-v1-demo/json":
			if !created {
				status = http.StatusNotFound
			} else {
				spec := d.spec("demo", "small")
				spec["User"] = "0:0"
				data, _ := json.Marshal(object{"Config": spec, "HostConfig": spec["HostConfig"]})
				body = string(data)
			}
		case "GET /containers/json":
			body = "[]"
		case "POST /volumes/create":
		case "GET /volumes/devora-v1-demo-files":
			body = `{"Driver":"local","Labels":{"devora.local.workspace.v1":"demo"}}`
		case "POST /containers/create":
			created = true
		case "POST /containers/devora-v1-demo/start":
			started = true
		default:
			t.Fatalf("unexpected method %s %s", r.Method, r.URL.Path)
		}
		return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(body))}, nil
	})
	_, err := d.Change(t.Context(), "demo", "create", "small")
	if !errors.Is(err, ErrConflict) || !created || started {
		t.Fatalf("unsafe start (created=%t started=%t err=%v)", created, started, err)
	}
}
