// Package worker runs exclusively inside the workspace image. Even Git
// subprocesses and previews share the workspace's network and PID namespace.
package worker

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"sort"
	"strings"
	"syscall"
	"unicode/utf8"

	p "devora.local/compute/internal/protocol"
)

type Entry struct {
	Path     string `json:"path"`
	Name     string `json:"name"`
	Kind     string `json:"kind"`
	Size     int64  `json:"size"`
	Modified int64  `json:"modified"`
}

type Document struct {
	Path     string `json:"path"`
	Content  string `json:"content"`
	Revision string `json:"revision"`
}

func valid(name string) bool {
	if name == "" || len(name) > 1024 || !utf8.ValidString(name) || path.IsAbs(name) || path.Clean(name) != name || name == "." || strings.ContainsAny(name, "\\\x00\n\r") {
		return false
	}
	for _, part := range strings.Split(name, "/") {
		if part == ".." || strings.EqualFold(part, ".git") || len(part) > 255 {
			return false
		}
	}
	return true
}

// os.Root enforces containment even across a rename race. Explicitly reject
// symlinks as well, to avoid hidden aliases in the editor.
func inspect(root *os.Root, name string) (fs.FileInfo, error) {
	var info fs.FileInfo
	for i := 0; i <= len(name); i++ {
		if i != len(name) && name[i] != '/' {
			continue
		}
		item, err := root.Lstat(name[:i])
		if err != nil {
			return nil, err
		}
		if !item.IsDir() && !item.Mode().IsRegular() {
			return nil, fs.ErrPermission
		}
		info = item
	}
	return info, nil
}

func read(root *os.Root, name string) (Document, error) {
	f, err := root.OpenFile(name, os.O_RDONLY|syscall.O_NONBLOCK|syscall.O_NOFOLLOW, 0)
	if err != nil {
		return Document{}, err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() {
		return Document{}, fs.ErrPermission
	}
	data, err := io.ReadAll(io.LimitReader(f, p.MaxFile+1))
	if err != nil {
		return Document{}, err
	}
	if len(data) > p.MaxFile {
		return Document{}, p.ErrTooLarge
	}
	if bytes.IndexByte(data, 0) >= 0 || !utf8.Valid(data) {
		return Document{}, fs.ErrInvalid
	}
	return Document{name, string(data), fmt.Sprintf("%x", sha256.Sum256(data))}, nil
}

func list(root *os.Root, name string, offset int) p.Response {
	if offset < 0 || offset > 100000 {
		return p.Fail(400, "Invalid directory offset")
	}
	dir, err := root.OpenFile(name, os.O_RDONLY|syscall.O_DIRECTORY|syscall.O_NOFOLLOW, 0)
	if err != nil {
		return fileError(err)
	}
	defer dir.Close()
	entries := make([]Entry, 0, p.PageSize)
	skipped := 0
	for {
		batch, err := dir.ReadDir(128)
		if err != nil && !errors.Is(err, io.EOF) {
			return fileError(err)
		}
		for _, child := range batch {
			item := path.Join(name, child.Name())
			if !valid(item) || child.Type()&os.ModeSymlink != 0 {
				continue
			}
			info, e := root.Lstat(item)
			if e != nil || (!info.Mode().IsRegular() && !info.IsDir()) {
				continue
			}
			if skipped < offset {
				skipped++
				continue
			}
			if len(entries) == p.PageSize {
				return directory(entries, offset+p.PageSize)
			}
			kind := "file"
			if info.IsDir() {
				kind = "directory"
			}
			entries = append(entries, Entry{item, child.Name(), kind, info.Size(), info.ModTime().UnixMilli()})
		}
		if errors.Is(err, io.EOF) {
			break
		}
	}
	return directory(entries, 0)
}
func directory(entries []Entry, next int) p.Response {
	sort.Slice(entries, func(i, j int) bool {
		a, b := entries[i], entries[j]
		if a.Kind != b.Kind {
			return a.Kind < b.Kind
		}
		return a.Name < b.Name
	})
	return p.Success(map[string]any{"entries": entries, "nextOffset": next})
}

func fileError(err error) p.Response {
	switch {
	case errors.Is(err, fs.ErrNotExist):
		return p.Fail(404, "Path not found")
	case errors.Is(err, fs.ErrExist):
		return p.Fail(409, "Path already exists")
	case errors.Is(err, fs.ErrPermission):
		return p.Fail(403, "Unsafe or inaccessible path")
	case errors.Is(err, p.ErrTooLarge):
		return p.Fail(413, "File exceeds 1 MiB editor limit")
	case errors.Is(err, fs.ErrInvalid):
		return p.Fail(415, "Binary or non-UTF-8 file")
	case errors.Is(err, syscall.ENOTEMPTY):
		return p.Fail(409, "Directory must be empty")
	default:
		return p.Fail(422, "Filesystem operation failed")
	}
}

// Write through a sibling file with fsync, then atomically publish. Link is
// used for create-if-absent to avoid clobbering a concurrent shell creation.
func save(root *os.Root, name, content string, mode fs.FileMode, create bool) p.Response {
	if len(content) > p.MaxFile {
		return fileError(p.ErrTooLarge)
	}
	if strings.IndexByte(content, 0) >= 0 || !utf8.ValidString(content) {
		return fileError(fs.ErrInvalid)
	}
	tmp := path.Join(path.Dir(name), ".devora-"+rand.Text())
	f, err := root.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, mode.Perm())
	if err != nil {
		return fileError(err)
	}
	defer root.Remove(tmp)
	_, err = io.WriteString(f, content)
	if err == nil {
		err = f.Sync()
	}
	if e := f.Close(); err == nil {
		err = e
	}
	if err == nil {
		if create {
			err = root.Link(tmp, name)
		} else {
			err = root.Rename(tmp, name)
		}
	}
	if err != nil {
		return fileError(err)
	}
	dir, err := root.Open(path.Dir(name))
	if err != nil {
		return fileError(err)
	}
	defer dir.Close()
	if err = dir.Sync(); err != nil {
		return fileError(err)
	}
	return p.Success(Document{name, content, fmt.Sprintf("%x", sha256.Sum256([]byte(content)))})
}

func Files(root *os.Root, r p.Request) p.Response {
	if r.Action == "usage" {
		return storage(root)
	}
	if r.Action == "read" && (r.Path == "" || r.Path == ".") {
		return list(root, ".", r.Offset)
	}
	if !valid(r.Path) {
		return p.Fail(400, "Invalid workspace path")
	}
	info, err := inspect(root, r.Path)
	newPath := errors.Is(err, fs.ErrNotExist)
	if err != nil && !newPath {
		return fileError(err)
	}
	if r.Action == "mkdir" {
		if e := root.Mkdir(r.Path, 0755); e != nil {
			return fileError(e)
		}
		return p.Success(map[string]string{"path": r.Path})
	}
	if newPath {
		if r.Action != "write" {
			return fileError(err)
		}
		if r.Revision != nil {
			return p.Fail(409, "File was deleted")
		}
		return save(root, r.Path, r.Content, 0644, true)
	}
	var doc Document
	if !info.IsDir() {
		doc, err = read(root, r.Path)
		if err != nil {
			return fileError(err)
		}
		if r.Action != "read" && (r.Revision == nil || *r.Revision != doc.Revision) {
			return p.Fail(409, "File changed; reload before saving")
		}
	}
	switch r.Action {
	case "read":
		if info.IsDir() {
			return list(root, r.Path, r.Offset)
		}
		return p.Success(doc)
	case "write":
		if info.IsDir() {
			return p.Fail(409, "Expected a file")
		}
		return save(root, r.Path, r.Content, info.Mode(), false)
	case "delete":
		if err = root.Remove(r.Path); err != nil {
			return fileError(err)
		}
	case "rename", "copy":
		if !valid(r.To) {
			return p.Fail(400, "Invalid destination")
		}
		if _, e := inspect(root, r.To); !errors.Is(e, fs.ErrNotExist) {
			return p.Fail(409, "Destination exists or is unsafe")
		}
		if r.Action == "copy" {
			if info.IsDir() {
				return p.Fail(400, "Only individual files can be copied")
			}
			return save(root, r.To, doc.Content, info.Mode(), true)
		}
		if err = root.Rename(r.Path, r.To); err != nil {
			return fileError(err)
		}
	default:
		return p.Fail(400, "Unknown file operation")
	}
	return p.Success(map[string]bool{"ok": true})
}
