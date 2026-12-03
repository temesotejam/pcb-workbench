#!/usr/bin/env bash
# Exercise the actual installer without network access or changing host packages.
set -euo pipefail
installer=${1:-scripts/install-kicad10.sh}
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
export PATH="$dir:$PATH" LOG="$dir/log"
cat > "$dir/apt-get" <<'MOCK'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$LOG"
if [[ ${FAIL_UPDATE:-0} == 1 && $* == *update ]]; then exit 100; fi
MOCK
cat > "$dir/apt-cache" <<'MOCK'
#!/usr/bin/env bash
v=10.0.8~ubuntu24.04.1
if [[ ${OLD_PACKAGE:-} == "$2" ]]; then v=7.0.11; fi
if [[ ${MISSING_PACKAGE:-} == "$2" ]]; then v='(none)'; fi
printf '  Candidate: %s\n' "$v"
MOCK
cat > "$dir/kicad-cli" <<'MOCK'
#!/usr/bin/env bash
printf '%s\n' "${CLI_VERSION:-10.0.8}"
MOCK
chmod +x "$dir/apt-get" "$dir/apt-cache" "$dir/kicad-cli"
run() { : > "$LOG"; bash "$installer" > "$dir/out" 2>&1; }
run
grep -q 'APT::Update::Error-Mode=any update' "$LOG"
grep -q 'kicad=10.0.8~ubuntu24.04.1 kicad-symbols=10.0.8~ubuntu24.04.1 kicad-footprints=10.0.8~ubuntu24.04.1' "$LOG"
for package in kicad kicad-symbols kicad-footprints; do
  if OLD_PACKAGE="$package" run; then exit 1; fi
  grep -q "KiCad 10 required: $package" "$dir/out"
  if grep -q ' install ' "$LOG"; then exit 1; fi
done
if MISSING_PACKAGE=kicad-symbols run; then exit 1; fi
if grep -q ' install ' "$LOG"; then exit 1; fi
if FAIL_UPDATE=1 run; then exit 1; fi
if grep -q ' install ' "$LOG"; then exit 1; fi
if CLI_VERSION=7.0.11 run; then exit 1; fi
grep -q 'KiCad CLI major version must be 10' "$dir/out"
echo '7 installer scenarios passed'
