// Package web embeds the AI-Web console files.
package web

import (
	"embed"
	"io/fs"
)

//go:embed static
var static embed.FS

// Console returns the console files rooted at static/.
func Console() (fs.FS, error) {
	return fs.Sub(static, "static")
}
