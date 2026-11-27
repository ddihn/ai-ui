// Package model holds the AI-Web REST request and response types.
package model

// SimpleMsg is a one-line message for the API caller.
type SimpleMsg struct {
	Message string `json:"message" example:"AI-Infra unreachable"`
}

// DependencyStatus is the readiness of one upstream API.
type DependencyStatus struct {
	Name      string `json:"name"      example:"AI-Infra"`
	URL       string `json:"url"       example:"http://localhost:1323/tumblebug"`
	Reachable bool   `json:"reachable" example:"true"`
	Message   string `json:"message"   example:"Ready"`
	LatencyMs int64  `json:"latencyMs" example:"12"`
}

// StatusResp is what GET /aiweb/api/status returns.
type StatusResp struct {
	InfraCreateMode string             `json:"infraCreateMode" example:"review" enums:"review,create"`
	Dependencies    []DependencyStatus `json:"dependencies"`
}
