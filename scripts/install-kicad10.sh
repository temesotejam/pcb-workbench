#!/usr/bin/env bash
# Shared CI/container installer. Never silently fall back to Ubuntu's older KiCad.
set -euo pipefail
export LC_ALL=C
# The Launchpad API used by add-apt-repository can return transient HTTP 504.
# Retry only the official PPA registration; exhaustion must still fail closed.
if [[ ${1:-} == --add-ppa && $# == 1 ]]; then
  for attempt in 1 2 3 4; do
    if add-apt-repository --yes --no-update ppa:kicad/kicad-10.0-releases; then
      break
    fi
    if [[ $attempt == 4 ]]; then
      printf 'KiCad 10 PPA registration failed after %s attempts\n' "$attempt" >&2
      exit 1
    fi
    printf 'KiCad 10 PPA registration attempt %s failed; retrying\n' "$attempt" >&2
    sleep "$((attempt * 10))"
  done
elif [[ $# != 0 ]]; then
  printf 'Usage: %s [--add-ppa]\n' "$0" >&2
  exit 2
fi
apt_options=(-o Acquire::Retries=3 -o Acquire::Languages=none)
# A package can disappear between apt update and install (mirror rotation).
# Refresh indexes and revalidate every exact version on each bounded attempt.
for attempt in 1 2 3; do
  apt-get "${apt_options[@]}" -o APT::Update::Error-Mode=any update
  packages=()
  for package in kicad kicad-symbols kicad-footprints; do
    candidate=$(apt-cache policy "$package" | awk '$1 == "Candidate:" {print $2}')
    case "${candidate#*:}" in
      10.*) packages+=("$package=$candidate") ;;
      *) printf 'KiCad 10 required: %s candidate is %s\n' "$package" "${candidate:-missing}" >&2; exit 1 ;;
    esac
  done
  if apt-get "${apt_options[@]}" install -y --no-install-recommends "${packages[@]}"; then
    break
  else
    status=$?
  fi
  if [[ $status != 100 || $attempt == 3 ]]; then
    printf 'KiCad 10 installation failed (exit %s, attempt %s)\n' "$status" "$attempt" >&2
    exit "$status"
  fi
  printf 'KiCad 10 installation attempt %s failed; refreshing package indexes\n' "$attempt" >&2
  sleep "$((attempt * 10))"
done
version=$(kicad-cli version)
printf '%s\n' "$version"
case "$version" in
  10.*) ;;
  *) printf 'KiCad CLI major version must be 10\n' >&2; exit 1 ;;
esac
