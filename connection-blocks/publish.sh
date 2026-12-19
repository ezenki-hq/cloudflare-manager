#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

npm login --scope=@ezenki
npm i
npm run build

# Publish the core first because every framework adapter depends on it.
npm publish --access public ./packages/core
npm publish --access public ./packages/react
npm publish --access public ./packages/vue
npm publish --access public ./packages/svelte

# Angular publishes the ng-packagr output, not its source workspace folder.
npm publish --access public ./packages/angular/dist
