#!/usr/bin/env bash
# Commits a results folder to the "evidence" branch. Evidence stays out of main, so main's ruleset is untouched
# and every run is kept: evaluations/<timestamp>/, screenshots/<timestamp>/, smoke/<timestamp>/.
# Usage: scripts/publish-evidence.sh <source folder> <destination folder>
set -euo pipefail
SRC="$1"
DEST="$2"
[ -d "$SRC" ] || { echo "nothing to publish: $SRC"; exit 0; }
WORK="$(mktemp -d)"
cp -r "$SRC/." "$WORK/"
git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
if git ls-remote --exit-code --heads origin evidence > /dev/null 2>&1; then
  git fetch --depth 1 origin evidence
  git switch -C evidence FETCH_HEAD
else
  git switch --orphan evidence
  git rm -rf --quiet . 2> /dev/null || true
  printf '# Evidence\n\nResults committed by the pipelines: evaluations, screenshots and smoke tests from real runs.\n' > README.md
  git add README.md
fi
mkdir -p "$DEST"
cp -r "$WORK/." "$DEST/"
git add "$DEST"
git commit --quiet -m "Evidence: $DEST (run ${GITHUB_RUN_ID:-local})"
for _ in 1 2 3; do git push --quiet origin evidence && break; git pull --quiet --rebase origin evidence; done
echo "Published $DEST to the evidence branch"
