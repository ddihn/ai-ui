// Package upstream forwards AI-Web requests to the AI-Infra and AI-App REST APIs.
// The browser never sees upstream credentials: they are added here.
package upstream

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
)

// Target is one upstream REST API and how to authenticate to it.
// Every call is bounded by the deadline of the context passed to Do.
type Target struct {
	Name    string
	BaseURL string
	auth    func(*http.Request)
	client  *http.Client
}

// NewBasicAuthTarget makes a target that uses HTTP Basic auth (AI-Infra).
func NewBasicAuthTarget(name, baseURL, username, password string) *Target {
	return &Target{
		Name:    name,
		BaseURL: baseURL,
		client:  &http.Client{},
		auth: func(r *http.Request) {
			if username != "" || password != "" {
				r.SetBasicAuth(username, password)
			}
		},
	}
}

// NewBearerTarget makes a target that uses a bearer token (AI-App).
func NewBearerTarget(name, baseURL, token string) *Target {
	return &Target{
		Name:    name,
		BaseURL: baseURL,
		client:  &http.Client{},
		auth: func(r *http.Request) {
			if token != "" {
				r.Header.Set("Authorization", "Bearer "+token)
			}
		},
	}
}

// ForwardedRequestHeaders are the console request headers passed on to the upstream API.
// X-Request-Id lets the console follow a long AI-Infra call through GET /request/{reqId}.
var ForwardedRequestHeaders = []string{"Content-Type", "Accept", "X-Request-Id"}

// Do sends method + path (with rawQuery) and body to the target and returns the upstream response.
// ctx must carry a deadline. The caller must close the response body.
func (t *Target) Do(ctx context.Context, method, path, rawQuery string, body io.Reader, src http.Header) (*http.Response, error) {
	if _, ok := ctx.Deadline(); !ok {
		return nil, fmt.Errorf("call to %s %s %s has no deadline", t.Name, method, path)
	}
	url := t.BaseURL + path
	if rawQuery != "" {
		url += "?" + rawQuery
	}
	req, err := http.NewRequestWithContext(ctx, method, url, body)
	if err != nil {
		return nil, fmt.Errorf("failed to build %s request: %w", t.Name, err)
	}
	for _, h := range ForwardedRequestHeaders {
		if v := src.Get(h); v != "" {
			req.Header.Set(h, v)
		}
	}
	t.auth(req)

	resp, err := t.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("failed to call %s %s %s: %w", t.Name, method, path, err)
	}
	return resp, nil
}

// IsTimeout reports whether err came from the upstream call timing out.
func IsTimeout(err error) bool {
	var te interface{ Timeout() bool }
	return errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &te) && te.Timeout())
}
