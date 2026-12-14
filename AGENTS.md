* PRODUCT.md holds the requirements, DESIGN.md the UI/UX and visual design, TECH.md the technical choices. Keep all three up to date with every change, each in its own file.
* `src/ui/shortcuts.ts` is the only list of keyboard shortcuts; the help dialog renders it.
* The light `--uml-*` colors in `src/styles.css` and `EXPORT_PALETTE` in `src/export/exportDiagram.ts` must stay equal.
* Run `npm test` and `npm run test:e2e` (after `npm run build`) before handing work back.
