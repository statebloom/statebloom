# Shortcuts for the repository's pnpm scripts. CONTRIBUTING.md names the pnpm commands themselves,
# and CI calls them directly; nothing requires `just`.

# Machine-local recipes (not committed). Absent in a fresh clone; `import?`
# skips it silently rather than erroring.
import? 'private.just'

# Build every package and example, then run their tests
test:
    pnpm test

# Lint the repository
lint:
    pnpm lint

# Format the codebase
format:
    pnpm fmt:fix

# Check formatting without modifying files
fmt-check:
    pnpm fmt:check

# Fast static checks: no build, no tests
check-fast: lint fmt-check

# Build and test what the changes since origin/main can affect
test-changed:
    node scripts/test-changed.mjs

# The standard local verification set, which the pre-push hook runs. CI runs every test.
check: check-fast test-changed
