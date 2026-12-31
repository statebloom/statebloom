#!/usr/bin/env bash
# Installs the Ubuntu packages that Playwright's browsers need, on a hosted runner.
#
# Usage: install-packages.sh <directory> <browser>...
#
# With the .deb files of an earlier run in <directory> it needs no network. Otherwise it downloads them
# there first. A slow mirror does not trip apt's own timeouts, which are for one that sends nothing, so
# each try has a limit; the next one leaves out the mirror the image prefers and keeps the files that
# are complete.
set -euo pipefail

saved=$1
shift

# Without package sources, apt has no place to download from. With them, it downloads the packages again
# although it is given the files, since the mirror offers the same versions.
install_saved() {
  compgen -G "$saved/*.deb" > /dev/null &&
    sudo apt-get install -y --no-install-recommends \
      -o Dir::Etc::SourceList=/dev/null -o Dir::Etc::SourceParts=/dev/null "$saved"/*.deb
}

# Playwright knows the list of packages and has no option to print it, so apt is told to stop
# after the download.
download() {
  local download_only=/etc/apt/apt.conf.d/zz-download-only limit
  sudo apt-get clean
  echo 'APT::Get::Download-Only "true";' | sudo tee "$download_only" > /dev/null
  for limit in 90 180 480; do
    if sudo bash "$(dirname "$0")/run-limited.sh" "$limit" \
      "$(command -v node)" node_modules/@playwright/test/cli.js install-deps "$@"; then
      sudo rm "$download_only"
      mkdir -p "$saved"
      cp /var/cache/apt/archives/*.deb "$saved"
      return
    fi
    echo "::warning::This Ubuntu mirror did not send the packages within $limit s."
    sudo sed -i '/priority:1$/d' /etc/apt/apt-mirrors.txt
  done
  echo '::error::No Ubuntu mirror sent the packages of the browsers in time. Rerun the job.'
  return 1
}

if ! install_saved; then
  download "$@"
  install_saved
fi
