BINARY := bin/ai-web
SWAG := go run github.com/swaggo/swag/cmd/swag@v1.16.6

.PHONY: build run test lint swag clean

build:
	go build -o $(BINARY) ./cmd/ai-web

# Loads .env when present, then runs AI-Web
run: build
	@set -a; [ -f .env ] && . ./.env; set +a; ./$(BINARY)

test:
	go test ./...

lint:
	golangci-lint run ./...

swag:
	$(SWAG) init -g cmd/ai-web/main.go -o api/docs --parseInternal

clean:
	rm -rf bin
