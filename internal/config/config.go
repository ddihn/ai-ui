// Package config loads the AI-Web settings from environment variables.
package config

import (
	"errors"
	"fmt"
	"net"
	"net/url"
	"strings"
	"time"

	"github.com/spf13/viper"
)

// InfraCreateMode decides what a GPU-VM creation request does.
type InfraCreateMode string

const (
	// InfraCreateReview sends the creation body to infraDynamicReview, so nothing is created.
	InfraCreateReview InfraCreateMode = "review"
	// InfraCreateCreate sends the creation body to infraDynamic and creates the GPU-VM.
	InfraCreateCreate InfraCreateMode = "create"
)

// Config holds the AI-Web settings. Every field maps to an AIWEB_* environment variable.
type Config struct {
	Listen          string
	AllowedHosts    []string
	Username        string
	Password        string
	LogLevel        string
	UpstreamTimeout time.Duration

	InfraURL        string
	InfraUsername   string
	InfraPassword   string
	InfraCreateMode InfraCreateMode

	AIAppURL   string
	AIAppToken string
}

// AuthEnabled reports whether the console asks for the AI-Web account.
func (c *Config) AuthEnabled() bool { return c.Username != "" }

// Load reads the settings from the environment and checks them.
func Load() (*Config, error) {
	v := viper.New()
	v.SetEnvPrefix("AIWEB")
	v.AutomaticEnv()

	v.SetDefault("LISTEN", "127.0.0.1:8070")
	v.SetDefault("ALLOWED_HOSTS", "localhost,127.0.0.1")
	v.SetDefault("LOG_LEVEL", "info")
	v.SetDefault("UPSTREAM_TIMEOUT", "60s")
	v.SetDefault("INFRA_URL", "http://localhost:1323/tumblebug")
	v.SetDefault("INFRA_CREATE_MODE", string(InfraCreateReview))
	v.SetDefault("AIAPP_URL", "http://localhost:8090/aiapp")

	cfg := &Config{
		Listen:          v.GetString("LISTEN"),
		AllowedHosts:    splitList(v.GetString("ALLOWED_HOSTS")),
		Username:        v.GetString("USERNAME"),
		Password:        v.GetString("PASSWORD"),
		LogLevel:        v.GetString("LOG_LEVEL"),
		UpstreamTimeout: v.GetDuration("UPSTREAM_TIMEOUT"),
		InfraURL:        strings.TrimRight(v.GetString("INFRA_URL"), "/"),
		InfraUsername:   v.GetString("INFRA_USERNAME"),
		InfraPassword:   v.GetString("INFRA_PASSWORD"),
		InfraCreateMode: InfraCreateMode(strings.ToLower(v.GetString("INFRA_CREATE_MODE"))),
		AIAppURL:        strings.TrimRight(v.GetString("AIAPP_URL"), "/"),
		AIAppToken:      v.GetString("AIAPP_TOKEN"),
	}
	if err := cfg.validate(); err != nil {
		return nil, err
	}
	return cfg, nil
}

func (c *Config) validate() error {
	if c.InfraCreateMode != InfraCreateReview && c.InfraCreateMode != InfraCreateCreate {
		return fmt.Errorf("AIWEB_INFRA_CREATE_MODE must be %q or %q, got %q", InfraCreateReview, InfraCreateCreate, c.InfraCreateMode)
	}
	if c.UpstreamTimeout <= 0 {
		return fmt.Errorf("AIWEB_UPSTREAM_TIMEOUT must be positive, got %s", c.UpstreamTimeout)
	}
	if len(c.AllowedHosts) == 0 {
		return errors.New("AIWEB_ALLOWED_HOSTS must list at least one host")
	}
	if (c.Username == "") != (c.Password == "") {
		return errors.New("AIWEB_USERNAME and AIWEB_PASSWORD must be set together")
	}
	loopback, err := isLoopbackListen(c.Listen)
	if err != nil {
		return err
	}
	// Anyone who reaches AI-Web acts with its AI-Infra and AI-App accounts,
	// so an address outside this host needs the AI-Web account.
	if !loopback && !c.AuthEnabled() {
		return fmt.Errorf("AIWEB_LISTEN %q is reachable from other hosts: set AIWEB_USERNAME and AIWEB_PASSWORD", c.Listen)
	}
	for name, raw := range map[string]string{"AIWEB_INFRA_URL": c.InfraURL, "AIWEB_AIAPP_URL": c.AIAppURL} {
		u, err := url.Parse(raw)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			return fmt.Errorf("%s must be an http(s) URL", name)
		}
		// Credentials belong in the *_USERNAME/_PASSWORD/_TOKEN settings, where they are never logged.
		if u.User != nil {
			return fmt.Errorf("%s must not contain credentials; use the matching account settings", name)
		}
	}
	return nil
}

// IsPlainHTTPRemote reports whether rawURL sends credentials unencrypted to another host.
func IsPlainHTTPRemote(rawURL string) bool {
	u, err := url.Parse(rawURL)
	if err != nil || u.Scheme != "http" {
		return false
	}
	ip := net.ParseIP(u.Hostname())
	return u.Hostname() != "localhost" && (ip == nil || !ip.IsLoopback())
}

func isLoopbackListen(listen string) (bool, error) {
	host, _, err := net.SplitHostPort(listen)
	if err != nil {
		return false, fmt.Errorf("AIWEB_LISTEN must be host:port, got %q: %w", listen, err)
	}
	if host == "localhost" {
		return true, nil
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback(), nil
}

func splitList(s string) []string {
	var out []string
	for _, p := range strings.Split(s, ",") {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, strings.ToLower(p))
		}
	}
	return out
}
