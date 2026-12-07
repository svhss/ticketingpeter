#!/usr/bin/env bash
# Pull the latest version from GitHub and restart the service.
# Usage (on the server):  /var/www/ticketingpeter.vitarius.hu/update.sh
set -euo pipefail

cd "$(dirname "$(readlink -f "$0")")"

echo "== git pull"
git pull --ff-only

echo "== restart ticketingpeter"
sudo systemctl restart ticketingpeter
sleep 1
systemctl --no-pager --lines=5 status ticketingpeter
