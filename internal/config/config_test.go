package config

import (
	"testing"
	"time"
)

func valid() *Config {
	return &Config{
		Listen:          "127.0.0.1:8070",
		AllowedHosts:    []string{"localhost"},
		UpstreamTimeout: time.Minute,
		InfraURL:        "http://localhost:1323/tumblebug",
		InfraCreateMode: InfraCreateReview,
		AIAppURL:        "http://localhost:8090/aiapp",
	}
}

func TestValidate(t *testing.T) {
	cases := []struct {
		name    string
		mutate  func(*Config)
		wantErr bool
	}{
		{"loopback without account", func(*Config) {}, false},
		{"all interfaces without account", func(c *Config) { c.Listen = ":8070" }, true},
		{"all interfaces with account", func(c *Config) { c.Listen = ":8070"; c.Username, c.Password = "u", "p" }, false},
		{"username without password", func(c *Config) { c.Username = "u" }, true},
		{"unknown create mode", func(c *Config) { c.InfraCreateMode = "apply" }, true},
		{"non-http upstream", func(c *Config) { c.AIAppURL = "file:///etc/passwd" }, true},
		{"no allowed hosts", func(c *Config) { c.AllowedHosts = nil }, true},
		{"credentials in upstream URL", func(c *Config) { c.InfraURL = "http://u:p@localhost:1323/tumblebug" }, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			c := valid()
			tc.mutate(c)
			if err := c.validate(); (err != nil) != tc.wantErr {
				t.Errorf("validate() error = %v, wantErr %v", err, tc.wantErr)
			}
		})
	}
}

func TestIsPlainHTTPRemote(t *testing.T) {
	for url, want := range map[string]bool{
		"http://localhost:1323":   false,
		"http://127.0.0.1:1323":   false,
		"https://infra.test:1323": false,
		"http://10.0.0.5:1323":    true,
	} {
		if got := IsPlainHTTPRemote(url); got != want {
			t.Errorf("IsPlainHTTPRemote(%q) = %v, want %v", url, got, want)
		}
	}
}
