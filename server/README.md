# Promise alerts

Sends "Rest over: next set" and the morning weigh-in reminder to the phone when Promise isn't on screen.
Cloudflare Worker + one Durable Object per phone. Free plan. No secrets: it makes its own signing keys on first use.

- `npm test`: reminder times and message encryption.
- `npx wrangler dev --port 8787 --var "SITES:http://localhost:5179" --var "PUSH_HOSTS:127.0.0.1:9988"`, then `node test/live.mjs`: times real alerts on this PC.
- `npx wrangler login` once, then `npm run deploy`. Put the address it prints in `PUSH_SERVER` (src/push.ts). Until then the app hides alerts.
