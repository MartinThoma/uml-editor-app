# UML Editor

Write UML class diagrams as [Mermaid](https://mermaid.js.org/syntax/classDiagram.html) text on the left, edit them visually on the right, and download SVG or PNG. Runs entirely in your browser, installs as an app and works offline.

**Use it:** https://martinthoma.github.io/uml-editor-app/

```mermaid
classDiagram
  class Shape {
    <<abstract>>
    +String name
    +area()* double
  }
  Shape <|-- Circle
  Shape <|-- Rectangle
```

- Type Mermaid `classDiagram` text, or double-click the canvas, drag the connect handle, and edit names and members in place. Canvas edits change the text; positions stay out of it.
- Download as SVG (font embedded), PNG (2×) or `.mmd`.
- Press `?` in the app for shortcuts, the version and help.

## Development

```sh
make dev     # dev server with hot reload (no service worker)
make test    # unit tests
make e2e     # build, then browser tests with the installed Chrome
make run     # serve the production build (service worker, offline)
```

Read [PRODUCT.md](PRODUCT.md) (requirements), [DESIGN.md](DESIGN.md) (UI/UX) and [TECH.md](TECH.md) (architecture, caching and updates). Issues and pull requests are welcome.

## License

MIT
