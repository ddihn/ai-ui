BINARY := bin/ai-web
SWAG := go run github.com/swaggo/swag/cmd/swag@v1.16.6

.PHONY: build build-linux run test lint swag clean

build:
	go build -o $(BINARY) ./cmd/ai-web

# Ubuntu amd64 binary for the integration VM
build-linux:
	GOOS=linux GOARCH=amd64 CGO_ENABLED=0 go build -o $(BINARY)-linux-amd64 ./cmd/ai-web

# Loads .env when present, then runs AI-Web
run: build
	@set -a; [ -f .env ] && . ./.env; set +a; ./$(BINARY)

test:
	go test ./...

lint:
	golangci-lint run ./...

# Regenerates api/docs/swagger.json and swagger.yaml (the API contract)
swag:
	$(SWAG) init -g cmd/ai-web/main.go -o api/docs --outputTypes json,yaml --parseInternal

clean:
	rm -rf bin
