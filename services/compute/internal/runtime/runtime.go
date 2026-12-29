package runtime

import (
	"context"
	"errors"
	"net"

	p "devora.local/compute/internal/protocol"
)

var (
	ErrUnknown     = errors.New("workspace not found")
	ErrConflict    = errors.New("workspace state conflict")
	ErrCapacity    = errors.New("insufficient node capacity")
	ErrInvalid     = errors.New("invalid workspace configuration")
	ErrUnavailable = errors.New("runtime unavailable")
)

type Resources struct {
	CPU       int `json:"cpu"`
	MemoryMiB int `json:"memoryMiB"`
	PIDs      int `json:"pids"`
}

var Profiles = map[string]Resources{"small": {1, 2048, 128}, "standard": {2, 4096, 256}, "large": {4, 8192, 512}}

type Workspace struct {
	ID      string `json:"id"`
	Profile string `json:"profile"`
	Running bool   `json:"running"`
	State   string `json:"state"`
	Image   string `json:"image"`
}

type Terminal interface {
	net.Conn
	Resize(context.Context, int, int) error
	ExitStatus(context.Context) int
}

type Capacity struct {
	Limit    Resources `json:"limit"`
	Reserved Resources `json:"reserved"`
	Running  int       `json:"running"`
}

type Engine interface {
	Metrics(context.Context, string) (Metrics, error)
	Mode() string
	Status(context.Context, string) (Workspace, error)
	Capacity(context.Context) (Capacity, error)
	Change(context.Context, string, string, string) (Workspace, error)
	Call(context.Context, string, string, p.Request) (p.Response, error)
	Language(context.Context, string, string) (net.Conn, error)
	Shell(context.Context, string) (Terminal, error)
	Forward(context.Context, string, int) (net.Conn, error)
}
