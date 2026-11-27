// Command ai-web runs the AI-MCMP web console (AI-Web).
//
// @title AI-MCMP AI-Web API
// @version 0.1.0
// @description Web console of AI-MCMP. Console calls under /aiweb/api/infra and /aiweb/api/aiapp
// @description are forwarded to the AI-Infra and AI-App REST APIs (see their Swagger for the contracts).
// @license.name Apache 2.0
// @license.url http://www.apache.org/licenses/LICENSE-2.0.html
// @BasePath /
package main

import (
	"context"
	"os"
	"os/signal"
	"syscall"

	"github.com/rs/zerolog"
	"github.com/rs/zerolog/log"

	"github.com/cloud-barista/ai-ui/internal/config"
	"github.com/cloud-barista/ai-ui/internal/rest"
	"github.com/cloud-barista/ai-ui/web"
)

func main() {
	log.Logger = log.Output(zerolog.ConsoleWriter{Out: os.Stderr})

	cfg, err := config.Load()
	if err != nil {
		log.Fatal().Err(err).Msg("Invalid configuration")
	}
	lvl, err := zerolog.ParseLevel(cfg.LogLevel)
	if err != nil {
		log.Fatal().Err(err).Str("logLevel", cfg.LogLevel).Msg("Invalid AIWEB_LOG_LEVEL")
	}
	zerolog.SetGlobalLevel(lvl)

	for name, u := range map[string]string{"AI-Infra": cfg.InfraURL, "AI-App": cfg.AIAppURL} {
		if config.IsPlainHTTPRemote(u) {
			log.Warn().Str("target", name).Msg("Credentials go unencrypted over HTTP to another host; use HTTPS or run on the same host")
		}
	}

	console, err := web.Console()
	if err != nil {
		log.Fatal().Err(err).Msg("Failed to load the web console")
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	log.Info().Str("infraURL", cfg.InfraURL).Str("aiappURL", cfg.AIAppURL).Msg("Starting AI-Web")
	if err := rest.New(cfg, console).Start(ctx); err != nil {
		log.Fatal().Err(err).Msg("AI-Web stopped")
	}
}
