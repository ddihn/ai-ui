package rest

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/labstack/echo/v4"
	"github.com/labstack/echo/v4/middleware"
	"github.com/rs/zerolog/log"

	"github.com/cloud-barista/ai-ui/internal/config"
	"github.com/cloud-barista/ai-ui/internal/rest/model"
	"github.com/cloud-barista/ai-ui/internal/upstream"
)

const (
	// CreateModeHeader tells the console that a GPU-VM creation request was only reviewed.
	CreateModeHeader = "X-AIWeb-Infra-Create-Mode"

	// writeMargin is added to an upstream timeout to get the time allowed for answering the console.
	writeMargin = 30 * time.Second
	// maxUpstreamMessage bounds the upstream message relayed on a server error.
	maxUpstreamMessage = 300
)

// maxRedactedBody bounds an answer read whole for redaction (a namespace with many nodes).
const maxRedactedBody = 32 << 20

// sensitiveKeys are removed from AI-Infra node answers: the VM login password some CSPs set.
var sensitiveKeys = map[string]struct{}{"nodeUserPassword": {}}

// relayedResponseHeaders are the upstream response headers passed on to the console.
var relayedResponseHeaders = []string{"Content-Type", "X-Request-Id"}

// registerForwards adds one Echo route per allowed upstream path.
// reviewMode applies each route's OnReview action.
func (s *Server) registerForwards(prefix string, t *upstream.Target, routes []route, reviewMode bool) {
	for _, r := range routes {
		limit := r.Body
		if limit == "" {
			limit = smallBody
		}
		timeout := r.Timeout
		if timeout == 0 {
			timeout = s.cfg.UpstreamTimeout
		}
		s.echo.Add(r.Method, prefix+r.Path, forwardHandler(t, r, reviewMode, timeout), middleware.BodyLimit(limit))
	}
}

func forwardHandler(t *upstream.Target, r route, reviewMode bool, timeout time.Duration) echo.HandlerFunc {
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

		// Each route answers within its own upstream timeout; GPU-VM creation takes minutes.
		if err := http.NewResponseController(c.Response()).SetWriteDeadline(time.Now().Add(timeout + writeMargin)); err != nil {
			log.Warn().Err(err).Str("route", r.Method+" "+r.Path).Msg("Could not set the write deadline")
		}
		parent := c.Request().Context()
		if r.Detached {
			parent = context.WithoutCancel(parent)
		}
		ctx, cancel := context.WithTimeout(parent, timeout)
		defer cancel()

		resp, err := t.Do(ctx, r.Method, fillPath(target, c), c.Request().URL.RawQuery, c.Request().Body, c.Request().Header)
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

// relay copies the upstream answer to the console. On a server error only the upstream "message"
// field is kept (shortened), because the rest of the body can carry internal details while the
// message usually says what to do, such as a GPU stock-out. Other answers pass through.
func relay(c echo.Context, targetName string, r route, resp *http.Response) error {
	for _, h := range relayedResponseHeaders {
		if v := resp.Header.Get(h); v != "" {
			c.Response().Header().Set(h, v)
		}
	}

	if resp.StatusCode >= http.StatusInternalServerError {
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, 64<<10))
		log.Warn().Str("target", targetName).Str("route", r.Method+" "+r.Path).Int("status", resp.StatusCode).
			Int("bodyBytes", len(raw)).Msg("Upstream server error")
		return c.JSON(resp.StatusCode, model.SimpleMsg{Message: serverErrorMessage(targetName, resp.StatusCode, raw)})
	}

	if r.Redact && resp.StatusCode < http.StatusMultipleChoices {
		return relayRedacted(c, targetName, r, resp)
	}

	c.Response().WriteHeader(resp.StatusCode)
	if _, err := io.Copy(c.Response(), resp.Body); err != nil {
		log.Warn().Err(err).Str("target", targetName).Str("route", r.Method+" "+r.Path).Msg("Response copy interrupted")
	}
	return nil
}

// relayRedacted relays a JSON answer without sensitiveKeys. An answer that is too large or not JSON
// is refused rather than passed on unchecked.
func relayRedacted(c echo.Context, targetName string, r route, resp *http.Response) error {
	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxRedactedBody+1))
	if err != nil || len(raw) > maxRedactedBody {
		log.Error().Err(err).Str("target", targetName).Str("route", r.Method+" "+r.Path).Int("bodyBytes", len(raw)).Msg("Answer could not be read for redaction")
		return c.JSON(http.StatusBadGateway, model.SimpleMsg{Message: targetName + " answer could not be checked"})
	}
	var doc any
	if err := json.Unmarshal(raw, &doc); err != nil {
		log.Error().Err(err).Str("target", targetName).Str("route", r.Method+" "+r.Path).Msg("Answer is not JSON")
		return c.JSON(http.StatusBadGateway, model.SimpleMsg{Message: targetName + " answer could not be checked"})
	}
	redact(doc)
	return c.JSON(resp.StatusCode, doc)
}

// redact deletes sensitiveKeys at any depth of a decoded JSON document.
func redact(v any) {
	switch t := v.(type) {
	case map[string]any:
		for k, child := range t {
			if _, bad := sensitiveKeys[k]; bad {
				delete(t, k)
				continue
			}
			redact(child)
		}
	case []any:
		for _, child := range t {
			redact(child)
		}
	}
}

// serverErrorMessage keeps the upstream JSON "message" field, or names the status when there is none.
func serverErrorMessage(targetName string, status int, body []byte) string {
	var m struct {
		Message string `json:"message"`
	}
	if json.Unmarshal(body, &m) == nil && m.Message != "" {
		msg := []rune(m.Message)
		if len(msg) > maxUpstreamMessage {
			msg = append(msg[:maxUpstreamMessage], '…')
		}
		return targetName + ": " + string(msg)
	}
	return targetName + " error (" + http.StatusText(status) + ")"
}

// fillPath replaces each :param in an Echo path with the request's (already checked) value.
func fillPath(echoPath string, c echo.Context) string {
	parts := strings.Split(echoPath, "/")
	for i, p := range parts {
		if strings.HasPrefix(p, ":") {
			parts[i] = url.PathEscape(param(c, p[1:]))
		}
	}
	return strings.Join(parts, "/")
}
