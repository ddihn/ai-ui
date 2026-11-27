package rest

import (
	"net/http"
	"time"
)

// reviewAction is what an AI-Infra route does while AIWEB_INFRA_CREATE_MODE=review.
type reviewAction int

const (
	reviewPass    reviewAction = iota // forwarded as it is (reads and pre-checks)
	reviewRewrite                     // forwarded to ReviewPath instead (same body, nothing created)
	reviewDeny                        // refused
)

const (
	// infraCreateTimeout bounds GPU-VM creation and deletion, which wait for the CSP.
	infraCreateTimeout = 30 * time.Minute

	smallBody  = "1M"
	uploadBody = "256M" // AI-App application upload limit
)

// queryRule lists the allowed query keys; a key mapped to values only accepts those values.
type queryRule map[string][]string

// route is one upstream path the browser may call through AI-Web.
// Only listed routes are forwarded, and only with the allowed query keys and values.
type route struct {
	Method string
	Path   string    // Echo path under the upstream prefix, e.g. "/ns/:nsId/infra"
	Query  queryRule // allowed query keys (and values)
	Body   string    // body size limit; empty means smallBody
	// Timeout of the upstream call; zero means AIWEB_UPSTREAM_TIMEOUT.
	Timeout time.Duration
	// Detached keeps the upstream call running when the browser goes away, so a GPU-VM
	// creation or deletion is never cut off halfway. Timeout still bounds it.
	Detached bool

	// Redact removes sensitiveKeys from a successful JSON answer before it reaches the browser.
	Redact bool

	OnReview   reviewAction
	ReviewPath string // Echo path used when OnReview is reviewRewrite
}

// anyValue allows the keys with any value.
func anyValue(keys ...string) queryRule {
	q := queryRule{}
	for _, k := range keys {
		q[k] = nil
	}
	return q
}

var (
	pageQuery     = anyValue("limit", "offset")
	modelQuery    = anyValue("task", "modality", "format", "runtimeId", "source", "origin", "verified", "deployable", "limit", "offset")
	deployQuery   = anyValue("type", "nsId", "status", "limit", "offset")
	endpointQuery = anyValue("nsId", "infraId", "nodeId", "type", "available", "limit", "offset")
	// infraQuery keeps option away from "accessinfo", which returns node access details.
	infraQuery = queryRule{"option": {"id", "status"}}
)

// infraRoutes are the AI-Infra (CB-Tumblebug) APIs used by AI-Web, under /aiweb/api/infra.
var infraRoutes = []route{
	{Method: http.MethodGet, Path: "/readyz"},
	{Method: http.MethodGet, Path: "/ns"},
	{Method: http.MethodGet, Path: "/ns/:nsId"},
	{Method: http.MethodGet, Path: "/connConfig"},
	{Method: http.MethodGet, Path: "/connConfig/:connConfigName"},
	{Method: http.MethodGet, Path: "/provider"},
	{Method: http.MethodGet, Path: "/provider/:providerName/region"},
	{Method: http.MethodGet, Path: "/request/:reqId"},

	// spec recommendation and pre-checks: none of these create anything
	{Method: http.MethodPost, Path: "/recommendSpec"},
	{Method: http.MethodGet, Path: "/recommendSpecOptions"},
	{Method: http.MethodPost, Path: "/recommendAlternativeNodeConfig"},
	{Method: http.MethodPost, Path: "/specImagePairReview"},
	{Method: http.MethodGet, Path: "/provisioning/risk/:specId", Query: anyValue("cspImageName")},
	{Method: http.MethodPost, Path: "/ns/:nsId/infraDynamicReview"},
	{Method: http.MethodPost, Path: "/ns/:nsId/resources/searchImage"},

	// GPU-VM infra
	{Method: http.MethodGet, Path: "/ns/:nsId/infra", Query: infraQuery, Redact: true},
	{Method: http.MethodGet, Path: "/ns/:nsId/infra/:infraId", Query: infraQuery, Redact: true},
	{Method: http.MethodGet, Path: "/ns/:nsId/infra/:infraId/node/:nodeId", Redact: true},
	{Method: http.MethodPost, Path: "/ns/:nsId/infraDynamic", Timeout: infraCreateTimeout, Detached: true, OnReview: reviewRewrite, ReviewPath: "/ns/:nsId/infraDynamicReview"},
	{Method: http.MethodDelete, Path: "/ns/:nsId/infra/:infraId", Timeout: infraCreateTimeout, Detached: true, OnReview: reviewDeny},
	{Method: http.MethodPost, Path: "/ns/:nsId/cmd/infra/:infraId", Query: anyValue("nodeId"), OnReview: reviewDeny},
}

// aiappRoutes are the AI-App APIs used by AI-Web, under /aiweb/api/aiapp.
// AI-App has its own dry-run gate, so its changing calls are forwarded in both modes.
var aiappRoutes = []route{
	{Method: http.MethodGet, Path: "/readyz"},
	{Method: http.MethodGet, Path: "/status"},

	{Method: http.MethodGet, Path: "/runtimes"},
	{Method: http.MethodGet, Path: "/runtimes/:runtimeId"},
	{Method: http.MethodGet, Path: "/models", Query: modelQuery},
	{Method: http.MethodPost, Path: "/models"},
	{Method: http.MethodGet, Path: "/models/:modelId"},
	{Method: http.MethodDelete, Path: "/models/:modelId"},
	{Method: http.MethodGet, Path: "/models/:modelId/artifacts/:artifactId/compose"},
	{Method: http.MethodGet, Path: "/catalog/sync"},
	{Method: http.MethodPost, Path: "/catalog/sync"},

	{Method: http.MethodGet, Path: "/apps", Query: pageQuery},
	{Method: http.MethodPost, Path: "/apps", Body: uploadBody},
	{Method: http.MethodGet, Path: "/apps/:name"},
	{Method: http.MethodDelete, Path: "/apps/:name"},
	{Method: http.MethodGet, Path: "/apps/:name/versions/:version"},

	{Method: http.MethodGet, Path: "/deployments", Query: deployQuery},
	{Method: http.MethodPost, Path: "/deployments"},
	{Method: http.MethodGet, Path: "/deployments/:id"},
	{Method: http.MethodDelete, Path: "/deployments/:id"},
	{Method: http.MethodGet, Path: "/deployments/:id/logs"},
	{Method: http.MethodGet, Path: "/deployments/:id/progress"},
	{Method: http.MethodPost, Path: "/deployments/:id/control"},
	{Method: http.MethodGet, Path: "/endpoints", Query: endpointQuery},

	{Method: http.MethodGet, Path: "/engine/card"},
	{Method: http.MethodGet, Path: "/engine/runs", Query: pageQuery},
	{Method: http.MethodGet, Path: "/engine/runs/:runId"},
	{Method: http.MethodPost, Path: "/engine/workflows/:workflow", Query: anyValue("ns")},
	{Method: http.MethodGet, Path: "/archive", Query: pageQuery},
	{Method: http.MethodGet, Path: "/archive/:runId"},
	{Method: http.MethodGet, Path: "/tools"},
}
