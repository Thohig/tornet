#!/bin/sh
# Packar servern till utläggningen: package.json, src/, server/ (utom data/) och tests/watch.js – bara filer som
# finns i git. Används av jobbet server i .github/workflows/pages.yml (och deploy/testa.sh).
#
#   sh deploy/packa.sh tornet.tgz
set -eu
cd "$(dirname "$0")/.."
OUT="${1:?ange filen, t.ex. tornet.tgz}"
LISTA=$(mktemp)
git ls-files package.json src server tests/watch.js | grep -v '^server/data/' > "$LISTA"
# (macOS tar: inga utökade attribut i paketet)
COPYFILE_DISABLE=1 tar -czf "$OUT" -T "$LISTA"
rm -f "$LISTA"
echo "$OUT: $(wc -c < "$OUT" | tr -d ' ') byte"
