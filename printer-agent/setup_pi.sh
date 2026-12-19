#!/usr/bin/env bash
set -euo pipefail

echo "=== PrintGo Raspberry Pi Agent Setup ==="

for cmd in node npm lpstat libreoffice; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "Warning: '$cmd' not found in PATH. Install missing runtime dependencies before starting."
  fi
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

npm ci --omit=dev

if [ ! -f .env ]; then
  cp .env.example .env
  echo "Created .env from .env.example — fill in BACKEND_URL, MACHINE_KEY, and PRINTER_NAME before starting."
fi

echo ""
echo "To run continuously under systemd (adjust User/WorkingDirectory in systemd/printgo-agent.service if needed):"
echo "  sudo cp systemd/printgo-agent.service /etc/systemd/system/"
echo "  sudo systemctl daemon-reload"
echo "  sudo systemctl enable --now printgo-agent"
echo "  sudo journalctl -u printgo-agent -f"
