# Closet Outfit Menu

A mobile-first outfit picker with a closet-aware AI stylist.

Run the app with Node.js. The server serves the page and proxies stylist requests
to the Gemini API, so opening `index.html` directly or using a static-only server
is not supported:

```bash
node server.js
```

Set `GEMINI_API_KEY` in the server environment before starting it. The optional
`GEMINI_MODEL` environment variable selects a model; it defaults to
`gemini-4-hydrogen`. Keep the API key out of browser code and source control.

Run the automated checks with:

```bash
node --test
```