package rest

import (
	"net/url"
	"regexp"
	"slices"
	"sort"

	"github.com/labstack/echo/v4"
)

// idPattern accepts the IDs used by AI-Infra and AI-App (e.g. gpu-vm, aws+us-east-1+g6.2xlarge,
// qwen3-embedding-0.6b). It starts with a letter or digit, so "." and ".." never pass.
var idPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._:+-]{0,127}$`)

// param returns a path parameter decoded. The browser escapes some ID characters (the "+" of
// aws+us-east-1+g6.2xlarge becomes %2B) and Echo hands the parameter over as it came.
func param(c echo.Context, name string) string {
	v, err := url.PathUnescape(c.Param(name))
	if err != nil {
		return "" // fails idPattern
	}
	return v
}

// checkParams returns a message for the first path parameter that is not a valid ID.
func checkParams(c echo.Context) string {
	for _, name := range c.ParamNames() {
		if !idPattern.MatchString(param(c, name)) {
			return "Invalid " + name
		}
	}
	return ""
}

// checkQuery returns a message for the first query key or value the rule does not allow.
func checkQuery(q url.Values, rule queryRule) string {
	keys := make([]string, 0, len(q))
	for k := range q {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		values, ok := rule[k]
		if !ok {
			return "Unsupported query parameter: " + k
		}
		if values == nil {
			continue
		}
		for _, v := range q[k] {
			if !slices.Contains(values, v) {
				return "Unsupported value for " + k
			}
		}
	}
	return ""
}
