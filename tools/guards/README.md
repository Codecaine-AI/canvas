# Canvas read capture

Run these commands from the checkout. The capture needs Linux, libseccomp.so.2, Python 3, Bun and the workspace dependencies.

```sh
python3 -B -m unittest discover -s tools/guards
bun test ./tools/guards/read-capture.test.mjs
python3 tools/guards/preflight.py > before.json
# Run the same capture on the comparison revision.
python3 tools/guards/preflight.py > after.json
cmp before.json after.json
```

Use `--check` to run only the source environment audit. Each capture also runs that audit. Unknown literal environment names fail before Bun starts. The capture creates its own home, project, config file, action log and fixture directories under the system temporary directory. The child receives only these paths. The launcher disables Bun env files and package installation. A Linux syscall filter blocks connections and listeners. There is no configured dead URL to probe.

| Surface | Captured reads |
| --- | --- |
| Studio boards | List, style, board detail, SVG preview and conditional preview returning 304. |
| Studio evals | Run list, completed run detail and each file in the copied scorecard fixture. |
| MCP discovery | Initialize, tool list, resource list and each listed resource, including the contact sheet. |
| MCP calls | Capabilities, board list, open, guidance list, every advertised guidance topic, look and check. The capture compares invoked names to the engine's open-tool registry. |

HTTP calls run through the two Studio middleware handlers. MCP calls use the SDK client and linked in-memory transports. Board, section, run and artifact identifiers come from the fixture reads. Studio has no HTTP route registry. Review the route inventory when either handler gains a route.

Two raw captures differed only in the capabilities response's temporary workspace path. The capture checks that path before replacing it. Fixture file timestamps are fixed at copy time. The output preserves response status, headers and payloads. It records image bytes by length and SHA-256.

The annotation event stream has no finite response. The running-eval availability probe, live board previews and linked docs-server reads require external services. Electron static assets require the packaged app. Those reads are outside the capture.
