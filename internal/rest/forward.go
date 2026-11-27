package rest

import (
	"io"
	"net/http"
	"net/url"
	"strings"

	"github.com/labstack/echo/v4"
	"github.com/labstack/echo/v4/middleware"
	"github.com/rs/zerolog/log"

	"github.com/cloud-barista/ai-ui/internal/config"
	"github.com/cloud-barista/ai-ui/internal/rest/model"
	"github.com/cloud-barista/ai-ui/internal/upstream"
)

// CreateModeHeader tells the console that a GPU-VM creation request was only reviewed.
const CreateModeHeader = "X-AIWeb-Infra-Create-Mode"

// registerForwards adds one Echo route per allowed upstream path.
// reviewMode applies each route's OnReview action.
func (s *Server) registerForwards(prefix string, t *upstream.Target, routes []route, reviewMode bool) {
	for _, r := range routes {
		limit := r.Body
		if limit == "" {
			limit = smallBody
		}
		s.echo.Add(r.Method, prefix+r.Path, forwardHandler(t, r, reviewMode), middleware.BodyLimit(limit))
	}
}

func forwardHandler(t *upstream.Target, r route, reviewMode bool) echo.HandlerFunc {
	return func(c echo.Context) error {
		if msg := checkParams(c); msg != "" {
			return c.JSON(http.StatusBadRequest, model.SimpleMsg{Message: msg})
		}
		if msg := checkQuery(c.QueryParams(), r.Query); msg != "" {
			return c.JSON(http.StatusBadRequest, model.SimpleMsg{Message: msg})
		}

		target := r.Path
		if reviewMode {
			switch r.OnReview {
			case reviewDeny:
				return c.JSON(http.StatusForbidden, model.SimpleMsg{Message: "Disabled in review mode (AIWEB_INFRA_CREATE_MODE=review)"})
			case reviewRewrite:
				target = r.ReviewPath
				c.Response().Header().Set(CreateModeHeader, string(config.InfraCreateReview))
			}
		}

		resp, err := t.Do(c.Request().Context(), r.Method, fillPath(target, c), c.Request().URL.RawQuery, c.Request().Body, c.Request().Header)
		if err != nil {
			log.Error().Err(err).Str("target", t.Name).Str("route", r.Method+" "+r.Path).Msg("Upstream call failed")
			if upstream.IsTimeout(err) {
				return c.JSON(http.StatusGatewayTimeout, model.SimpleMsg{Message: t.Name + " did not answer in time"})
			}
			return c.JSON(http.StatusBadGateway, model.SimpleMsg{Message: t.Name + " unreachable"})
		}
		defer func() { _ = resp.Body.Close() }()
		return relay(c, t.Name, r, resp)
	}
}

// relay copies the upstream answer to the console. Server errors are replaced by a short message:
// their bodies can carry internal details. Client errors pass through so the console can show
// what was wrong with the request.
func relay(c echo.Context, targetName string, r route, resp *http.Response) error {
	if resp.StatusCode >= http.StatusInternalServerError {
		snippet, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		log.Warn().Str("target", targetName).Str("route", r.Method+" "+r.Path).Int("status", resp.StatusCode).
			Str("body", string(snippet)).Msg("Upstream server error")
		return c.JSON(resp.StatusCode, model.SimpleMsg{Message: targetName + " error (" + http.StatusText(resp.StatusCode) + ")"})
	}

	if ct := resp.Header.Get("Content-Type"); ct != "" {
		c.Response().Header().Set("Content-Type", ct)
	}
	c.Response().WriteHeader(resp.StatusCode)
	if _, err := io.Copy(c.Response(), resp.Body); err != nil {
		log.Warn().Err(err).Str("target", targetName).Str("route", r.Method+" "+r.Path).Msg("Response copy interrupted")
	}
	return nil
}

// fillPath replaces each :param in an Echo path with the request's (already checked) value.
func fillPath(echoPath string, c echo.Context) string {
	parts := strings.Split(echoPath, "/")
	for i, p := range parts {
		if strings.HasPrefix(p, ":") {
			parts[i] = url.PathEscape(c.Param(p[1:]))
		}
	}
	return strings.Join(parts, "/")
}
