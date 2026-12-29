DOCKER ?= docker --host=unix:///var/run/docker.sock
IMAGE ?= devora-workspace:local

.PHONY: image test test-integration
image:
	CGO_ENABLED=0 GOOS=linux go build -trimpath -o .build/workspace ./cmd/workspace
	$(DOCKER) build -t $(IMAGE) .

test:
	go test -race ./...
	go vet ./...

test-integration: image
	COMPUTE_INTEGRATION=1 COMPUTE_IMAGE=$(IMAGE) go test -race -count=1 ./...
