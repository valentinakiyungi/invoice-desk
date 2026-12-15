# Invoice Desk — web app

The Next.js front end for Invoice Desk. See the [main README](../README.md) for setup, configuration and deployment.

```bash
npm install
echo "NEXT_PUBLIC_API_URL=http://127.0.0.1:8000" > .env.local   # points the app at the backend
npm run dev                  # http://localhost:3000
```

`npm run build` creates a static site in `out/`. Set `NEXT_PUBLIC_API_URL=""` to build the no-server version that runs in the browser (this is what GitHub Pages uses).
