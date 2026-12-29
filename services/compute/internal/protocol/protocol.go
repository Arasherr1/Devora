// Package protocol contains the bounded wire contract shared with the helper
// process. Messages cross a trust boundary in both directions.
package protocol

import "errors"

const (
	MaxArchive  = 8 << 20
	MaxFile     = 1024 * 1024
	MaxRequest  = 2 * MaxFile
	MaxResponse = 7 * MaxFile // UTF-8 JSON may escape a byte as six characters.
	PageSize    = 200
)

type Request struct {
	Archive    []byte  `json:"-"`
	Action     string  `json:"action"`
	Path       string  `json:"path,omitempty"`
	To         string  `json:"to,omitempty"`
	Content    string  `json:"content,omitempty"`
	Revision   *string `json:"revision,omitempty"`
	Offset     int     `json:"offset,omitempty"`
	Message    string  `json:"message,omitempty"`
	Branch     string  `json:"branch,omitempty"`
	Repository string  `json:"repository,omitempty"`
	Staged     bool    `json:"staged,omitempty"`
}

type Response struct {
	Status int    `json:"status"`
	Result any    `json:"result,omitempty"`
	Error  string `json:"error,omitempty"`
}

func Fail(status int, message string) Response { return Response{Status: status, Error: message} }
func Success(result any) Response              { return Response{Status: 200, Result: result} }

var ErrTooLarge = errors.New("limit exceeded")

type Usage struct {
	LogicalBytes int64 `json:"logicalBytes"`
	Files        int   `json:"files"`
	Complete     bool  `json:"complete"`
}
