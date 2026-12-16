#!/usr/bin/env bash
# Read only the fixed Product config at the resolved deploy commit.
set -euo pipefail

fail() {
  echo '::error title=Deploy verify::deploy-verify.json is not readable at the resolved commit.' >&2
  exit 1
}
trap fail ERR

[[ "$DEPLOY_SHA" =~ ^[0-9a-f]{40}$ ]]
base="repos/${GITHUB_REPOSITORY}/git"
sha="$(gh api "${base}/commits/${DEPLOY_SHA}" 2>/dev/null | jq -ser --arg sha "$DEPLOY_SHA" '
  select(length == 1) | .[0] | select(type == "object" and .sha == $sha)
  | .tree.sha | select(type == "string" and test("^[0-9a-f]{40}$"))')"

for component in config product deploy-verify.json; do
  result="$(gh api "${base}/trees/${sha}" 2>/dev/null | jq -ser --arg sha "$sha" --arg name "$component" '
    select(length == 1) | .[0]
    | select(type == "object" and .sha == $sha and .truncated == false and (.tree | type == "array"))
    | .tree | select(
        all(.[]; type == "object"
          and (.path | type == "string" and length > 0 and (contains("/") | not))
          and (.sha | type == "string" and test("^[0-9a-f]{40}$"))
          and ((.type == "tree" and .mode == "040000")
            or (.type == "blob" and (.mode == "100644" or .mode == "100755" or .mode == "120000"))
            or (.type == "commit" and .mode == "160000"))))
    | [.[] | select(.path == $name)] | select(length <= 1)
    | if length == 0 then "absent" else
        .[0] | if $name == "deploy-verify.json" then
            select(.type == "blob" and (.mode == "100644" or .mode == "100755")
              and (.size | type == "number" and floor == . and . >= 0 and . <= 65536))
            | "\(.sha) \(.size)"
          else select(.type == "tree" and .mode == "040000") | .sha end
      end')"
  if [[ "$result" == absent ]]; then
    echo "::notice title=Deploy verify: no config::deploy/${SOURCE_BRANCH} has no deploy-verify.json; nothing verified."
    exit 0
  fi
  sha="${result%% *}"
done
size="${result#* }"
# Limit the data written even if the server ignores the tree's advertised size.
gh api "${base}/blobs/${sha}" -H 'Accept: application/vnd.github.raw+json' 2>/dev/null \
  | head -c 65537 >"$DEPLOY_CONFIG_FILE"
[[ "$(wc -c <"$DEPLOY_CONFIG_FILE")" -eq "$size" ]]
printf 'configured=true\n' >>"$GITHUB_OUTPUT"
