# Development

From a [source checkout](./setup.md#from-source):

```bash
npm run typecheck && npm run lint && npm test && npm run build   # full gate
npm run dev       # tsx watch
```

**Windows:** run the tests from a path with an uppercase drive letter (`C:\...`); see [troubleshooting](./troubleshooting.md#windows-every-test-file-fails-before-running).

## Contributing

Work on `develop` or a short-lived feature branch, keep the full gate above green, and open a pull request against `main`. Do not commit to `main` directly. `docs/index.html` is the GitHub Pages landing page; the rest of the docs are Markdown in this folder.
