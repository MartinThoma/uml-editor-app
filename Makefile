PORT ?= 4173

.PHONY: help run dev build test e2e icons

help:
	@echo "make run     Build and serve the production app (service worker, offline) on PORT=$(PORT)"
	@echo "make dev     Start the Vite dev server (hot reload, no service worker)"
	@echo "make build   Type-check, build into dist/ and check the build"
	@echo "make test    Run the unit tests"
	@echo "make e2e     Build, then run the browser tests (uses the installed Chrome)"
	@echo "make icons   Render the PNG app icons from public/icons/*.svg (needs rsvg-convert)"

node_modules: package.json package-lock.json
	npm ci
	@touch node_modules

run: build
	@PORT=$(PORT) node scripts/serve.mjs

dev: node_modules
	npx vite --host 0.0.0.0

build: node_modules
	npm run build

test: node_modules
	npm test

e2e: build
	npm run test:e2e

icons:
	rsvg-convert -w 192 -h 192 public/icons/icon.svg -o public/icons/icon-192.png
	rsvg-convert -w 512 -h 512 public/icons/icon.svg -o public/icons/icon-512.png
	rsvg-convert -w 512 -h 512 public/icons/maskable.svg -o public/icons/maskable-512.png
	rsvg-convert -w 180 -h 180 public/icons/maskable.svg -o public/icons/apple-touch-icon.png
