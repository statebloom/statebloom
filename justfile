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

# Build and test what the changes since origin/main can affect. No hook runs it; CI runs every test
test-changed:
    node scripts/test-changed.mjs

# What the pre-push hook runs. CI builds and tests; `just test-changed` does it here, before a push
check: check-fast
