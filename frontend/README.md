# dMessage web app

Next.js 16 app. See the [main README](../README.md) for setup, architecture and the user guide.

```bash
npm ci
npm run dev        # http://localhost:3000
npm run lint
npm run test:unit
npm run test:e2e   # Playwright, against a mocked network
```

Copy `.env.example` to `.env.local` for the contact form, attachments and fee sponsorship.
Contract ids come from `../deployment.json`.
