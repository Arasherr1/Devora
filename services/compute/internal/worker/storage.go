package worker

import (
	"errors"
	"io"
	"os"
	"path"
	"syscall"
	"time"

	p "devora.local/compute/internal/protocol"
)

// Logical bytes, including Git objects. This is a bounded observation for
// planning, never a substitute for a filesystem quota or a trusted meter.
func storage(root *os.Root) p.Response {
	var usage p.Usage
	deadline := time.Now().Add(3 * time.Second)
	visited := 0
	var walk func(string, int) error
	walk = func(name string, depth int) error {
		if depth > 64 || time.Now().After(deadline) {
			return p.ErrTooLarge
		}
		dir, err := root.OpenFile(name, os.O_RDONLY|syscall.O_DIRECTORY|syscall.O_NOFOLLOW, 0)
		if err != nil {
			return err
		}
		defer dir.Close()
		for {
			entries, err := dir.ReadDir(128)
			if errors.Is(err, io.EOF) {
				return nil
			}
			if err != nil {
				return err
			}
			visited += len(entries)
			if visited > 100000 || time.Now().After(deadline) {
				return p.ErrTooLarge
			}
			for _, entry := range entries {
				target := path.Join(name, entry.Name())
				info, err := root.Lstat(target)
				if err != nil {
					return err
				}
				switch {
				case info.Mode().IsRegular():
					usage.LogicalBytes += info.Size()
					usage.Files++
				case info.IsDir():
					if err = walk(target, depth+1); err != nil {
						return err
					}
				}
			}
		}
	}
	usage.Complete = walk(".", 0) == nil
	return p.Success(usage)
}
