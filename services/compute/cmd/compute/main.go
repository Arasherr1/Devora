package main

import (
	"context"
	"errors"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"devora.local/compute/internal/runtime"
	"devora.local/compute/internal/server"
)

func env(name, value string) string {
	if v := os.Getenv(name); v != "" {
		return v
	}
	return value
}
func limit(name, value string) int {
	v, err := strconv.Atoi(env(name, value))
	if err != nil || v < 1 || v > 1<<20 {
		log.Fatal("invalid capacity setting")
	}
	return v
}

func main() {
	mode := os.Getenv("COMPUTE_MODE")
	if (mode != runtime.Local && mode != runtime.GVisor) || os.Getenv("NODE_ENV") == "production" {
		log.Fatal("explicit trusted-local or gvisor-evaluation mode required, production disabled")
	}
	addr := env("COMPUTE_ADDR", "127.0.0.1:7070")
	host, _, err := net.SplitHostPort(addr)
	if err != nil || !net.ParseIP(host).IsLoopback() {
		log.Fatal("compute must bind to a loopback address")
	}
	engine, err := runtime.NewDocker(runtime.Config{
		Mode:    mode,
		Socket:  env("COMPUTE_SOCKET", "/var/run/docker.sock"),
		Image:   env("COMPUTE_IMAGE", "devora-workspace:local"),
		Network: env("COMPUTE_NETWORK", "none"),
		Limit:   runtime.Resources{CPU: limit("CAPACITY_CORES", "2"), MemoryMiB: limit("CAPACITY_MB", "4096"), PIDs: limit("CAPACITY_PIDS", "256")},
	})
	if err != nil {
		log.Fatal("invalid Docker settings")
	}
	if err := engine.Check(context.Background()); err != nil {
		log.Fatal(err)
	}
	handler, err := server.New(engine, os.Getenv("COMPUTE_TOKEN"))
	if err != nil {
		log.Fatal("COMPUTE_TOKEN must contain at least 32 bytes")
	}
	svc := &http.Server{Addr: addr, Handler: handler, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 90 * time.Second, WriteTimeout: 95 * time.Second, IdleTimeout: 30 * time.Second, MaxHeaderBytes: 32 << 10}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	done := make(chan struct{})
	go func() {
		<-ctx.Done()
		timeout, stop := context.WithTimeout(context.Background(), 15*time.Second)
		defer stop()
		svc.Shutdown(timeout)
		close(done)
	}()
	log.Printf("%s compute listening at %s", mode, addr)
	if err = svc.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal("failed to start compute")
	}
	<-done
}
