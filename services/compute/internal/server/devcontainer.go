package server

import (
	"encoding/json"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"

	p "devora.local/compute/internal/protocol"
	"devora.local/compute/internal/runtime"
)

// Only a non-executable subset is accepted. In particular no build, mounts,
// Features, lifecycle hooks or environment are forwarded to the Docker API.
type definition struct {
	Name             string `json:"name,omitempty"`
	Image            string `json:"image,omitempty"`
	WorkspaceFolder  string `json:"workspaceFolder,omitempty"`
	ForwardPorts     []int  `json:"forwardPorts,omitempty"`
	HostRequirements struct {
		CPUs   int    `json:"cpus,omitempty"`
		Memory string `json:"memory,omitempty"`
	} `json:"hostRequirements,omitempty"`
}

var memoryRequirement = regexp.MustCompile(`^([1-9][0-9]{0,5})(mb|gb)$`)

func validateContainer(content string, w runtime.Workspace) p.Response {
	if len(content) > 65536 {
		return p.Fail(413, "Dev Container definition exceeds 64 KiB")
	}
	dec := json.NewDecoder(strings.NewReader(content))
	dec.DisallowUnknownFields()
	var spec *definition
	if dec.Decode(&spec) != nil || spec == nil || dec.Decode(new(any)) != io.EOF {
		return p.Fail(422, "Unsupported Dev Container definition")
	}
	if len(spec.Name) > 128 || spec.Image != "" && spec.Image != w.Image || spec.WorkspaceFolder != "" && spec.WorkspaceFolder != "/workspace" || len(spec.ForwardPorts) > 16 {
		return p.Fail(422, "Incompatible Dev Container settings")
	}
	for _, port := range spec.ForwardPorts {
		if port < 1024 || port > 65535 {
			return p.Fail(422, "Invalid preview port")
		}
	}
	budget := runtime.Profiles[w.Profile]
	needs := spec.HostRequirements
	if needs.CPUs < 0 || needs.CPUs > budget.CPU {
		return p.Fail(422, "CPU requirement exceeds profile")
	}
	if needs.Memory != "" {
		m := memoryRequirement.FindStringSubmatch(needs.Memory)
		if m == nil {
			return p.Fail(422, "Memory must be an integer in mb or gb")
		}
		size, _ := strconv.Atoi(m[1])
		if m[2] == "gb" {
			size *= 1024
		}
		if size > budget.MemoryMiB {
			return p.Fail(422, "Memory requirement exceeds profile")
		}
	}
	return p.Success(map[string]any{"found": true, "definition": spec})
}

func (n *node) devcontainer(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	status, err := n.engine.Status(r.Context(), id)
	if err != nil {
		reply(w, p.Response{}, err)
		return
	}
	for _, path := range []string{".devcontainer/devcontainer.json", ".devcontainer.json"} {
		resp, err := n.engine.Call(r.Context(), id, "files", p.Request{Action: "read", Path: path})
		if err != nil {
			reply(w, p.Response{}, err)
			return
		}
		if resp.Status == 404 {
			continue
		}
		if resp.Status != 200 {
			reply(w, resp, nil)
			return
		}
		var doc struct{ Content string }
		raw, ok := resp.Result.(json.RawMessage)
		if !ok || json.Unmarshal(raw, &doc) != nil {
			reply(w, p.Response{}, runtime.ErrUnavailable)
			return
		}
		reply(w, validateContainer(doc.Content, status), nil)
		return
	}
	reply(w, p.Success(map[string]bool{"found": false}), nil)
}
