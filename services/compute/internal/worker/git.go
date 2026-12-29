package worker

import (
	"bytes"
	"context"
	"errors"
	"os/exec"
	"regexp"
	"strings"
	"time"

	p "devora.local/compute/internal/protocol"
)

type limited struct {
	bytes.Buffer
	exceeded bool
}

func (b *limited) Write(data []byte) (int, error) {
	if b.Len()+len(data) > p.MaxFile {
		b.exceeded = true
		return 0, p.ErrTooLarge
	}
	return b.Buffer.Write(data)
}

var branch = regexp.MustCompile(`^[a-zA-Z0-9_][a-zA-Z0-9_.\-/]{0,127}$`)
var repository = regexp.MustCompile(`^https://github\.com/[a-zA-Z0-9][a-zA-Z0-9-]{0,38}/[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,103}$`)

func Git(r p.Request, network bool) p.Response {
	args := []string{"--no-pager", "--literal-pathspecs", "-c", "color.ui=false", "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "user.name=Devora Developer", "-c", "user.email=devora@localhost", "-c", "commit.gpgSign=false", "-c", "credential.helper=", "-c", "protocol.allow=never", "-c", "protocol.https.allow=always", "-c", "http.followRedirects=false"}
	if r.Path != "" && !valid(r.Path) {
		return p.Fail(400, "Invalid Git path")
	}
	if r.Branch != "" && (!branch.MatchString(r.Branch) || strings.Contains(r.Branch, "..")) {
		return p.Fail(400, "Invalid branch")
	}
	switch r.Action {
	case "init":
		args = append(args, "init", "-b", "main")
	case "branches":
		args = append(args, "branch", "--list", "--no-color")
	case "branch", "switch":
		if r.Branch == "" {
			return p.Fail(400, "Branch required")
		}
		args = append(args, "switch")
		if r.Action == "branch" {
			args = append(args, "-c")
		}
		args = append(args, r.Branch)
	case "status":
		args = append(args, "status", "--short", "--branch")
	case "diff":
		args = append(args, "diff", "--no-ext-diff", "--no-textconv")
		if r.Staged {
			args = append(args, "--cached")
		}
		if r.Path != "" {
			args = append(args, "--", r.Path)
		}
	case "stage", "unstage":
		if r.Action == "stage" {
			args = append(args, "add", "-A")
		} else {
			args = append(args, "reset", "-q")
		}
		name := r.Path
		if name == "" {
			name = "."
		}
		args = append(args, "--", name)
	case "commit":
		if strings.TrimSpace(r.Message) == "" || len(r.Message) > 4096 {
			return p.Fail(400, "Commit message required, maximum 4096 bytes")
		}
		args = append(args, "commit", "-m", r.Message)
	case "log":
		args = append(args, "log", "-40", "--oneline", "--decorate")
	case "clone", "fetch", "pull", "push":
		if !network {
			return p.Fail(403, "Workspace network is disabled")
		}
		if !repository.MatchString(r.Repository) {
			return p.Fail(400, "A public GitHub HTTPS URL is required")
		}
		args = append(args, r.Action)
		switch r.Action {
		case "clone":
			args = append(args, "--no-recurse-submodules", "--depth=1")
			if r.Branch != "" {
				args = append(args, "--branch", r.Branch)
			}
			args = append(args, "--", r.Repository, ".")
		case "pull", "fetch", "push":
			if r.Branch == "" {
				return p.Fail(400, "Branch required")
			}
			if r.Action == "pull" {
				args = append(args, "--ff-only")
			}
			args = append(args, "--", r.Repository, r.Branch)
		}
	default:
		return p.Fail(400, "Unknown Git action")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 40*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "/usr/bin/git", args...)
	cmd.Env = []string{"PATH=/usr/bin:/bin", "HOME=/tmp", "GIT_TERMINAL_PROMPT=0", "GIT_CONFIG_NOSYSTEM=1", "GIT_CONFIG_GLOBAL=/dev/null", "LANG=C.UTF-8"}
	buf := &limited{}
	cmd.Stdout = buf
	cmd.Stderr = buf
	cmd.WaitDelay = 2 * time.Second
	err := cmd.Run()
	if ctx.Err() != nil {
		return p.Fail(504, "Git operation timed out")
	}
	if buf.exceeded || errors.Is(err, p.ErrTooLarge) {
		return p.Fail(413, "Git output exceeds 1 MiB")
	}
	if err != nil {
		return p.Fail(422, "Git operation failed; inspect repository state in the terminal")
	}
	return p.Success(map[string]string{"output": buf.String()})
}
