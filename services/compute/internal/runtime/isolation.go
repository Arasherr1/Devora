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
	Runtime, NetworkMode, PidMode, UsernsMode, IpcMode, UTSMode                   string
	Privileged, ReadonlyRootfs, PublishAllPorts                                   bool
	CapDrop, CapAdd, SecurityOpt, Binds, VolumesFrom, DeviceCgroupRules, GroupAdd []string
	Devices, DeviceRequests                                                       []struct{}
	PortBindings                                                                  map[string]any
	Tmpfs                                                                         map[string]string
	PidsLimit, Memory, MemorySwap, NanoCpus                                       int64
	Mounts                                                                        []struct{ Type, Source, Target string }
}

// Refuse stale containers when the selected security boundary changes.
func (d *Docker) compatible(h hostConfig, id, profile string) bool {
	if h.NetworkMode != d.cfg.Network || h.Privileged || !h.ReadonlyRootfs ||
		!slices.Equal(h.CapDrop, []string{"ALL"}) || len(h.CapAdd) != 0 ||
		!slices.Equal(h.SecurityOpt, []string{"no-new-privileges:true"}) ||
		len(h.Binds) != 0 || len(h.VolumesFrom) != 0 || len(h.Mounts) != 1 ||
		len(h.Devices) != 0 || len(h.DeviceRequests) != 0 || len(h.DeviceCgroupRules) != 0 ||
		h.PublishAllPorts || len(h.PortBindings) != 0 || len(h.GroupAdd) != 0 ||
		h.PidMode != "" || h.UsernsMode != "" || h.UTSMode != "" ||
		(h.IpcMode != "" && h.IpcMode != "private") ||
		len(h.Tmpfs) != 1 || h.Tmpfs["/tmp"] != "rw,nosuid,nodev,noexec,size=128m,mode=1777" {
		return false
	}
	m := h.Mounts[0]
	if m.Type != "volume" || m.Source != volume(id) || m.Target != "/workspace" {
		return false
	}
	if d.cfg.Mode == GVisor {
		r := Profiles[profile]
		return h.Runtime == "runsc" && h.MemorySwap == h.Memory && h.PidsLimit == int64(r.PIDs) && h.Memory == int64(r.MemoryMiB)<<20 && h.NanoCpus == int64(r.CPU)*1e9
	}
	return true
}
