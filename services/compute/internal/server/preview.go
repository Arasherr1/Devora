package server

import (
	"context"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strconv"
	"strings"
	"time"

	p "devora.local/compute/internal/protocol"
)

func (n *node) preview(w http.ResponseWriter, r *http.Request) {
	port, err := strconv.Atoi(r.PathValue("port"))
	if err != nil || port < 1024 || port > 65535 || r.Method == "CONNECT" || r.Method == "TRACE" {
		bad(w)
		return
	}
	id := r.PathValue("id")
	path := "/" + r.PathValue("path")
	// The URL only supplies HTTP Host. Dial always enters this workspace's
	// network namespace via Docker exec and connects to 127.0.0.1 there.
	target := &url.URL{Scheme: "http", Host: "127.0.0.1:" + strconv.Itoa(port)}
	proxy := &httputil.ReverseProxy{
		Rewrite: func(pr *httputil.ProxyRequest) {
			pr.Out.URL.Path = path
			pr.Out.URL.RawPath = ""
			pr.SetURL(target)
			h := pr.Out.Header
			for key := range h {
				switch strings.ToLower(key) {
				case "accept", "accept-encoding", "accept-language", "content-type", "content-length", "user-agent", "range", "if-none-match", "if-modified-since", "cache-control", "connection", "upgrade", "sec-websocket-key", "sec-websocket-version", "sec-websocket-protocol", "sec-websocket-extensions":
				default:
					h.Del(key)
				}
			}
			pr.Out.Trailer = nil
		},
		ModifyResponse: func(resp *http.Response) error {
			for _, key := range []string{"Set-Cookie", "Clear-Site-Data", "Access-Control-Allow-Origin", "Access-Control-Allow-Credentials", "Service-Worker-Allowed", "Alt-Svc", "WWW-Authenticate"} {
				resp.Header.Del(key)
			}
			resp.Header.Set("Referrer-Policy", "no-referrer")
			resp.Header.Set("X-Content-Type-Options", "nosniff")
			return nil
		},
		Transport: &http.Transport{
			DialContext:       func(ctx context.Context, _, _ string) (net.Conn, error) { return n.engine.Forward(ctx, id, port) },
			DisableKeepAlives: true, ResponseHeaderTimeout: 10 * time.Second, MaxResponseHeaderBytes: 32 << 10,
		},
		ErrorLog: log.New(io.Discard, "", 0),
		ErrorHandler: func(w http.ResponseWriter, _ *http.Request, _ error) {
			reply(w, p.Fail(502, "Preview unavailable"), nil)
		},
	}
	proxy.ServeHTTP(w, r)
}
