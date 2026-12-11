#!/usr/bin/env bash
# Start Stripe-O-Matic 9000 (installs / updates dependencies first).
cd "$(dirname "$0")"
command -v node >/dev/null || { echo "Node.js 20+ is required: https://nodejs.org"; exit 1; }
npm install --omit=dev --no-audit --no-fund --loglevel=error
exec npm start
