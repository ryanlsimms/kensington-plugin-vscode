# Changelog

## 0.0.2

- Resolve non-CDN CSS link references (e.g. `t.link({ href: '/vendor/bootstrap/…' })`
  served out of `node_modules` via `express.static`-style rewrites) so their classes
  are recognized. Uses progressive path-suffix matching, so URL prefixes that don't
  correspond to a real directory still resolve.
- Go-to-definition now jumps into externally-resolved CSS files as well as local
  project stylesheets.
- Cmd/Ctrl+hover on a hyphenated class (e.g. `d-flex`) now highlights the whole
  class token instead of splitting on hyphens.

## 0.0.1

- Initial release
