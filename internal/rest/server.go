// Package rest is the AI-Web HTTP server: the web console, its readiness endpoint,
// and the allow-listed forwarding of console calls to AI-Infra and AI-App.
package rest

import (
	"context"
	"fmt"
	"io/fs"
	"net"
	"net/http"
	"sync/atomic"
	"time"

	"github.com/labstack/echo/v4"
	"github.com/labstack/echo/v4/middleware"
	"github.com/rs/zerolog/log"

	"github.com/cloud-barista/ai-ui/internal/config"
	"github.com/cloud-barista/ai-ui/internal/upstream"
)

const (
	readyzPath  = "/aiweb/readyz"
	apiPrefix   = "/aiweb/api"
	statusPath  = apiPrefix + "/status"
	infraPrefix = apiPrefix + "/infra"
	aiappPrefix = apiPrefix + "/aiapp"

	shutdownTimeout = 10 * time.Second
)

// Server is the AI-Web HTTP server.
type Server struct {
	cfg   *config.Config
	echo  *echo.Echo
	infra *upstream.Target
	aiapp *upstream.Target
	ready atomic.Bool
}

// New builds the server: middleware, routes and the embedded web console.
func New(cfg *config.Config, console fs.FS) *Server {
	e := echo.New()
	e.HideBanner = true
	e.HidePort = true

	s := &Server{
		cfg:   cfg,
		echo:  e,
		infra: upstream.NewBasicAuthTarget("AI-Infra", cfg.InfraURL, cfg.InfraUsername, cfg.InfraPassword),
		aiapp: upstream.NewBearerTarget("AI-App", cfg.AIAppURL, cfg.AIAppToken),
	}

	e.Use(middleware.Recover())
	e.Use(requestLogger())
	e.Use(hostGuard(cfg.AllowedHosts))
	e.Use(secureHeaders())
	if cfg.AuthEnabled() {
		e.Use(basicAuth(cfg.Username, cfg.Password))
	}
	e.Use(sameOriginGuard())
	e.Use(noCache())

	e.GET(readyzPath, s.RestGetReadyz)
	e.GET(statusPath, s.RestGetStatus)
	s.registerForwards(infraPrefix, s.infra, infraRoutes, cfg.InfraCreateMode == config.InfraCreateReview)
	s.registerForwards(aiappPrefix, s.aiapp, aiappRoutes, false)
	e.StaticFS("/", console)

	return s
}

// Start listens, marks AI-Web ready, and serves until ctx is cancelled.
func (s *Server) Start(ctx context.Context) error {
	ln, err := net.Listen("tcp", s.cfg.Listen)
	if err != nil {
		return fmt.Errorf("failed to listen on %s: %w", s.cfg.Listen, err)
	}

	srv := &http.Server{
		Handler:           s.echo,
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       10 * time.Minute,                    // application uploads can be large
		WriteTimeout:      s.cfg.UpstreamTimeout + writeMargin, // forwarded routes set their own deadline
		IdleTimeout:       2 * time.Minute,
	}

	errCh := make(chan error, 1)
	go func() { errCh <- srv.Serve(ln) }()

	s.ready.Store(true)
	log.Info().Str("listen", ln.Addr().String()).Str("infraCreateMode", string(s.cfg.InfraCreateMode)).
		Bool("auth", s.cfg.AuthEnabled()).Msg("AI-Web is ready")

	select {
	case err := <-errCh:
		s.ready.Store(false)
		return fmt.Errorf("AI-Web server stopped: %w", err)
	case <-ctx.Done():
		s.ready.Store(false)
		shutdownCtx, cancel := context.WithTimeout(context.Background(), shutdownTimeout)
		defer cancel()
		if err := srv.Shutdown(shutdownCtx); err != nil {
			return fmt.Errorf("failed to shut down AI-Web: %w", err)
		}
		return nil
	}
}
