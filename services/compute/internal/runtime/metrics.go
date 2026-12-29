package runtime

import (
	"context"
	"encoding/json"

	p "devora.local/compute/internal/protocol"
)

// Missing daemon counters stay null. Cumulative CPU is in nanoseconds.
type Metrics struct {
	CPU     *uint64 `json:"cpuNanos"`
	Memory  *uint64 `json:"memoryBytes"`
	PIDs    *uint64 `json:"pids"`
	Storage p.Usage `json:"storage"`
}

func (d *Docker) Metrics(ctx context.Context, id string) (Metrics, error) {
	var m Metrics
	usage, err := d.Call(ctx, id, "files", p.Request{Action: "usage"})
	if err != nil {
		return m, err
	}
	data, ok := usage.Result.(json.RawMessage)
	if !ok || json.Unmarshal(data, &m.Storage) != nil || m.Storage.LogicalBytes < 0 || m.Storage.Files < 0 || m.Storage.Files > 100000 {
		return m, ErrUnavailable
	}
	var stats struct {
		CPU struct {
			Usage struct {
				Total *uint64 `json:"total_usage"`
			} `json:"cpu_usage"`
		} `json:"cpu_stats"`
		Memory struct {
			Usage *uint64 `json:"usage"`
		} `json:"memory_stats"`
		PIDs struct {
			Current *uint64 `json:"current"`
		} `json:"pids_stats"`
	}
	if err = d.request(ctx, "GET", "/containers/"+name(id)+"/stats?stream=false&one-shot=true", nil, &stats); err != nil {
		return m, err
	}
	m.CPU = stats.CPU.Usage.Total
	m.Memory = stats.Memory.Usage
	m.PIDs = stats.PIDs.Current
	return m, nil
}
