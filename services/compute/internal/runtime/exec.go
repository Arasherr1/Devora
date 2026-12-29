package runtime

import (
	"bufio"
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"strconv"
	"time"

	p "devora.local/compute/internal/protocol"
)

const helper = "/usr/local/bin/devora-workspace"

type stream struct {
	net.Conn
	d         *Docker
	id        string
	reader    *bufio.Reader
	tty       bool
	remaining int
}

// Docker multiplexes stdout and stderr with an eight-byte prefix unless TTY
// mode was requested. Keep only stdout, without allocating a remote frame.
func (s *stream) Read(out []byte) (int, error) {
	if s.tty {
		return s.reader.Read(out)
	}
	for s.remaining == 0 {
		var header [8]byte
		if _, err := io.ReadFull(s.reader, header[:]); err != nil {
			return 0, err
		}
		size := int(binary.BigEndian.Uint32(header[4:]))
		if size > 16<<20 || size < 0 {
			return 0, ErrInvalid
		}
		switch header[0] {
		case 1:
			s.remaining = size
		case 2:
			if _, err := s.reader.Discard(size); err != nil {
				return 0, err
			}
		default:
			return 0, ErrInvalid
		}
	}
	n, err := s.reader.Read(out[:min(len(out), s.remaining)])
	s.remaining -= n
	return n, err
}

func (s *stream) Resize(ctx context.Context, cols, rows int) error {
	if cols < 2 || cols > 512 || rows < 2 || rows > 256 {
		return ErrInvalid
	}
	path := fmt.Sprintf("/exec/%s/resize?h=%d&w=%d", s.id, rows, cols)
	return s.d.request(ctx, "POST", path, nil, nil)
}
func (s *stream) ExitStatus(ctx context.Context) int {
	var state struct {
		Running  bool
		ExitCode int
	}
	if s.d.request(ctx, "GET", "/exec/"+s.id+"/json", nil, &state) != nil || state.Running {
		return -1
	}
	return state.ExitCode
}

func (d *Docker) attach(ctx context.Context, id string, tty bool, command ...string) (*stream, error) {
	w, err := d.Status(ctx, id)
	if err != nil {
		return nil, err
	}
	if !w.Running {
		return nil, ErrConflict
	}
	var exec struct{ ID string }
	cfg := object{"AttachStdout": true, "AttachStderr": true, "AttachStdin": true, "Tty": tty, "User": "1000:1000", "WorkingDir": "/workspace", "Cmd": command}
	if err = d.request(ctx, "POST", "/containers/"+name(id)+"/exec", cfg, &exec); err != nil {
		return nil, err
	}
	if !validID.MatchString(exec.ID) {
		return nil, ErrInvalid
	}

	conn, err := dial(ctx, d.cfg.Socket)
	if err != nil {
		return nil, ErrUnavailable
	}
	connected := false
	defer func() {
		if !connected {
			conn.Close()
		}
	}()
	conn.SetDeadline(time.Now().Add(6 * time.Second))
	payload, _ := json.Marshal(object{"Detach": false, "Tty": tty})
	req, err := http.NewRequestWithContext(ctx, "POST", baseURL+"/exec/"+exec.ID+"/start", bytes.NewReader(payload))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Connection", "Upgrade")
	req.Header.Set("Upgrade", "tcp")
	if err = req.Write(conn); err != nil {
		return nil, ErrUnavailable
	}
	reader := bufio.NewReader(conn)
	resp, err := http.ReadResponse(reader, req)
	if err != nil || resp.StatusCode != 101 {
		return nil, ErrUnavailable
	}
	conn.SetDeadline(time.Time{})
	connected = true
	return &stream{Conn: conn, d: d, id: exec.ID, reader: reader, tty: tty}, nil
}

func (d *Docker) Call(ctx context.Context, id, domain string, r p.Request) (p.Response, error) {
	if domain != "files" && domain != "git" && domain != "import" {
		return p.Response{}, ErrInvalid
	}
	s, err := d.attach(ctx, id, false, helper, domain)
	if err != nil {
		return p.Response{}, err
	}
	defer s.Close()
	s.SetDeadline(time.Now().Add(48 * time.Second))
	stop := context.AfterFunc(ctx, func() { s.Close() })
	defer stop()
	if domain == "import" {
		if len(r.Archive) == 0 || len(r.Archive) > p.MaxArchive {
			return p.Response{}, ErrInvalid
		}
		if err = binary.Write(s, binary.BigEndian, uint32(len(r.Archive))); err == nil {
			_, err = s.Write(r.Archive)
		}
	} else {
		err = json.NewEncoder(s).Encode(r)
	}
	if err != nil {
		return p.Response{}, ErrUnavailable
	}
	// Never publish arbitrary fields or status codes supplied by workspace code.
	var response struct {
		Status int
		Result json.RawMessage
		Error  string
	}
	dec := json.NewDecoder(io.LimitReader(s, p.MaxResponse))
	if err = dec.Decode(&response); err != nil {
		return p.Response{}, ErrUnavailable
	}
	switch response.Status {
	case 200:
		if len(response.Result) > 0 {
			return p.Success(response.Result), nil
		}
	case 400, 403, 404, 409, 413, 415, 422, 504:
		if len(response.Error) < 256 {
			return p.Fail(response.Status, response.Error), nil
		}
	}
	return p.Response{}, ErrUnavailable
}

func (d *Docker) Shell(ctx context.Context, id string) (Terminal, error) {
	return d.attach(ctx, id, true, "/usr/bin/timeout", "--foreground", "--kill-after=5s", "2h", "/bin/bash", "--noprofile", "--norc", "-i")
}

func (d *Docker) Forward(ctx context.Context, id string, port int) (net.Conn, error) {
	if port < 1024 || port > 65535 {
		return nil, ErrInvalid
	}
	return d.attach(ctx, id, false, helper, "forward", strconv.Itoa(port))
}

// Language executes a fixed, image-owned server. No package lookup or command
// resolution is performed against the workspace. Bound process lifetime even
// if a client disconnects while the language service is still computing.
func (d *Docker) Language(ctx context.Context, id, language string) (net.Conn, error) {
	if language != "typescript" && language != "javascript" {
		return nil, ErrInvalid
	}
	return d.attach(ctx, id, false, "/usr/bin/timeout", "--kill-after=5s", "2h", "/usr/local/bin/node", "--max-old-space-size=256", "/opt/devora/main.mts", language)
}
