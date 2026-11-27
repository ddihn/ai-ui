package rest

import (
	"crypto/subtle"
	"net"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/labstack/echo/v4"
	"github.com/labstack/echo/v4/middleware"
	"github.com/rs/zerolog/log"

	"github.com/cloud-barista/ai-ui/internal/rest/model"
)

// RequestHeader must be sent by the console on every changing call (POST, PUT, PATCH, DELETE).
// A page on another site cannot add it without a CORS preflight, which AI-Web never allows.
const RequestHeader = "X-AIWeb-Request"

// consoleCSP limits the console to its own scripts, styles and API, plus Google Fonts.
const consoleCSP = "default-src 'self'; img-src 'self' data:; " +
	"style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; " +
	"script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"

// requestLogger logs one line per API request, without bodies or credentials.
func requestLogger() echo.MiddlewareFunc {
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c echo.Context) error {
			start := time.Now()
			if err := next(c); err != nil {
				// Let Echo write the error response now so the status logged below is the real one.
				c.Error(err)
			}
			req := c.Request()
			if strings.HasPrefix(req.URL.Path, apiPrefix) || req.URL.Path == readyzPath {
				log.Info().Str("method", req.Method).Str("path", req.URL.Path).
					Int("status", c.Response().Status).Dur("elapsed", time.Since(start)).Msg("Request")
			}
			return nil
		}
	}
}

// hostGuard refuses requests whose Host is not allowed, which blocks DNS rebinding.
func hostGuard(allowed []string) echo.MiddlewareFunc {
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c echo.Context) error {
			host := c.Request().Host
			if h, _, err := net.SplitHostPort(host); err == nil {
				host = h
			}
			if !slices.Contains(allowed, strings.ToLower(host)) {
				return c.JSON(http.StatusMisdirectedRequest, model.SimpleMsg{Message: "Host not allowed"})
			}
			return next(c)
		}
	}
}

// sameOriginGuard refuses changing calls that do not come from the console itself (CSRF).
func sameOriginGuard() echo.MiddlewareFunc {
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c echo.Context) error {
			req := c.Request()
			switch req.Method {
			case http.MethodGet, http.MethodHead, http.MethodOptions:
				return next(c)
			}
			if req.Header.Get(RequestHeader) == "" {
				return c.JSON(http.StatusForbidden, model.SimpleMsg{Message: "Request not from the AI-Web console"})
			}
			if site := req.Header.Get("Sec-Fetch-Site"); site != "" && site != "same-origin" && site != "none" {
				return c.JSON(http.StatusForbidden, model.SimpleMsg{Message: "Cross-site request refused"})
			}
			if origin := req.Header.Get("Origin"); origin != "" {
				if u, err := url.Parse(origin); err != nil || u.Host != req.Host {
					return c.JSON(http.StatusForbidden, model.SimpleMsg{Message: "Cross-site request refused"})
				}
			}
			return next(c)
		}
	}
}

// basicAuth asks for the AI-Web account on everything except the readiness endpoint.
func basicAuth(username, password string) echo.MiddlewareFunc {
	return middleware.BasicAuthWithConfig(middleware.BasicAuthConfig{
		Realm:   "AI-MCMP Web Portal",
		Skipper: func(c echo.Context) bool { return c.Path() == readyzPath },
		Validator: func(u, p string, _ echo.Context) (bool, error) {
			userOK := subtle.ConstantTimeCompare([]byte(u), []byte(username)) == 1
			passOK := subtle.ConstantTimeCompare([]byte(p), []byte(password)) == 1
			return userOK && passOK, nil
		},
	})
}

// secureHeaders adds the browser security headers to every response.
func secureHeaders() echo.MiddlewareFunc {
	return middleware.SecureWithConfig(middleware.SecureConfig{
		XSSProtection:         "0",
		ContentTypeNosniff:    "nosniff",
		XFrameOptions:         "DENY",
		ContentSecurityPolicy: consoleCSP,
		ReferrerPolicy:        "no-referrer",
	})
}

// noCache makes browsers revalidate the console files on every load. The embedded files carry no
// modification time, so without it a browser can keep showing the previous console after an update.
func noCache() echo.MiddlewareFunc {
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c echo.Context) error {
			if !strings.HasPrefix(c.Request().URL.Path, "/aiweb/") {
				c.Response().Header().Set("Cache-Control", "no-cache")
			}
			return next(c)
		}
	}
}
