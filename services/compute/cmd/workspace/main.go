// The helper is invoked only via Docker exec, never over a listening port.
package main

import (
	"encoding/binary"
	"encoding/json"
	"io"
	"net"
	"os"
	"strconv"
	"time"

	p "devora.local/compute/internal/protocol"
	"devora.local/compute/internal/worker"
)

func main() {
	if len(os.Args) == 3 && os.Args[1] == "forward" {
		forward(os.Args[2])
		return
	}
	if len(os.Args) != 2 {
		os.Exit(2)
	}
	var req p.Request
	if os.Args[1] == "import" {
		var length uint32
		if binary.Read(os.Stdin, binary.BigEndian, &length) != nil || length == 0 || length > p.MaxArchive {
			os.Exit(2)
		}
		req.Archive = make([]byte, length)
		if _, err := io.ReadFull(os.Stdin, req.Archive); err != nil {
			os.Exit(2)
		}
	} else {
		dec := json.NewDecoder(io.LimitReader(os.Stdin, p.MaxResponse))
		dec.DisallowUnknownFields()
		if dec.Decode(&req) != nil {
			os.Exit(2)
		}
	}
	var resp p.Response
	switch os.Args[1] {
	case "files", "import":
		root, err := os.OpenRoot("/workspace")
		if err != nil {
			os.Exit(1)
		}
		defer root.Close()
		if os.Args[1] == "import" {
			resp = worker.Import(root, req.Archive)
		} else {
			resp = worker.Files(root, req)
		}
	case "git":
		resp = worker.Git(req, os.Getenv("DEVORA_EGRESS") == "enabled")
	default:
		os.Exit(2)
	}
	if json.NewEncoder(os.Stdout).Encode(resp) != nil {
		os.Exit(1)
	}
}

func forward(port string) {
	n, err := strconv.Atoi(port)
	if err != nil || n < 1024 || n > 65535 {
		os.Exit(2)
	}
	conn, err := net.DialTimeout("tcp4", "127.0.0.1:"+strconv.Itoa(n), 3*time.Second)
	if err != nil {
		os.Exit(1)
	}
	defer conn.Close()
	conn.SetDeadline(time.Now().Add(15 * time.Minute))
	go func() { io.Copy(conn, os.Stdin); conn.Close() }()
	io.Copy(os.Stdout, conn)
}
