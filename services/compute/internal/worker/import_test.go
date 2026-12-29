package worker

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	p "devora.local/compute/internal/protocol"
	"os"
	"strings"
	"testing"
)

func tarball(t *testing.T, names ...string) []byte {
	t.Helper()
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	for _, name := range names {
		h := &tar.Header{Name: name, Mode: 07777, Typeflag: tar.TypeReg, Size: 2}
		if strings.HasSuffix(name, "/") {
			h.Typeflag = tar.TypeDir
			h.Size = 0
		}
		if name == "pkg/link" {
			h.Typeflag = tar.TypeSymlink
			h.Linkname = "/tmp"
			h.Size = 0
		}
		if name == "pkg/device" {
			h.Typeflag = tar.TypeChar
			h.Size = 0
		}
		if name == "pkg/big" {
			h.Size = p.MaxArchive + 1
		}
		if err := tw.WriteHeader(h); err != nil {
			t.Fatal(err)
		}
		if _, err := tw.Write(bytes.Repeat([]byte{'a'}, int(h.Size))); err != nil {
			t.Fatal(err)
		}
	}
	if tw.Close() != nil || gz.Close() != nil {
		t.Fatal("fixture failed")
	}
	return buf.Bytes()
}

func TestImport(t *testing.T) {
	root := fixture(t)
	payload := tarball(t, "repo-id/", "repo-id/src/", "repo-id/src/app", "repo-id/README")
	if r := Import(root, payload); r.Status != 200 {
		t.Fatal(r)
	}
	b, err := root.ReadFile("src/app")
	if err != nil || string(b) != "aa" {
		t.Fatal(err)
	}
	info, err := root.Lstat("src/app")
	if err != nil || info.Mode()&(os.ModeSetuid|os.ModeSetgid) != 0 {
		t.Fatal("unsafe permissions")
	}
	if r := Import(root, payload); r.Status != 409 {
		t.Fatal(r)
	}
}

func TestRejectUnsafeArchive(t *testing.T) {
	root := fixture(t)
	for _, name := range []string{"pkg/../escape", "/pkg/abs", "pkg/.git/config", "pkg/link", "pkg/device", "pkg/first", "other/path", "pkg/first/nested", "pkg/name\\file", "pkg//file", "pkg/big"} {
		if r := Import(root, tarball(t, "pkg/first", name)); r.Status != 422 && r.Status != 413 {
			t.Fatalf("accepted %q (%d)", name, r.Status)
		}
		if _, err := root.Lstat("first"); !os.IsNotExist(err) {
			t.Fatal("invalid import left a file")
		}
	}
	valid := tarball(t, "pkg/first")
	for _, payload := range [][]byte{valid[:len(valid)-1], append(valid, valid...), make([]byte, p.MaxArchive+1)} {
		if r := Import(root, payload); r.Status != 422 && r.Status != 413 {
			t.Fatal("invalid gzip accepted")
		}
	}
}
