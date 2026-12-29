package worker

import (
	"os"
	"strings"
	"testing"

	p "devora.local/compute/internal/protocol"
)

func fixture(t *testing.T) *os.Root {
	t.Helper()
	root, err := os.OpenRoot(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { root.Close() })
	return root
}

func TestFiles(t *testing.T) {
	root := fixture(t)
	call := func(r p.Request, want int) any {
		t.Helper()
		resp := Files(root, r)
		if resp.Status != want {
			t.Fatalf("unexpected status %d for %s (%s)", resp.Status, r.Action, resp.Error)
		}
		return resp.Result
	}
	call(p.Request{Action: "mkdir", Path: "src"}, 200)
	create := p.Request{Action: "write", Path: "src/hello.ts", Content: "const x = 1"}
	doc := call(create, 200).(Document)
	call(create, 409)
	call(p.Request{Action: "delete", Path: "src"}, 409)
	create.Revision = &doc.Revision
	create.Content = "const x = 2"
	changed := call(create, 200).(Document)
	call(create, 409)
	if changed == doc || changed.Revision == doc.Revision {
		t.Fatal("unchanged revision")
	}
	call(p.Request{Action: "rename", Path: doc.Path, To: "new.ts", Revision: &doc.Revision}, 409)
	call(p.Request{Action: "copy", Path: doc.Path, To: "copy.ts", Revision: &changed.Revision}, 200)
	call(p.Request{Action: "rename", Path: doc.Path, To: "copy.ts", Revision: &changed.Revision}, 409)
	call(p.Request{Action: "rename", Path: doc.Path, To: "new.ts", Revision: &changed.Revision}, 200)
	call(p.Request{Action: "read", Path: doc.Path}, 404)
	call(p.Request{Action: "delete", Path: "new.ts", Revision: &changed.Revision}, 200)
	call(p.Request{Action: "delete", Path: "src"}, 200)
	call(p.Request{Action: "write", Path: "large", Content: strings.Repeat("a", p.MaxFile+1)}, 413)
	call(p.Request{Action: "write", Path: "blob", Content: "a\x00b"}, 415)
}

func TestUnsafePaths(t *testing.T) {
	root := fixture(t)
	for _, path := range []string{"..", "../outside", "/etc/passwd", "./file", "a//b", "a/../secret", ".git/config", ".GIT", "\\path", "\x00", "a\nb"} {
		if resp := Files(root, p.Request{Action: "write", Path: path}); resp.Status != 400 {
			t.Fatalf("unsafe path %q: %d", path, resp.Status)
		}
	}
	if err := root.Symlink(t.TempDir(), "external"); err != nil {
		t.Fatal(err)
	}
	if err := root.Symlink("file", "alias"); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"external", "external/file", "alias"} {
		if resp := Files(root, p.Request{Action: "write", Path: path}); resp.Status != 403 {
			t.Fatalf("symlink %q: %d", path, resp.Status)
		}
	}
}

func TestGitPolicy(t *testing.T) {
	for _, r := range []p.Request{
		{Action: "clone", Repository: "file:///tmp/test"},
		{Action: "clone", Repository: "https://github.com/user/repo?token=bad"},
		{Action: "switch", Branch: "--force"},
		{Action: "stage", Path: "../secret"},
		{Action: "commit", Message: ""},
		{Action: "exec"},
	} {
		if res := Git(r, true); res.Status != 400 {
			t.Fatalf("%s: %d", r.Action, res.Status)
		}
	}
	if r := Git(p.Request{Action: "clone", Repository: "https://github.com/owner/repo"}, false); r.Status != 403 {
		t.Fatal(r.Status)
	}
}
