// Package runtime talks to a dedicated, administrator-selected local Docker
// daemon over its Unix socket. No user argument can set a Docker option.
package runtime

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"sync"
	"time"
)

const (
	baseURL      = "http://docker/v1.44"
	label        = "devora.local.workspace.v1"
	profileLabel = "devora.local.profile.v1"
)

type object = map[string]any

type Config struct {
	Socket, Image, Network, Mode string
	Limit                        Resources
}
type Docker struct {
	cfg       Config
	client    *http.Client
	lifecycle sync.Mutex
}

func dial(ctx context.Context, socket string) (net.Conn, error) {
	return (&net.Dialer{Timeout: 3 * time.Second}).DialContext(ctx, "unix", socket)
}

func NewDocker(cfg Config) (*Docker, error) {
	if cfg.Network == "" {
		cfg.Network = "none"
	}
	if cfg.Network != "none" && !regexp.MustCompile(`^devora-egress-[a-z0-9-]{1,48}$`).MatchString(cfg.Network) {
		return nil, ErrInvalid
	}
	switch cfg.Mode {
	case Local:
	case GVisor:
		if cfg.Network != "none" || !digest.MatchString(cfg.Image) {
			return nil, ErrInvalid
		}
	default:
		return nil, ErrInvalid
	}
	if cfg.Image == "" || cfg.Socket == "" || cfg.Socket[0] != '/' || cfg.Limit.CPU < 1 || cfg.Limit.MemoryMiB < 1 || cfg.Limit.PIDs < 1 {
		return nil, ErrInvalid
	}
	client := &http.Client{Timeout: 60 * time.Second, Transport: &http.Transport{
		DialContext:         func(ctx context.Context, _, _ string) (net.Conn, error) { return dial(ctx, cfg.Socket) },
		MaxIdleConnsPerHost: 8, IdleConnTimeout: 30 * time.Second,
	}}
	return &Docker{cfg: cfg, client: client}, nil
}

func (d *Docker) request(ctx context.Context, method, path string, body, out any) error {
	var reader io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return err
		}
		reader = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, baseURL+path, reader)
	if err != nil {
		return err
	}
	if reader != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := d.client.Do(req)
	if err != nil {
		return ErrUnavailable
	}
	defer resp.Body.Close()
	switch resp.StatusCode {
	case 404:
		return ErrUnknown
	case 409:
		return ErrConflict
	case 304:
		return nil
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("docker status %d: %w", resp.StatusCode, ErrUnavailable)
	}
	if out == nil {
		_, err = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		return err
	}
	return json.NewDecoder(io.LimitReader(resp.Body, 4<<20)).Decode(out)
}

var validID = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,64}$`)

func name(id string) string   { return "devora-v1-" + id }
func volume(id string) string { return name(id) + "-files" }

func (d *Docker) Status(ctx context.Context, id string) (Workspace, error) {
	if !validID.MatchString(id) {
		return Workspace{}, ErrInvalid
	}
	var item struct {
		HostConfig hostConfig
		Config     struct {
			Labels                  map[string]string
			Image, User, WorkingDir string
		}
		State struct {
			Running bool
			Status  string
		}
	}
	if err := d.request(ctx, "GET", "/containers/"+name(id)+"/json", nil, &item); err != nil {
		return Workspace{}, err
	}
	if item.Config.User != "1000:1000" || item.Config.WorkingDir != "/workspace" {
		return Workspace{}, ErrConflict
	}
	profile := item.Config.Labels[profileLabel]
	if item.Config.Labels[label] != id || item.Config.Labels[modeLabel] != d.cfg.Mode || !d.compatible(item.HostConfig, id, profile) || Profiles[profile].CPU == 0 || item.Config.Image != d.cfg.Image {
		return Workspace{}, ErrConflict
	}
	w := Workspace{ID: id, Profile: profile, Image: item.Config.Image, Running: item.State.Running, State: "stopped"}
	if item.State.Status == "running" {
		w.State = "running"
	} else if item.State.Running {
		return Workspace{}, ErrConflict
	}
	return w, nil
}

// Recover reservations from Docker on every admission, including after node
// manager restarts. A single manager owns this daemon.
func (d *Docker) Capacity(ctx context.Context) (Capacity, error) {
	cap := Capacity{Limit: d.cfg.Limit}
	var items []struct{ Labels map[string]string }
	filter, _ := json.Marshal(map[string][]string{"label": {label}})
	if err := d.request(ctx, "GET", "/containers/json?filters="+url.QueryEscape(string(filter)), nil, &items); err != nil {
		return Capacity{}, err
	}
	for _, item := range items {
		profile, ok := Profiles[item.Labels[profileLabel]]
		if !ok {
			return Capacity{}, ErrConflict
		}
		cap.Running++
		cap.Reserved.CPU += profile.CPU
		cap.Reserved.MemoryMiB += profile.MemoryMiB
		cap.Reserved.PIDs += profile.PIDs
	}
	return cap, nil
}

func (d *Docker) admit(ctx context.Context, r Resources) error {
	if d.cfg.Mode == GVisor {
		if err := d.Check(ctx); err != nil {
			return err
		}
	}
	cap, err := d.Capacity(ctx)
	if err != nil {
		return err
	}
	if cap.Reserved.CPU+r.CPU > cap.Limit.CPU || cap.Reserved.MemoryMiB+r.MemoryMiB > cap.Limit.MemoryMiB || cap.Reserved.PIDs+r.PIDs > cap.Limit.PIDs {
		return ErrCapacity
	}
	return nil
}

func (d *Docker) storage(ctx context.Context, id string, create bool) error {
	path := "/volumes/" + volume(id)
	if create {
		if err := d.request(ctx, "POST", "/volumes/create", object{"Name": volume(id), "Labels": object{label: id}}, nil); err != nil {
			return err
		}
	}
	var v struct {
		Labels  map[string]string
		Driver  string
		Options map[string]string
	}
	err := d.request(ctx, "GET", path, nil, &v)
	if errors.Is(err, ErrUnknown) && !create {
		return nil
	}
	if err != nil {
		return err
	}
	if v.Labels[label] != id || v.Driver != "local" || len(v.Options) != 0 {
		return ErrConflict
	}
	if !create {
		return d.request(ctx, "DELETE", path, nil, nil)
	}
	return nil
}

func (d *Docker) spec(id, profile string) object {
	r := Profiles[profile]
	network := "disabled"
	if d.cfg.Network != "none" {
		network = "enabled"
	}
	spec := object{
		"Image": d.cfg.Image, "Labels": object{label: id, profileLabel: profile, modeLabel: d.cfg.Mode},
		"User": "1000:1000", "WorkingDir": "/workspace", "Env": []string{"DEVORA_EGRESS=" + network},
		"HostConfig": object{
			"NetworkMode": d.cfg.Network, "Init": true,
			"ReadonlyRootfs": true, "CapDrop": []string{"ALL"}, "SecurityOpt": []string{"no-new-privileges:true"},
			"NanoCpus": int64(r.CPU) * 1e9, "Memory": r.MemoryMiB << 20, "MemorySwap": r.MemoryMiB << 20, "PidsLimit": r.PIDs,
			"Ulimits":   []object{{"Name": "nofile", "Soft": 2048, "Hard": 2048}, {"Name": "nproc", "Soft": r.PIDs, "Hard": r.PIDs}},
			"Tmpfs":     object{"/tmp": "rw,nosuid,nodev,noexec,size=128m,mode=1777"},
			"Mounts":    []object{{"Type": "volume", "Target": "/workspace", "Source": volume(id)}},
			"LogConfig": object{"Type": "none"},
		},
	}
	if d.cfg.Mode == GVisor {
		spec["HostConfig"].(object)["Runtime"] = "runsc"
	}
	return spec
}

func (d *Docker) Change(ctx context.Context, id, action, profile string) (Workspace, error) {
	d.lifecycle.Lock()
	defer d.lifecycle.Unlock()
	if !validID.MatchString(id) {
		return Workspace{}, ErrInvalid
	}
	w, err := d.Status(ctx, id)
	absent := errors.Is(err, ErrUnknown)
	if err != nil && !absent {
		return Workspace{}, err
	}
	path := "/containers/" + name(id)
	switch action {
	case "delete":
		if !absent {
			if w.Running {
				return Workspace{}, ErrConflict
			}
			if err = d.request(ctx, "DELETE", path, nil, nil); err != nil {
				return Workspace{}, err
			}
		}
		return Workspace{ID: id, State: "deleted"}, d.storage(ctx, id, false)
	case "stop", "suspend":
		if absent {
			return Workspace{}, ErrUnknown
		}
		if w.Running {
			err = d.request(ctx, "POST", path+"/stop?t=5", nil, nil)
		}
	case "create", "start", "resume":
		if action == "create" {
			if Profiles[profile].CPU == 0 {
				return Workspace{}, ErrInvalid
			}
			if !absent && w.Profile != profile {
				return Workspace{}, ErrConflict
			}
		} else if absent {
			return Workspace{}, ErrUnknown
		} else {
			profile = w.Profile
		}
		if w.Running {
			return w, nil
		}
		if err = d.admit(ctx, Profiles[profile]); err != nil {
			return Workspace{}, err
		}
		if absent {
			if err = d.storage(ctx, id, true); err != nil {
				return Workspace{}, err
			}
			err = d.request(ctx, "POST", "/containers/create?name="+name(id), d.spec(id, profile), nil)
			if errors.Is(err, ErrUnknown) {
				return Workspace{}, ErrUnavailable
			}
			if err != nil {
				return Workspace{}, err
			}
			// Inspect the daemon's effective configuration before the first process
			// starts. Do not run a container whose recorded settings differ from policy.
			created, err := d.Status(ctx, id)
			if err != nil {
				return Workspace{}, err
			}
			if created.Profile != profile || created.Running {
				return Workspace{}, ErrConflict
			}
		}
		err = d.request(ctx, "POST", path+"/start", nil, nil)
	default:
		return Workspace{}, ErrInvalid
	}
	if err != nil {
		return Workspace{}, err
	}
	return d.Status(ctx, id)
}
