# Security Policy

## Reporting a vulnerability

Please do not open a public issue. Use the
[contact form](https://dmessage.vercel.app/contact) with the topic **Security report** and include:

- what an attacker can do, and what they need to do it
- steps to reproduce, or a proof of concept
- the commit or deployed version you tested

Please test only with your own wallets and accounts. There is no paid bug bounty at the moment.

Only the latest version on `master` is supported.

## Threat model

| Protected | Not protected |
| --- | --- |
| Message text, attachments and filenames | Who messaged whom, and when (public on-chain) |
| Message integrity, sender and recipient binding | Approximate message length (padded in 32-byte steps) |
| Detection of a changed contact key | Usernames and public keys (public on-chain) |

### Known limits

- **No forward secrecy.** Keys are static. Whoever obtains a private key can read past messages sent to or from it.
- **Keys are in `localStorage`.** Malware, a malicious browser extension, or a script running on this origin can read them.
- **Ads share the origin.** AdSense runs on public pages (`/`, `/about`, `/contact`, `/security`, `/privacy`) and never in app routes, but those pages share browser storage with the app. Moving the app to its own subdomain would remove this risk.
- **The app is served by a host.** Whoever controls the deployment could ship code that leaks keys.
- **Trust on first use.** A malicious RPC endpoint could supply a false key on first contact. Comparing safety numbers detects this.
- **Rate limits are per server instance.** The relayer's and the upload route's daily caps can be exceeded across several instances. Keep the sponsor account's balance low.
- **Messages sent before December 2026 were not encrypted.** They remain publicly readable on-chain and are labelled in the app.
- **No independent audit** of the contracts or the cryptography.

## If a secret leaks

| Secret | Action |
| --- | --- |
| `PINATA_JWT` | Revoke it in Pinata, then set a new one in Vercel |
| `SPONSOR_SECRET` | Move the remaining XLM out, create a new sponsor account, update Vercel |
| `RESEND_API_KEY` | Revoke it in Resend, then set a new one in Vercel |
