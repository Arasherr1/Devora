DOCKER ?= docker --host=unix:///var/run/docker.sock
IMAGE ?= devora-workspace:local

.PHONY: image test test-integration
image:
	CGO_ENABLED=0 GOOS=linux go build -trimpath -o .build/workspace ./cmd/workspace
	../../node_modules/.bin/tsc --noEmit --strict --target es2022 --module nodenext --allowImportingTsExtensions --skipLibCheck lsp/*.mts
	mkdir -p .build/node_modules/typescript/lib
	cd ../../node_modules/typescript && cp package.json LICENSE.txt ThirdPartyNoticeText.txt "$(CURDIR)/.build/node_modules/typescript/"
	cd ../../node_modules/typescript/lib && cp lib.*.d.ts lib.d.ts typescript.js "$(CURDIR)/.build/node_modules/typescript/lib/"
	$(DOCKER) build -t $(IMAGE) .

test:
	go test -race ./...
	go vet ./...

test-integration: image
	COMPUTE_INTEGRATION=1 COMPUTE_IMAGE=$(IMAGE) go test -race -count=1 ./...
