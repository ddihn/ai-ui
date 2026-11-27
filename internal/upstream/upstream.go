// Package upstream forwards AI-Web requests to the AI-Infra and AI-App REST APIs.
// The browser never sees upstream credentials: they are added here.
package upstream

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"time"
)

// Target is one upstream REST API and how to authenticate to it.
type Target struct {
	Name    string
	BaseURL string
	auth    func(*http.Request)
	client  *http.Client
}

// NewBasicAuthTarget makes a target that uses HTTP Basic auth (AI-Infra).
func NewBasicAuthTarget(name, baseURL, username, password string, timeout time.Duration) *Target {
	return &Target{
		Name:    name,
		BaseURL: baseURL,
		client:  &http.Client{Timeout: timeout},
		auth: func(r *http.Request) {
			if username != "" || password != "" {
				r.SetBasicAuth(username, password)
			}
		},
	}
}

// NewBearerTarget makes a target that uses a bearer token (AI-App).
func NewBearerTarget(name, baseURL, token string, timeout time.Duration) *Target {
	return &Target{
		Name:    name,
		BaseURL: baseURL,
		client:  &http.Client{Timeout: timeout},
		auth: func(r *http.Request) {
			if token != "" {
				r.Header.Set("Authorization", "Bearer "+token)
			}
		},
	}
}

// forwardedHeaders are the request headers passed on to the upstream API.
var forwardedHeaders = []string{"Content-Type", "Accept"}

// Do sends method + path (with rawQuery) and body to the target and returns the upstream response.
// The caller must close the response body.
func (t *Target) Do(ctx context.Context, method, path, rawQuery string, body io.Reader, src http.Header) (*http.Response, error) {
	url := t.BaseURL + path
	if rawQuery != "" {
		url += "?" + rawQuery
	}
	req, err := http.NewRequestWithContext(ctx, method, url, body)
	if err != nil {
		return nil, fmt.Errorf("failed to build %s request: %w", t.Name, err)
	}
	for _, h := range forwardedHeaders {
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
