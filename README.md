# Closet Outfit Menu

A mobile-first outfit picker with a closet-aware AI stylist.

Run the app with Node.js. The server serves the page and proxies stylist requests
to OpenAI, so opening `index.html` directly or using a static-only server is not
supported:

```bash
node server.js
```

Set `OPENAI_API_KEY` in the server environment before starting it. The optional
`OPENAI_MODEL` environment variable selects a model; it defaults to
`gpt-4o-mini`. Keep the API key out of browser code and source control.

Run the automated checks with:

```bash
node --test
```