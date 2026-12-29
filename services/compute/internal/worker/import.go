package worker

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"errors"
	"io"
	"os"
	"path"
	"slices"
	"strings"

	p "devora.local/compute/internal/protocol"
)

const (
	maxExpanded = 64 << 20
	maxEntries  = 10000
)

type member struct {
	name string
	mode os.FileMode
	data []byte
}
type archive struct {
	files []member
	dirs  map[string]bool
	size  int64
}

var invalidArchive = errors.New("invalid repository archive")

// Validate the whole stream, including the gzip checksum, before creating
// anything. Parse only the final names resolved by archive/tar (PAX included).
func parse(data []byte) (*archive, error) {
	if len(data) > p.MaxArchive {
		return nil, p.ErrTooLarge
	}
	input := bytes.NewReader(data)
	gz, err := gzip.NewReader(input)
	if err != nil {
		return nil, invalidArchive
	}
	defer gz.Close()
	gz.Multistream(false)
	expanded := &io.LimitedReader{R: gz, N: maxExpanded + 1}
	reader := tar.NewReader(expanded)
	result := &archive{dirs: make(map[string]bool)}
	seen := make(map[string]bool)
	prefix := ""
	for count := 0; ; count++ {
		h, err := reader.Next()
		if expanded.N <= 0 {
			return nil, p.ErrTooLarge
		}
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, invalidArchive
		}
		if count >= maxEntries || h.Size > p.MaxArchive {
			return nil, p.ErrTooLarge
		}
		// Git archive may start with a global PAX commit comment.
		if count == 0 && h.Typeflag == tar.TypeXGlobalHeader && len(h.PAXRecords) == 1 && h.PAXRecords["comment"] != "" {
			continue
		}
		directory := h.Typeflag == tar.TypeDir
		if !directory && h.Typeflag != tar.TypeReg || h.Linkname != "" || directory && h.Size != 0 {
			return nil, invalidArchive
		}
		for key := range h.PAXRecords {
			if strings.HasPrefix(key, "GNU.sparse") {
				return nil, invalidArchive
			}
		}
		name := h.Name
		if directory {
			name = strings.TrimSuffix(name, "/")
		}
		if !valid(name) || strings.ContainsAny(name, ":\t") || strings.Count(name, "/") > 64 {
			return nil, invalidArchive
		}
		top, relative, hasPath := strings.Cut(name, "/")
		if prefix == "" {
			prefix = top
		}
		if top != prefix || !hasPath && !directory {
			return nil, invalidArchive
		}
		if _, ok := seen[relative]; ok {
			return nil, invalidArchive
		}
		seen[relative] = directory
		if relative == "" {
			continue
		}
		for parent := path.Dir(relative); parent != "."; parent = path.Dir(parent) {
			if dir, ok := seen[parent]; ok && !dir {
				return nil, invalidArchive
			}
			result.dirs[parent] = true
		}
		if len(result.dirs)+len(result.files) >= maxEntries {
			return nil, p.ErrTooLarge
		}
		if directory {
			result.dirs[relative] = true
			continue
		}
		if result.dirs[relative] {
			return nil, invalidArchive
		}
		if h.Size < 0 || h.Size > maxExpanded-result.size {
			return nil, p.ErrTooLarge
		}
		f := member{name: relative, mode: 0644, data: make([]byte, h.Size)}
		if h.Mode&0111 != 0 {
			f.mode = 0755
		}
		if _, err = io.ReadFull(reader, f.data); err != nil {
			return nil, invalidArchive
		}
		result.files = append(result.files, f)
		result.size += h.Size
	}
	// Consume only tar padding after the end marker. Disallow additional gzip
	// members and trailing payloads, even after a syntactically valid first tar.
	var buf [4096]byte
	for {
		n, err := expanded.Read(buf[:])
		if expanded.N <= 0 {
			return nil, p.ErrTooLarge
		}
		if len(bytes.Trim(buf[:n], "\x00")) != 0 {
			return nil, invalidArchive
		}
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, invalidArchive
		}
	}
	if input.Len() != 0 || len(result.files) == 0 {
		return nil, invalidArchive
	}
	return result, nil
}

func Import(root *os.Root, data []byte) p.Response {
	dir, err := root.Open(".")
	if err != nil {
		return fileError(err)
	}
	defer dir.Close()
	if _, err = dir.ReadDir(1); !errors.Is(err, io.EOF) {
		return p.Fail(409, "Import requires an empty workspace")
	}
	contents, err := parse(data)
	if errors.Is(err, p.ErrTooLarge) {
		return p.Fail(413, "Repository archive exceeds import limits")
	}
	if err != nil {
		return p.Fail(422, "Invalid or unsafe repository archive")
	}

	// Track only entries created by this invocation. Never overwrite existing
	// names or recursively remove content after an interrupted transfer.
	type created struct {
		name string
		info os.FileInfo
	}
	var owned []created
	committed := false
	defer func() {
		if committed {
			return
		}
		for _, entry := range slices.Backward(owned) {
			if info, e := root.Lstat(entry.name); e == nil && os.SameFile(info, entry.info) {
				root.Remove(entry.name)
			}
		}
	}()
	dirs := make([]string, 0, len(contents.dirs))
	for name := range contents.dirs {
		dirs = append(dirs, name)
	}
	slices.Sort(dirs)
	for _, name := range dirs {
		if err = root.Mkdir(name, 0755); err != nil {
			return fileError(err)
		}
		info, err := root.Lstat(name)
		if err != nil {
			return fileError(err)
		}
		owned = append(owned, created{name, info})
	}
	for _, item := range contents.files {
		f, err := root.OpenFile(item.name, os.O_CREATE|os.O_EXCL|os.O_WRONLY, item.mode)
		if err != nil {
			return fileError(err)
		}
		info, err := f.Stat()
		if err == nil {
			owned = append(owned, created{item.name, info})
			_, err = f.Write(item.data)
		}
		if err == nil {
			err = f.Sync()
		}
		if e := f.Close(); err == nil {
			err = e
		}
		if err != nil {
			return fileError(err)
		}
	}
	if err = dir.Sync(); err != nil {
		return fileError(err)
	}
	committed = true
	return p.Success(map[string]any{"files": len(contents.files), "bytes": contents.size})
}
