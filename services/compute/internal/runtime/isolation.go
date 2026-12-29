package runtime

import (
	"context"
	"fmt"
	"regexp"
	"slices"
)

const (
	Local     = "trusted-local"
	GVisor    = "gvisor-evaluation"
	modeLabel = "devora.local.mode.v1"
)

var digest = regexp.MustCompile(`^(?:[a-zA-Z0-9._:/-]+@)?sha256:[0-9a-f]{64}$`)

type capabilities struct {
	Runtimes                                                     map[string]any
	CgroupVersion                                                string
	MemoryLimit, SwapLimit, PidsLimit, CPUCfsPeriod, CPUCfsQuota bool
}

func (c capabilities) supportsEvaluation() error {
	if _, ok := c.Runtimes["runsc"]; !ok {
		return fmt.Errorf("runsc is absent: %w", ErrUnavailable)
	}
	if c.CgroupVersion != "2" || !c.MemoryLimit || !c.SwapLimit || !c.PidsLimit || !c.CPUCfsPeriod || !c.CPUCfsQuota {
		return fmt.Errorf("required cgroup v2 controllers are unavailable: %w", ErrUnavailable)
	}
	return nil
}

func (d *Docker) Mode() string { return d.cfg.Mode }

// A registered runtime name is only a precondition. The operator must
// independently verify the executable and enforcement on the evaluation host.
func (d *Docker) Check(ctx context.Context) error {
	var info capabilities
	if err := d.request(ctx, "GET", "/info", nil, &info); err != nil {
		return err
	}
	if d.cfg.Mode == GVisor {
		return info.supportsEvaluation()
	}
	return nil
}

type hostConfig struct {
	Runtime, NetworkMode        string
	Privileged, ReadonlyRootfs  bool
	CapDrop, SecurityOpt, Binds []string
	PidsLimit, Memory, NanoCpus int64
	Mounts                      []struct{ Type, Source, Target string }
}

// Refuse stale containers when the selected security boundary changes.
func (d *Docker) compatible(h hostConfig, id, profile string) bool {
	if h.NetworkMode != d.cfg.Network || h.Privileged || !h.ReadonlyRootfs || !slices.Contains(h.CapDrop, "ALL") ||
		!slices.Contains(h.SecurityOpt, "no-new-privileges:true") || len(h.Binds) > 0 || len(h.Mounts) != 1 {
		return false
	}
	m := h.Mounts[0]
	if m.Type != "volume" || m.Source != volume(id) || m.Target != "/workspace" {
		return false
	}
	if d.cfg.Mode == GVisor {
		r := Profiles[profile]
		return h.Runtime == "runsc" && h.PidsLimit == int64(r.PIDs) && h.Memory == int64(r.MemoryMiB)<<20 && h.NanoCpus == int64(r.CPU)*1e9
	}
	return true
}
