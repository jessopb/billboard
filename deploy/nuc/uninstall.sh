#!/bin/bash
# Removes the Billboard program and services. Presentations in /var/lib/billboard are kept.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run this with sudo." >&2; exit 1; }
systemctl disable --now billboard-kiosk billboard 2>/dev/null || true
rm -f /etc/systemd/system/billboard.service /etc/systemd/system/billboard-kiosk.service
systemctl daemon-reload
rm -rf /opt/billboard
echo "Removed. Your presentations are still in /var/lib/billboard."
