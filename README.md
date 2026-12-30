# Relaybox Console

A React and TypeScript interface for [Relaybox](https://github.com/luvvbladess/relaybox). Enqueue a webhook, inspect its attempts and watch it reach a terminal state without refreshing the page.

## Getting started

Use Node.js 24.

```sh
npm ci
npm run dev
```

Open the URL Vite prints. The app starts in demo mode with a synthetic delivery. Enqueue another event to watch a simulated HTTP 503 followed by a successful attempt. The demo runs entirely in memory and does not send webhooks.

## Connect to a real backend

Start Relaybox using the Docker Compose instructions in its repository. It exposes its API at `http://127.0.0.1:8000`. The Vite proxy forwards `/api` to that address by default. For a different local address, set `RELAYBOX_API_URL` before starting Vite.

Enter the backend API token in the connection panel. With the local Compose setup, the backend README lists a disposable demo token and an endpoint named `demo`. Use that endpoint to enqueue a sample payload. Inspect the result using its delivery ID.

The console calls only two routes:

- `POST /events` with an idempotency key and JSON object
- `GET /events/{delivery_id}` to read status and attempt history

The backend doesn't expose a list endpoint, so the recent IDs panel includes only IDs opened during the current session. It is not a history of all deliveries.

The UI polls pending or processing deliveries every two seconds and stops on a terminal state or when the user pauses, changes delivery or disconnects. Network errors and server errors back off to a maximum interval of 30 seconds.

## Production build

```sh
npm run build
npm test
```

Serve the static files in `dist/` over HTTPS with a reverse proxy that maps `/api/*` to the Relaybox API. Vite's development proxy is not a production server.

The API token is held in React state and is not stored in localStorage. Anyone who can use the live console can submit events with their provided token. For shared deployments, use appropriate authentication at the reverse proxy and keep endpoint signing secrets on the backend; the frontend never needs them.

The tests cover payload validation, response parsing, request headers and demo idempotency/retry transitions. The demo is intentionally separate from the live HTTP client.
