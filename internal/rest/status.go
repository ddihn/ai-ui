package rest

import (
	"context"
	"io"
	"net/http"
	"sync"
	"time"

	"github.com/labstack/echo/v4"
	"github.com/rs/zerolog/log"

	"github.com/cloud-barista/ai-ui/internal/rest/model"
	"github.com/cloud-barista/ai-ui/internal/upstream"
)

// RestGetReadyz godoc
// @ID GetReadyz
// @Summary Check AI-Web readiness
// @Description Returns 200 once AI-Web has finished initialization, 503 before that.
// @Tags [System] Readiness
// @Produce json
// @Success 200 {object} model.SimpleMsg
// @Failure 503 {object} model.SimpleMsg
// @Router /aiweb/readyz [get]
func (s *Server) RestGetReadyz(c echo.Context) error {
	if !s.ready.Load() {
		return c.JSON(http.StatusServiceUnavailable, model.SimpleMsg{Message: "AI-Web is starting"})
	}
	return c.JSON(http.StatusOK, model.SimpleMsg{Message: "AI-Web is ready"})
}

// RestGetStatus godoc
// @ID GetStatus
// @Summary Check AI-Infra and AI-App connectivity
// @Description Calls the readiness endpoint of AI-Infra and AI-App and reports the GPU-VM creation mode.
// @Tags [System] Readiness
// @Produce json
// @Success 200 {object} model.StatusResp
// @Router /aiweb/api/status [get]
func (s *Server) RestGetStatus(c echo.Context) error {
	ctx := c.Request().Context()
	targets := []*upstream.Target{s.infra, s.aiapp}
	deps := make([]model.DependencyStatus, len(targets))

	var wg sync.WaitGroup
	for i, t := range targets {
		wg.Add(1)
		go func() {
			defer wg.Done()
			deps[i] = probe(ctx, t)
		}()
	}
	wg.Wait()

	return c.JSON(http.StatusOK, model.StatusResp{InfraCreateMode: string(s.cfg.InfraCreateMode), Dependencies: deps})
}

// probeTimeout bounds one readiness check of an upstream API.
const probeTimeout = 5 * time.Second

// probe calls the target's readiness endpoint.
func probe(ctx context.Context, t *upstream.Target) model.DependencyStatus {
	st := model.DependencyStatus{Name: t.Name, URL: t.BaseURL}
	ctx, cancel := context.WithTimeout(ctx, probeTimeout)
	defer cancel()
	start := time.Now()
	resp, err := t.Do(ctx, http.MethodGet, "/readyz", "", nil, http.Header{})
	st.LatencyMs = time.Since(start).Milliseconds()
	if err != nil {
		log.Warn().Err(err).Str("target", t.Name).Msg("Readiness check failed")
		st.Message = "Unreachable"
		return st
	}
	defer func() { _ = resp.Body.Close() }()
	_, _ = io.Copy(io.Discard, resp.Body)

	st.Reachable = true
	if resp.StatusCode == http.StatusOK {
		st.Message = "Ready"
	} else {
		st.Message = "Not ready (" + http.StatusText(resp.StatusCode) + ")"
	}
	return st
}
