# find-duplicate-tags.jq
#
# Companion aggregator to rules/custom-element-registration.yml. Takes one or more
# concatenated ast-grep `--json` match arrays — typically the rule's own matches, plus any
# app-specific wrapped-registration-helper matches a consumer merges in (see this package's README)
# — and reports every literal tag name that appears in more than one match, together with the files
# that registered it.
#
# Why this lives outside the ast-grep rule itself: ast-grep matches within one syntax tree at a
# time and has no "does this literal reappear in another match" primitive, so the cross-site (and
# cross-file) comparison this guardrail needs is expressed here instead, over the
# concatenated match list every caller already has from running the rule.
#
# Dynamic (non-literal) $TAG arguments are excluded — e.g. a wrapper helper's own body that calls
# `customElements.define(name, ctor)` with a variable, not a string literal, has no concrete tag to
# compare.

def unquote:
  ltrimstr("'") | ltrimstr("\"") | rtrimstr("'") | rtrimstr("\"");

add
| map(select(.metaVariables.single.TAG.text | test("^[\"']")))
| map({ tag: (.metaVariables.single.TAG.text | unquote), file: .file })
| group_by(.tag)
| map(select(length > 1))
| map({ tag: .[0].tag, files: (map(.file) | unique) })
