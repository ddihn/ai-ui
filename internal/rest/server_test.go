package rest

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/cloud-barista/ai-ui/internal/config"
)

// fakeUpstream records the last request and answers with a fixed status and body.
type fakeUpstream struct {
	srv      *httptest.Server
	status   int
	path     string
	query    string
	auth     string
	username string
	password string
	body     string // answer body; empty means a fixed error-like message
}

func newFakeUpstream(t *testing.T) *fakeUpstream {
	f := &fakeUpstream{status: http.StatusOK}
	f.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.path, f.query = r.URL.EscapedPath(), r.URL.RawQuery
		f.auth = r.Header.Get("Authorization")
		f.username, f.password, _ = r.BasicAuth()
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(f.status)
		body := f.body
		if body == "" {
			body = `{"message":"GPU stock-out","trace":"internal detail"}`
		}
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(f.srv.Close)
	return f
}

func testConfig(infra, aiapp *fakeUpstream, mode config.InfraCreateMode) *config.Config {
	return &config.Config{
		Listen:          "127.0.0.1:0",
		AllowedHosts:    []string{"example.com"},
		UpstreamTimeout: 5 * time.Second,
		InfraURL:        infra.srv.URL + "/tumblebug",
		InfraUsername:   "tb-user",
		InfraPassword:   "tb-pass",
		InfraCreateMode: mode,
		AIAppURL:        aiapp.srv.URL + "/aiapp",
		AIAppToken:      "app-token",
	}
}

func newTestServer(t *testing.T, mode config.InfraCreateMode) (*Server, *fakeUpstream, *fakeUpstream) {
	infra, aiapp := newFakeUpstream(t), newFakeUpstream(t)
	s := New(testConfig(infra, aiapp, mode), fstest.MapFS{"index.html": {Data: []byte("console")}})
	s.ready.Store(true)
	return s, infra, aiapp
}

// call sends a console request (allowed host, console header on changing calls).
func call(s *Server, method, target, body string, headers ...string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, target, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	if method != http.MethodGet {
		req.Header.Set(RequestHeader, "1")
	}
	for i := 0; i+1 < len(headers); i += 2 {
		if headers[i] == "Host" {
			req.Host = headers[i+1] // Go keeps Host outside the header map
			continue
		}
		if headers[i+1] == "" {
			req.Header.Del(headers[i])
		} else {
			req.Header.Set(headers[i], headers[i+1])
		}
	}
	rec := httptest.NewRecorder()
	s.echo.ServeHTTP(rec, req)
	return rec
}

func TestForwardAddsCredentialsAndKeepsAllowedQuery(t *testing.T) {
	s, infra, aiapp := newTestServer(t, config.InfraCreateReview)

	if rec := call(s, http.MethodGet, "/aiweb/api/infra/ns/gpu-vm/infra?option=status", ""); rec.Code != http.StatusOK {
		t.Fatalf("infra GET: got %d", rec.Code)
	}
	if infra.path != "/tumblebug/ns/gpu-vm/infra" || infra.query != "option=status" {
		t.Errorf("infra forwarded to %q?%q", infra.path, infra.query)
	}
	if infra.username != "tb-user" || infra.password != "tb-pass" {
		t.Errorf("infra basic auth not set")
	}

	if rec := call(s, http.MethodGet, "/aiweb/api/aiapp/endpoints?nsId=gpu-vm", ""); rec.Code != http.StatusOK {
		t.Fatalf("aiapp GET: got %d", rec.Code)
	}
	if aiapp.path != "/aiapp/endpoints" || aiapp.auth != "Bearer app-token" {
		t.Errorf("aiapp forwarded to %q with auth %q", aiapp.path, aiapp.auth)
	}
}

func TestReviewModeRewritesCreateAndDeniesOtherChanges(t *testing.T) {
	s, infra, _ := newTestServer(t, config.InfraCreateReview)

	rec := call(s, http.MethodPost, "/aiweb/api/infra/ns/gpu-vm/infraDynamic", `{"name":"x"}`)
	if rec.Code != http.StatusOK || infra.path != "/tumblebug/ns/gpu-vm/infraDynamicReview" {
		t.Fatalf("create in review mode: code %d, forwarded to %q", rec.Code, infra.path)
	}
	if rec.Header().Get(CreateModeHeader) != "review" {
		t.Errorf("missing %s header", CreateModeHeader)
	}

	infra.path = ""
	if rec := call(s, http.MethodDelete, "/aiweb/api/infra/ns/gpu-vm/infra/gpu-vm", ""); rec.Code != http.StatusForbidden || infra.path != "" {
		t.Errorf("delete in review mode: code %d, forwarded to %q", rec.Code, infra.path)
	}
}

func TestCreateModeForwardsCreate(t *testing.T) {
	s, infra, _ := newTestServer(t, config.InfraCreateCreate)

	rec := call(s, http.MethodPost, "/aiweb/api/infra/ns/gpu-vm/infraDynamic", `{"name":"x"}`)
	if rec.Code != http.StatusOK || infra.path != "/tumblebug/ns/gpu-vm/infraDynamic" || rec.Header().Get(CreateModeHeader) != "" {
		t.Fatalf("create in create mode: code %d, forwarded to %q", rec.Code, infra.path)
	}
}

func TestRequestsRefusedBeforeUpstream(t *testing.T) {
	cases := []struct {
		name    string
		method  string
		target  string
		headers []string
		want    int
	}{
		{"unlisted path", http.MethodPost, "/aiweb/api/infra/registerCspResourcesAll", nil, http.StatusMethodNotAllowed},
		{"unlisted query key", http.MethodDelete, "/aiweb/api/aiapp/deployments/d1?force=true", nil, http.StatusBadRequest},
		{"dot-dot param", http.MethodGet, "/aiweb/api/aiapp/apps/..", nil, http.StatusBadRequest},
		{"encoded slash param", http.MethodGet, "/aiweb/api/aiapp/apps/a%2Fb", nil, http.StatusBadRequest},
		{"missing console header", http.MethodPost, "/aiweb/api/aiapp/deployments", []string{RequestHeader, ""}, http.StatusForbidden},
		{"cross-site fetch", http.MethodPost, "/aiweb/api/aiapp/deployments", []string{"Sec-Fetch-Site", "cross-site"}, http.StatusForbidden},
		{"foreign origin", http.MethodPost, "/aiweb/api/aiapp/deployments", []string{"Origin", "http://evil.test"}, http.StatusForbidden},
		{"foreign host", http.MethodGet, "/aiweb/api/aiapp/endpoints", []string{"Host", "rebind.evil.test"}, http.StatusMisdirectedRequest},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			s, infra, aiapp := newTestServer(t, config.InfraCreateCreate)
			rec := call(s, tc.method, tc.target, `{}`, tc.headers...)
			if rec.Code != tc.want {
				t.Errorf("got %d, want %d", rec.Code, tc.want)
			}
			if infra.path != "" || aiapp.path != "" {
				t.Errorf("forwarded to %q%q", infra.path, aiapp.path)
			}
		})
	}
}

func TestBodyLimit(t *testing.T) {
	s, _, aiapp := newTestServer(t, config.InfraCreateCreate)
	big := strings.Repeat("x", 2<<20)
	if rec := call(s, http.MethodPost, "/aiweb/api/aiapp/deployments", big); rec.Code != http.StatusRequestEntityTooLarge || aiapp.path != "" {
		t.Errorf("2MiB body: got %d, forwarded to %q", rec.Code, aiapp.path)
	}
}

func TestUpstreamServerErrorIsHidden(t *testing.T) {
	s, _, aiapp := newTestServer(t, config.InfraCreateCreate)
	aiapp.status = http.StatusInternalServerError
	rec := call(s, http.MethodGet, "/aiweb/api/aiapp/endpoints", "")
	body := rec.Body.String()
	if rec.Code != http.StatusInternalServerError || strings.Contains(body, "internal detail") || !strings.Contains(body, "GPU stock-out") {
		t.Errorf("got %d %s", rec.Code, body)
	}
}

func TestSecurityHeaders(t *testing.T) {
	s, _, _ := newTestServer(t, config.InfraCreateReview)
	rec := call(s, http.MethodGet, "/", "")
	for _, h := range []string{"Content-Security-Policy", "X-Frame-Options", "X-Content-Type-Options"} {
		if rec.Header().Get(h) == "" {
			t.Errorf("missing %s", h)
		}
	}
}

func TestBasicAuth(t *testing.T) {
	infra, aiapp := newFakeUpstream(t), newFakeUpstream(t)
	cfg := testConfig(infra, aiapp, config.InfraCreateReview)
	cfg.Username, cfg.Password = "web-user", "web-pass"
	s := New(cfg, fstest.MapFS{"index.html": {Data: []byte("console")}})
	s.ready.Store(true)

	if rec := call(s, http.MethodGet, "/aiweb/api/aiapp/endpoints", ""); rec.Code != http.StatusUnauthorized {
		t.Errorf("no credentials: got %d", rec.Code)
	}
	if rec := call(s, http.MethodGet, readyzPath, ""); rec.Code != http.StatusOK {
		t.Errorf("readyz without credentials: got %d", rec.Code)
	}
	req := httptest.NewRequest(http.MethodGet, "/aiweb/api/aiapp/endpoints", nil)
	req.SetBasicAuth("web-user", "web-pass")
	rec := httptest.NewRecorder()
	s.echo.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Errorf("with credentials: got %d", rec.Code)
	}
}

func TestReadyz(t *testing.T) {
	s, _, _ := newTestServer(t, config.InfraCreateReview)
	if rec := call(s, http.MethodGet, readyzPath, ""); rec.Code != http.StatusOK {
		t.Errorf("ready: got %d", rec.Code)
	}
	s.ready.Store(false)
	if rec := call(s, http.MethodGet, readyzPath, ""); rec.Code != http.StatusServiceUnavailable {
		t.Errorf("not ready: got %d", rec.Code)
	}
}

// TestDetachedRouteSurvivesBrowserDisconnect checks that GPU-VM creation keeps going upstream
// after the console request is cancelled, while an ordinary route is cancelled with it.
func TestDetachedRouteSurvivesBrowserDisconnect(t *testing.T) {
	for _, tc := range []struct {
		name         string
		method, path string
		wantCanceled bool
	}{
		{"infraDynamic is detached", http.MethodPost, "/aiweb/api/infra/ns/gpu-vm/infraDynamic", false},
		{"recommendSpec follows the browser", http.MethodPost, "/aiweb/api/infra/recommendSpec", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			canceled := make(chan bool, 1)
			infra := &fakeUpstream{}
			infra.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				// Go notices a closed client connection only after the request body is read.
				_, _ = io.Copy(io.Discard, r.Body)
				select {
				case <-r.Context().Done():
					canceled <- true
				case <-time.After(300 * time.Millisecond):
					canceled <- false
					w.WriteHeader(http.StatusOK)
				}
			}))
			t.Cleanup(infra.srv.Close)
			aiapp := newFakeUpstream(t)
			s := New(testConfig(infra, aiapp, config.InfraCreateCreate), fstest.MapFS{"index.html": {Data: []byte("console")}})

			ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
			defer cancel()
			req := httptest.NewRequest(tc.method, tc.path, strings.NewReader(`{}`)).WithContext(ctx)
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set(RequestHeader, "1")
			s.echo.ServeHTTP(httptest.NewRecorder(), req)

			if got := <-canceled; got != tc.wantCanceled {
				t.Errorf("upstream canceled = %v, want %v", got, tc.wantCanceled)
			}
		})
	}
}

func TestQueryValueRule(t *testing.T) {
	s, infra, _ := newTestServer(t, config.InfraCreateReview)
	if rec := call(s, http.MethodGet, "/aiweb/api/infra/ns/gpu-vm/infra/x?option=accessinfo", ""); rec.Code != http.StatusBadRequest || infra.path != "" {
		t.Errorf("option=accessinfo: got %d, forwarded to %q", rec.Code, infra.path)
	}
	if rec := call(s, http.MethodGet, "/aiweb/api/infra/ns/gpu-vm/infra/x?option=status", ""); rec.Code != http.StatusOK {
		t.Errorf("option=status: got %d", rec.Code)
	}
}

func TestNodeAnswersLoseThePassword(t *testing.T) {
	s, infra, _ := newTestServer(t, config.InfraCreateReview)
	infra.body = `{"infra":[{"id":"i1","node":[{"id":"n1","nodeUserPassword":"secret","publicIP":"1.2.3.4"}]}]}`
	for _, path := range []string{"/aiweb/api/infra/ns/ns1/infra", "/aiweb/api/infra/ns/ns1/infra/i1/node/n1"} {
		rec := call(s, http.MethodGet, path, "")
		if rec.Code != http.StatusOK {
			t.Fatalf("%s: status %d", path, rec.Code)
		}
		if strings.Contains(rec.Body.String(), "secret") || strings.Contains(rec.Body.String(), "nodeUserPassword") {
			t.Fatalf("%s: password relayed: %s", path, rec.Body.String())
		}
		if !strings.Contains(rec.Body.String(), "1.2.3.4") {
			t.Fatalf("%s: other fields lost: %s", path, rec.Body.String())
		}
	}

	infra.body = "not json"
	if rec := call(s, http.MethodGet, "/aiweb/api/infra/ns/ns1/infra", ""); rec.Code != http.StatusBadGateway {
		t.Fatalf("non-JSON answer: status %d, want 502", rec.Code)
	}
}

func TestEscapedSpecIDIsDecoded(t *testing.T) {
	s, infra, _ := newTestServer(t, config.InfraCreateReview)
	rec := call(s, http.MethodGet, "/aiweb/api/infra/provisioning/risk/aws%2Bus-east-1%2Bg6.2xlarge?cspImageName=ubuntu", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d: %s", rec.Code, rec.Body.String())
	}
	if infra.path != "/tumblebug/provisioning/risk/aws+us-east-1+g6.2xlarge" || infra.query != "cspImageName=ubuntu" {
		t.Fatalf("forwarded %s?%s", infra.path, infra.query)
	}
	if rec := call(s, http.MethodGet, "/aiweb/api/infra/provisioning/risk/%2E%2E", ""); rec.Code != http.StatusBadRequest {
		t.Fatalf("escaped dot-dot: status %d, want 400", rec.Code)
	}
}

func TestConsoleFilesAreNotCached(t *testing.T) {
	s, _, _ := newTestServer(t, config.InfraCreateReview)
	rec := call(s, http.MethodGet, "/", "")
	if rec.Code != http.StatusOK || rec.Header().Get("Cache-Control") != "no-cache" {
		t.Fatalf("status %d, Cache-Control %q", rec.Code, rec.Header().Get("Cache-Control"))
	}
}
