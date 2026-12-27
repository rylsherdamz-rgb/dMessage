# dMessage

**Escape the surveillance. Own your conversations.**

**Live deployment:** [dmessage.vercel.app](https://dmessage.vercel.app)
**Launch announcement:** [X/Twitter](https://x.com/ChichiCode0/status/2071622052705157436?s=20)
**Promo video:**

<video src="https://raw.githubusercontent.com/rylsherdamz-rgb/dMessage/level6/frontend/public/dmessage-promo.mp4" controls autoplay loop muted playsinline style="max-width:100%;border-radius:12px;"></video>

## Project Description

dMessage is a decentralized, end-to-end encrypted messaging platform built on the Stellar blockchain — created so you can talk without being listened to, mined, traded, or fed into someone's AI training pipeline.

Big tech companies treat your private conversations as their free data mine. Every message, every contact, every metadata point is scraped, analyzed, and used to train models you'll never control and profits you'll never see. dMessage exists to break that cycle.

Your data is not their product. Your words are not their training set.

Messages are encrypted on your device using ECDH P-256 key exchange + AES-256-GCM, then written to the recipient's inbox on the Stellar Soroban blockchain. Attachments and long messages are encrypted and stored on IPFS. There is no message database to breach. Who messaged whom, and when, is public on-chain: see [SECURITY.md](SECURITY.md) for exactly what is and isn't protected.

## Project Vision

A world where:
- Your identity is your wallet — not a login tied to your real name, phone number, or email
- Your messages are private by default — end-to-end encrypted before they leave your device
- Your data stays yours — no one can resell, train on, or monetize your conversations
- Your communication is uncensorable — no intermediary can decide who you're allowed to talk to

## Key Features

- **Stellar Wallet Identity**: Login with Freighter, Albedo, or any Stellar wallet via Wallet Kit
- **End-to-End Encryption**: ECDH P-256 + HKDF + AES-256-GCM (Web Crypto API). The app refuses to send anything it can't encrypt
- **Safety Numbers**: Verify contacts out-of-band; key changes pause sending until you accept them
- **Encrypted Key Backup**: Move your keys between devices with a passphrase-protected file
- **Invite Links**: Share `/invite/<address>` to start a chat
- **Decentralized Storage**: Soroban for encrypted messages, IPFS for encrypted attachments and long messages
- **Real-time Threads**: Live message updates via React Query + Soroban contract queries
- **Media Support**: Text and image sharing with IPFS pinning
- **Wallet Integration**: Native Stellar transaction signing for contract interactions
- **Low Gas Costs**: Optimized Soroban storage patterns using persistent storage
- **Gasless / Fee Sponsorship**: A sponsor/relayer can pay a user's fee via Stellar fee-bump, so new users transact without holding XLM (on-chain sponsorship accounting via `*_sponsored` functions)
- **Open Source**: Fully auditable smart contracts and frontend code
- **Dark Theme**: Modern UI with Tailwind CSS v4, custom OKLCH color system
- **3D Landing Page**: Interactive hero scene with Three.js and Framer Motion

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Blockchain | Stellar Soroban (Rust smart contracts) |
| Frontend | Next.js 16, React 19, TypeScript 5 |
| Styling | Tailwind CSS v4, OKLCH color system |
| 3D Graphics | Three.js, React Three Fiber, Drei |
| Animation | Framer Motion 12 |
| State/Data | TanStack React Query 5 |
| Wallet | Stellar Wallet Kit 2 |
| Crypto | Web Crypto API (ECDH P-256, AES-GCM-256) |
| Storage | IPFS (pinning service + gateway) |
| CI/CD | GitHub Actions (Soroban deploy + Vercel) |

## Architecture

```
┌─────────────────────┐     ┌──────────────────────┐
│   Next.js Frontend  │     │   IPFS (Content)      │
│   (React 19)        │────▶│   Encrypted blobs     │
│                     │     └──────────────────────┘
│  - Wallet Provider  │
│  - E2EE Crypto      │     ┌──────────────────────┐
│  - React Query      │────▶│   Stellar Soroban    │
│  - Tailwind CSS     │     │   (Metadata/Hashes)  │
└─────────────────────┘     │                      │
                            │  - UserRegistry      │
                            │  - SocialGraph       │
                            │  - MessageContract   │
                            └──────────────────────┘
```

### Smart Contracts

| Contract | Description |
|----------|-------------|
| **UserRegistry** | Stores user profiles: usernames, ECDH public keys, IPFS metadata links |
| **SocialGraph** | Creates deterministic conversation references, maintains per-user conversation lists |
| **MessageContract** | Inbox-per-recipient message storage with paginated retrieval and read receipts |

### Contract Flow

![Account creation flow](images/account.png)
![Message sending flow](images/messages.png)
![Social graph visualization](images/social_graph.png)
![Test suite results](images/test.png)
![User registry contract](images/user_registry.png)

## Smart Contract API

Every state-changing function has a `*_sponsored` variant for gasless / fee-sponsored
use (see [Advanced Features](#advanced-features)).

### UserRegistry
- `register_user(caller, username, encryption_pubkey, metadata_ipfs)` — Register or update your profile
- `register_user_sponsored(sponsor, caller, …)` — Gasless register; `sponsor` pays the fee (fee-bump) and is recorded on-chain
- `get_user(addr)` — Get a user's profile by their Stellar address
- `get_sponsored_count(sponsor)` — How many actions a sponsor has paid for

### SocialGraph
- `ensure_conversation(caller, user_a, user_b)` — Create or get a deterministic conversation between two users
- `ensure_conversation_sponsored(sponsor, caller, user_a, user_b)` — Gasless variant; `sponsor` pays via fee-bump
- `get_user_conversations(user_addr)` — Get all conversation references for a user
- `get_sponsored_count(sponsor)` — How many actions a sponsor has paid for

### MessageContract
- `send_message(sender, recipient, content)` — Store a message in the recipient's inbox
- `send_message_sponsored(sponsor, sender, recipient, content)` — Gasless send; `sponsor` pays via fee-bump
- `get_messages(user, page, page_size)` — Paginated inbox retrieval
- `mark_as_read(caller, index)` — Mark a message as read
- `mark_as_read_sponsored(sponsor, caller, index)` — Gasless mark-as-read; `sponsor` pays via fee-bump
- `my_message_count(user)` — Get the total message count for a user
- `get_sponsored_count(sponsor)` — How many actions a sponsor has paid for

## Advanced Features

### Fee Sponsorship — Gasless Transactions via Fee-Bump

The current contracts (see [`contracts/gasless/`](contracts/gasless)) let a
**sponsor/relayer pay a user's transaction fee**, so a brand-new user with **no
XLM** can register, send messages, and mark them read — a fully gasless
experience.

**How fee-bump works on Stellar.** A fee-bump is a transaction-envelope feature,
not contract logic. One transaction is wrapped inside another:

```
┌─────────────────────────────────────────────┐
│  FeeBumpTransaction (OUTER)                   │
│  • feeSource  = SPONSOR account               │  ← pays the XLM fee
│  • signatures = [ sponsor's signature ]        │
│   ┌─────────────────────────────────────────┐ │
│   │  Transaction (INNER)                      │ │
│   │  • source     = USER account              │ │  ← the real action
│   │  • operation  = InvokeHostFunction(...)   │ │     (calls the contract)
│   │  • Soroban auth signed by USER            │ │
│   └─────────────────────────────────────────┘ │
└─────────────────────────────────────────────┘
```

1. The user signs the Soroban auth entries of the inner transaction (this is what
   satisfies `caller.require_auth()` / `sender.require_auth()` in the contract).
2. A sponsor account wraps it in a `FeeBumpTransaction` (fee source = sponsor),
   signs the outer envelope, and submits it.
3. The network charges the **sponsor**; the user spends nothing.

**Security.** The user's signature covers the inner transaction, and the sponsor
**cannot alter it** — any change invalidates the user's signature and the Soroban
auth entries. The sponsor controls *whether* the action is paid for, never *what*
the action does.

**On-chain accountability (what the contracts add).** Fee-bump alone leaves no
contract-level record of who sponsored whom. Each state-changing function gains a
`*_sponsored` variant that:

- requires `sponsor.require_auth()` (the sponsor cryptographically consents, so the
  tally cannot be forged) **and** the user's own `require_auth()`;
- increments a per-sponsor counter readable via `get_sponsored_count(sponsor)`;
- emits a `Sponsored` event with `(sponsor, user)` topics.

This enables relayer analytics, rate-limiting, and abuse prevention (e.g. "this
sponsor has funded N actions this month — stop relaying"). The original,
self-paid functions are kept intact and still work — including transparently
under a fee-bump.

### Migration Note — New Contracts & Deprecations

This release **redeployed all three contracts** as gasless / fee-sponsored
versions (addresses in the [Current — Gasless](#current--gasless--fee-sponsored-in-use)
table) and repointed the frontend, `.env.example`, and `deployment.json` to them.

The previous non-gasless contracts are **deprecated** — kept on-chain and in the
repo (`contracts/user_registry`, `contracts/social_graph`, `contracts/messages`)
for history and verification, but no longer used by the app. See the
[Deprecated Contracts](#deprecated-contracts-kept-for-reference-no-longer-used)
table for their addresses and WASM hashes.

## Contract Deployment

#### Current — Gasless / Fee-Sponsored (in use)

These contracts add **Fee Sponsorship**: a sponsor/relayer account can pay a user's
transaction fee via a Stellar fee-bump transaction, so users transact without holding
XLM. Each state-changing function has a `*_sponsored` variant that records on-chain
sponsorship (`get_sponsored_count`, `Sponsored` event). Source lives in
[`contracts/gasless/`](contracts/gasless).

> **Security-hardened build.** These are the audited versions (see
> [`contracts/gasless/SECURITY_AUDIT.md`](contracts/gasless/SECURITY_AUDIT.md)):
> indexed inbox storage (no unbounded-growth DoS), participant-only conversation
> creation, persistent-entry TTL bumping, 32-byte pubkey validation, global
> username uniqueness, and message/field size caps. The earlier (pre-audit)
> gasless build is listed under [Deprecated](#deprecated-contracts-kept-for-reference-no-longer-used).

| Contract | Address | WASM Hash (SHA256) |
|----------|---------|-------------------|
| UserRegistry (gasless) | `CDHJHY3LQWJM3PPKGFA6QRDUK2JQU5DQEBFKL42I3UEZNNM6IRFF76DJ` | `053d3a283dc2fdd605f53420e1f169adc0036b8edbcab16ef38139637ccc5627` |
| SocialGraph (gasless) | `CC3SRPHPKC4WIEJUSQY5KKUSHCBO2Y77VDXIDRKX6XVZLHKTIOQEPULK` | `435836ec67d6ae80557ff606ee80f6178fbd30a3cc6fc79956b46c486d56ad6a` |
| MessageContract (gasless) | `CAGETMAVXLCMB7NLZFF6TPHVAXJAQY4DQ2CTJWPQP5TL32PLQT7IVBEO` | `9133e011abaa8537d6f271378b3920f884976c94adcf4445f1b6f051cb5af26a` |

Explorer: [UserRegistry](https://stellar.expert/explorer/testnet/contract/CDHJHY3LQWJM3PPKGFA6QRDUK2JQU5DQEBFKL42I3UEZNNM6IRFF76DJ) · [SocialGraph](https://stellar.expert/explorer/testnet/contract/CC3SRPHPKC4WIEJUSQY5KKUSHCBO2Y77VDXIDRKX6XVZLHKTIOQEPULK) · [Messages](https://stellar.expert/explorer/testnet/contract/CAGETMAVXLCMB7NLZFF6TPHVAXJAQY4DQ2CTJWPQP5TL32PLQT7IVBEO)

The gasless contracts were deployed by account [`GDTPJE3COWLAYGDQ4GOGZF64CLHME6HJ5AVDO2ZC44HZXCHJZUXCEPAM`](https://stellar.expert/explorer/testnet/account/GDTPJE3COWLAYGDQ4GOGZF64CLHME6HJ5AVDO2ZC44HZXCHJZUXCEPAM).

#### Deprecated Contracts (kept for reference, no longer used)

The previous non-gasless contracts remain on-chain and in the repo for history and
verification, but the frontend no longer points to them.

| Contract | Address | WASM Hash (SHA256) | Status |
|----------|---------|-------------------|--------|
| UserRegistry (audited, strict 32-byte pubkey) | `CCJO373LK257MCNEEQ24NWLL34RN34HBASNN3ASP7SBZKCA4YSUAKOF2` | `dbd3df271dd71f33ef8984266fca44251e5db103b018c63b453f4c6b55d88988` | deprecated |
| UserRegistry (gasless v1, pre-audit) | `CD3SG54U3XKT4SOK2T25HZRF244Q5KWSXCKTNCIQH44ZPBB2OZ4F6YZG` | `1565c6a47be7c5a04496764d56348e98e0f9f243046e42442a788cd13460cf4c` | deprecated |
| SocialGraph (gasless v1, pre-audit) | `CCEOAERFEEVPFRVKMIXYBWQGS5H5N7ZYNY2JJ37TG4AI4V2W5XGFGB2Q` | `2eebe3418e6e78b2c471d88e6136d77cf2a4f957c7221b4e15b2575b0a6a5724` | deprecated |
| MessageContract (gasless v1, pre-audit) | `CDK2AI4JMCD6I53TCYKL5WISQADKE6VHQKHRWK7NTFJ2TQOSM2RIIYY3` | `64194f4ea00d6970a4819d1977c700163f2d9df75f242ad139e7e49e15baa995` | deprecated |
| UserRegistry (non-gasless) | `CAFHDYYSSR7A5MRMTNY457HDDBBWYJZAQNZ22NT7TOMMBRSNC2OOBYHA` | `000a21be277fa53e1e91b5cbea85b20d8638dfac07396c157b2894b6f3742964` | deprecated |
| SocialGraph (non-gasless) | `CCI7DBNILBDTLR2KF24I7647H5JGUSMEJDHXS6D7H6GPSQ3WEBJMUPM7` | `2f1eaee677be5dbd9124a715efb47c432c496681f0145f9e27d3c3153a48401c` | deprecated |
| MessageContract (v2) | `CATLF3WXUG3GMD2J4XIOIYVE3ND7PBFYYXHPS4632ZXEPJPNGYNAEZK7` | `98221de14f435ac68060c3e7494da96819563467ed46ce78ce8d1e618e1bb51d` | deprecated |
| MessageContract (v1) | `CAXNXU2GV45Y7TXDLDJNOVQQ74P4LSX2D5PWRAN52GH3GPVLR423E3TK` | `8a17841a2e9ad82147154ff43d57d0a9f82bddea4880922208803d546b10bf6e` | deprecated |

Explorer (deprecated): [UserRegistry gasless v1](https://stellar.expert/explorer/testnet/contract/CD3SG54U3XKT4SOK2T25HZRF244Q5KWSXCKTNCIQH44ZPBB2OZ4F6YZG) · [SocialGraph gasless v1](https://stellar.expert/explorer/testnet/contract/CCEOAERFEEVPFRVKMIXYBWQGS5H5N7ZYNY2JJ37TG4AI4V2W5XGFGB2Q) · [Messages gasless v1](https://stellar.expert/explorer/testnet/contract/CDK2AI4JMCD6I53TCYKL5WISQADKE6VHQKHRWK7NTFJ2TQOSM2RIIYY3) · [UserRegistry](https://stellar.expert/explorer/testnet/contract/CAFHDYYSSR7A5MRMTNY457HDDBBWYJZAQNZ22NT7TOMMBRSNC2OOBYHA) · [SocialGraph](https://stellar.expert/explorer/testnet/contract/CCI7DBNILBDTLR2KF24I7647H5JGUSMEJDHXS6D7H6GPSQ3WEBJMUPM7) · [Messages v2](https://stellar.expert/explorer/testnet/contract/CATLF3WXUG3GMD2J4XIOIYVE3ND7PBFYYXHPS4632ZXEPJPNGYNAEZK7) · [Messages v1](https://stellar.expert/explorer/testnet/contract/CAXNXU2GV45Y7TXDLDJNOVQQ74P4LSX2D5PWRAN52GH3GPVLR423E3TK)

The deprecated contracts were deployed by [`GDTPJE3COWLAYGDQ4GOGZF64CLHME6HJ5AVDO2ZC44HZXCHJZUXCEPAM`](https://stellar.expert/explorer/testnet/account/GDTPJE3COWLAYGDQ4GOGZF64CLHME6HJ5AVDO2ZC44HZXCHJZUXCEPAM) (v1) and [`GDHP5PPKFRCC23E6MSNDKC7UCHYNTV74DJI7UYR7EDR4YMSGCL3KTZQH`](https://stellar.expert/explorer/testnet/account/GDHP5PPKFRCC23E6MSNDKC7UCHYNTV74DJI7UYR7EDR4YMSGCL3KTZQH) (v2).

### Source Verification

Anyone can verify the **current (gasless)** contracts by rebuilding from source:

```bash
# 1. Clone the repo at the deployment commit (audited gasless build, branch level6)
git checkout 4b40a6d

# 2. Build each gasless contract (wasm32v1-none)
cd contracts/gasless/user_registry_gasless && stellar contract build && cd -
cd contracts/gasless/social_graph_gasless && stellar contract build && cd -
cd contracts/gasless/messages_gasless && stellar contract build && cd -

# 3. Compare SHA256 hashes
sha256sum contracts/gasless/target/wasm32v1-none/release/*.wasm
# The output should match the gasless WASM hashes in the table above
```

The deprecated (non-gasless) contracts can still be verified by building
`contracts/user_registry`, `contracts/social_graph`, and `contracts/messages`.

The deployment manifest with full metadata (current + deprecated) is at
[`deployment.json`](deployment.json).


### Mainnet Deployment

The gasless / fee-sponsored contracts are deployed on **Stellar Mainnet**:

| Contract | Address | WASM Hash (SHA256) |
|----------|---------|-------------------|
| UserRegistry (gasless) | `CBXX465FRKWQMWPPX3YDEBHPHC2K2L55VWLCPZCRRZB77ZVDABFC33YY` | `053d3a283dc2fdd605f53420e1f169adc0036b8edbcab16ef38139637ccc5627` |
| SocialGraph (gasless) | `CBUC7OBYGSMRIHPARU4B77M4LSRPY5X7LSGOGYO3HZXH5RFAPP752CY5` | `435836ec67d6ae80557ff606ee80f6178fbd30a3cc6fc79956b46c486d56ad6a` |
| MessageContract (gasless) | `CB4YOOUV3MLKN6AMRFETCYAD2HRHFUI45IUUCE3KXAJTZZJYBMOG76WX` | `6f94bcd729179502f0461b1095162d447377fc098571b793dbbca75dfcf1b462` |

Deployed by [`GCJJ7WCTRWLR7YLOWZH6VGCYKZ62HG2N7US7AUQPT762GDN7HFA4Y7Q5`](https://stellar.expert/explorer/public/account/GCJJ7WCTRWLR7YLOWZH6VGCYKZ62HG2N7US7AUQPT762GDN7HFA4Y7Q5).

Explorer: [UserRegistry](https://stellar.expert/explorer/public/contract/CBXX465FRKWQMWPPX3YDEBHPHC2K2L55VWLCPZCRRZB77ZVDABFC33YY) · [SocialGraph](https://stellar.expert/explorer/public/contract/CBUC7OBYGSMRIHPARU4B77M4LSRPY5X7LSGOGYO3HZXH5RFAPP752CY5) · [Messages](https://stellar.expert/explorer/public/contract/CB4YOOUV3MLKN6AMRFETCYAD2HRHFUI45IUUCE3KXAJTZZJYBMOG76WX)

## Getting Started

### Prerequisites
- Node.js 20+
- Rust 1.75+ (with `wasm32-unknown-unknown` target)
- Stellar Freighter browser extension (for wallet connection)

### Setup

```bash
# Clone and install
git clone https://github.com/rylsherdamz-rgb/dMessage.git
cd dMessage

# Install frontend dependencies
cd frontend && npm install && cd ..

# Build smart contracts (current / gasless)
cd contracts/gasless/user_registry_gasless && stellar contract build && cd -
cd contracts/gasless/social_graph_gasless && stellar contract build && cd -
cd contracts/gasless/messages_gasless && stellar contract build && cd -
```

### Environment

Copy `.env.example` to `.env.local` and fill in your values:

```bash
cp frontend/.env.example frontend/.env.local
```

Required variables:
- `NEXT_PUBLIC_SOROBAN_RPC` — Soroban RPC endpoint (defaults to Stellar Testnet)
- `NEXT_PUBLIC_CONTRACT_USER_REGISTRY` — Deployed UserRegistry contract ID
- `NEXT_PUBLIC_CONTRACT_SOCIAL_GRAPH` — Deployed SocialGraph contract ID
- `NEXT_PUBLIC_CONTRACT_MESSAGES` — Deployed MessageContract contract ID
- `PINATA_JWT` — Pinata key for encrypted attachments. Server-only: never prefix it with `NEXT_PUBLIC_`

### Run Development Server

```bash
cd frontend && npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

## UI Screenshots

![Landing page](images/landing.png)
![Dashboard](images/dashboard-1.png)
![Dashboard contacts](images/dashboard-2.png)
![Dashboard messages](images/dashboard-3.png)
![Dashboard profile](images/dashboard-4.png)
![UI screenshot 2](images/ui-2.png)
![UI screenshot 3](images/ui-3.png)
![UI screenshot 4](images/ui-4.png)
![UI screenshot 5](images/ui-5.png)
![UI screenshot 6](images/ui-6.png)

## Proof of Users — On-Chain Activity

Users registered and interacting via the deployed Soroban contracts on testnet:

![User registry usage](images/proof_of_users/user_registry.png)
![Social graph usage](images/proof_of_users/social_graph.png)
![Message contract usage](images/proof_of_users/message_contract.png)

## Proof of Users & Transactions — Mainnet

Real users registered and interacting via the deployed Soroban contracts on **Stellar Mainnet**:

| Contract | Screenshot |
|----------|-----------|
| UserRegistry | ![User registry mainnet](images/mainetnet/user_registry_main.png) |
| SocialGraph | ![Social graph mainnet](images/mainetnet/social_graph_main.png) |
| MessageContract | ![Message contract mainnet](images/mainetnet/message_main.png) |

## Vercel Analytics

![Vercel analytics](images/vercel_analystics.png)

## User Feedback

dMessage was user-tested with 20 participants who provided feedback via Google Form. The raw responses and a summary of requested changes are linked below.

| Resource | Link |
|----------|------|
| Feedback Form (testnet) | [Google Form](https://docs.google.com/forms/d/e/1FAIpQLSc7hyuuQ1cFdldSA9DytbcR9kwo9EXT2DLPiszzqrrfrfwKVQ/viewform) |
| Response Spreadsheet (testnet) | [Google Sheets](https://docs.google.com/spreadsheets/d/1Mif_PoLEXyziO1vClWaE9RXGxwJ5rDX-RVXyJ128YbA/edit?resourcekey=&gid=213717360#gid=213717360) |
| Feedback Form (mainnet) | [Google Form](https://docs.google.com/forms/d/1zyI5leUeJs8zXXplWS0bevn90VjuJLDtx1kdT9P-jPs) |
| Response Spreadsheet (mainnet) | [Google Sheets](https://docs.google.com/spreadsheets/d/1u0ba0UQ0kQsyYf9Z12CEDyTedTqyoJE17AXHWmzmjRA/edit?resourcekey=&gid=2076078332#gid=2076078332) |

**Top requested improvements (ordered by frequency):**

1. **QR code integration** — scanner for wallet addresses, shareable QR per profile/chat
2. **Onboarding improvements** — guided tour, better first-run experience, feature highlights
3. **Search** — filter conversations and contacts
4. **Dark mode** — theme toggle for night-time use
5. **Read receipts** — delivery indicators and read status on messages
6. **Notification customization** — per-contact sounds, more variety
7. **Group chats** — multi-party encrypted conversations
8. **Emoji picker** — inline emoji selection while typing
9. **File sharing** — send images and files beyond text
10. **Disappearing messages** — auto-delete after viewing

Full details available in the [response spreadsheet](https://docs.google.com/spreadsheets/d/1Mif_PoLEXyziO1vClWaE9RXGxwJ5rDX-RVXyJ128YbA/edit?resourcekey=&gid=213717360#gid=213717360).

- **User Feedback Folder:** `user_feedback/` ([Excel export](user_feedback/dMessage%20FeedBack%20%28Responses%29.xlsx))

**Demo video:**

<video src="https://raw.githubusercontent.com/rylsherdamz-rgb/dMessage/level6/frontend/public/dmessage-promo.mp4" controls autoplay loop muted playsinline style="max-width:100%;border-radius:12px;"></video>

[Watch on Google Drive (backup)](https://drive.google.com/file/d/1q4tBQcAu1VbC3sjbPo7HwJt_wO5Mg772/view?usp=sharing)

### User Feedback Iteration Summary

We collected structured feedback from real testers (see `user_feedback/`) and shipped a round of changes based on the most-requested items. The table below maps recurring feedback to what was actually changed in the codebase.

| # | What users asked for | What we changed | Status |
|---|----------------------|-----------------|--------|
| 1 | Dark mode toggle for late-night use | Added a Light/Dark theme toggle in **Settings → Appearance**; replaced hardcoded `text-white` styles with the themeable `--text` CSS variable across the dashboard, settings, and conversation sidebar so text stays readable in both modes | ✅ Shipped |
| 2 | QR codes for sharing wallet addresses | Added a new `QrCode` component (`frontend/src/components/ui/QrCode.tsx`, backed by the `qrcode` package) and surfaced it in **Settings → Account → Share your address** | ✅ Shipped |
| 3 | Search / filter for conversations | Added a conversation filter in the sidebar with a `⌘K` keyboard shortcut | ✅ Shipped |
| 4 | Read receipts / delivery indicators | Added ✓ (delivered) and ✓✓ (read) status indicators backed by the on-chain `mark_as_read` receipt | ✅ Shipped |
| 5 | Emoji picker in chat | Added an emoji picker to the message composer | ✅ Shipped |
| 6 | File sharing beyond text | Added image/file attachments uploaded to IPFS with only the CID sent on-chain (Messenger-style attachment chip UX) | ✅ Shipped |
| 7 | Keyboard shortcuts for power users | Added shortcuts (e.g. `⌘K` to filter conversations) | ✅ Shipped |
| 8 | Better mobile experience | Improved mobile responsiveness across the dashboard and sidebar layouts | ✅ Shipped |
| 9 | Notification sound variety, group chats, disappearing messages | Tracked on the roadmap (see [Future Scope](#future-scope)) | 🔜 Planned |
| 10 | Clearer onboarding / empty states | Improved the dashboard welcome/empty state and added an in-README User Guide; richer interactive onboarding tracked for a future iteration | ◑ Partial |

### Documentation updates in this iteration

- Added a full **Technical Documentation** section (cryptographic protocol, smart-contract architecture, frontend architecture, project structure)
- Added a **User Guide** (getting started, features, troubleshooting)
- Added **Community & Contributions** guidelines
- Added the launch announcement and embedded promo video links
- Pointed the promo video raw link at the `level5` branch

## Presentation

View the dMessage pitch deck:

- **Interactive:** [Gamma Presentation](https://gamma.app/docs/dMessage-dq4tl7fbm2p9cxk?mode=doc)
- **PDF:** [`ppt/dMessage.pdf`](ppt/dMessage.pdf)

## Technical Documentation

### Cryptographic Protocol

All cryptography is in [`frontend/src/lib/crypto.ts`](frontend/src/lib/crypto.ts) and uses the browser's Web Crypto API:

1. **Key generation**: Each wallet address gets its own ECDH P-256 keypair, stored in `localStorage`. Retired keys are kept so older messages stay readable.
2. **Key registration**: The public key (SPKI, 91 bytes) is published in `UserRegistry` during registration.
3. **Key agreement**: `ECDH(Alice_priv, Bob_pub)` goes through HKDF-SHA-256, bound to both addresses, to give a 256-bit AES key.
4. **Encryption**: AES-256-GCM with a random 12-byte IV. Plaintext is padded in 32-byte steps. The header and both addresses are authenticated.
5. **Storage**: The envelope (magic, two 4-byte key ids, IV, ciphertext) goes on-chain if it fits in 256 bytes. Longer bodies and attachments are encrypted with one-time random keys and stored on IPFS; those keys travel inside the encrypted envelope.

### Smart Contract Architecture

The system uses three Soroban contracts. The currently deployed versions are the
gasless / fee-sponsored copies in [`contracts/gasless/`](contracts/gasless); the
original non-gasless sources remain for reference:

- **UserRegistry** (`contracts/user_registry/src/lib.rs`): Maps Stellar addresses to usernames, ECDH public keys, and IPFS metadata links. Implements `register_user` and `get_user` with persistent bumpable storage.

- **SocialGraph** (`contracts/social_graph/src/lib.rs`): Tracks user conversation lists. `ensure_conversation` creates a sorted, deterministic conversation reference between two users. `get_user_conversations` returns paginated results.

- **MessageContract** (`contracts/messages/src/lib.rs`): Per-recipient inbox model. Each message stores `(sender, content_cid, timestamp, read)` in a `Vec` mapped to the recipient's address. Supports paginated reads, read receipts, and message counting.

The gasless variants ([`contracts/gasless/`](contracts/gasless)) keep these exact
functions and add `*_sponsored` entry points plus per-sponsor accounting (see
[Advanced Features](#advanced-features)).

### Frontend Architecture

- **Wallet Integration**: `WalletProvider` wraps the app, connecting via Stellar Wallet Kit. Supports Freighter, Albedo, and Wallet Connect.
- **Key Management**: `keystore.ts` stores per-address keyrings, pins peer keys and handles encrypted backups.
- **Encryption Pipeline**: `useSecureChannel` decides whether a chat can be encrypted; `crypto.ts` seals and opens messages.
- **Data Fetching**: React Query manages contract state with configurable polling intervals for real-time updates.
- **IPFS Layer**: `ipfs.ts` encrypts blobs and uploads them through `/api/ipfs`, which holds the Pinata key.

### Project Structure

```
dMessage/
├── contracts/           # Soroban smart contracts (Rust)
│   ├── user_registry/   # Profile & key management (deprecated, non-gasless)
│   ├── social_graph/    # Conversation indexing (deprecated, non-gasless)
│   ├── messages/        # Inbox message storage (deprecated, non-gasless)
│   └── gasless/         # Current fee-sponsored contracts (in use)
├── frontend/            # Next.js 16 application
│   └── src/
│       ├── app/         # Pages & routing
│       ├── components/  # React components
│       ├── hooks/       # React Query hooks
│       └── lib/         # Crypto, IPFS, Stellar utils
├── ppt/                 # Pitch deck materials
├── user_feedback/       # Collected user feedback data
└── images/              # Screenshots & diagrams
```

## User Guide

### Getting Started

1. **Install Freighter**: Download the [Freighter](https://freighter.app) browser extension and create a Stellar wallet. Switch the network to **Testnet** in Freighter settings.

2. **Get Test XLM**: Visit the [Stellar Lab Friendbot](https://laboratory.stellar.org/#account-creator?network=test) and fund your wallet address with testnet lumens.

3. **Connect**: Go to [dmessage.vercel.app](https://dmessage.vercel.app) and click **Connect Wallet**. Approve the connection in Freighter.

4. **Create Your Profile**:
   - Choose a username (letters, numbers, underscores — not just digits)
   - Your encryption keypair is generated automatically in your browser
   - Sign the registration transaction via Freighter when prompted

5. **Start a Conversation**:
   - Copy another user's Stellar address (you can find yours in **Settings → Account → Address**)
   - Paste it into the search bar in the sidebar
   - Click the conversation to open it
   - Type your message and hit send

### Features

- **Dark/Light Mode**: Toggle in **Settings → Appearance**.
- **QR Code**: In **Settings → Account**, click the QR code to share your address.
- **Read Receipts**: Messages show ✓ (delivered) and ✓✓ (read) indicators.
- **Encryption Keys**: Manage your keypair in **Settings → Encryption Keys**. Save an encrypted backup before switching device. Rotating publishes a new key; old messages stay readable on this device.
- **Network Status**: Your connection to Stellar Testnet is shown in **Settings → Account**.

### Troubleshooting

| Issue | Solution |
|-------|----------|
| Wallet won't connect | Ensure Freighter is on Testnet and funded |
| Messages not sending | Check your encryption keypair in Settings |
| Blank/white screen | Reload the page; clear browser cache if persistent |
| Transaction fails | Ensure you have enough test XLM (use the friendbot) |

## Security

See [SECURITY.md](SECURITY.md) for the threat model, known limits and how to report a vulnerability.

- Client-side E2EE using the standard Web Crypto API (ECDH + AES-GCM)
- Strict Content Security Policy and no third-party scripts on app routes
- Contracts reviewed internally ([report](contracts/gasless/SECURITY_AUDIT.md)); no independent audit yet

## Future Scope

- **Group Chats**: Multi-party conversations with shared symmetric keys
- **Verified Identities**: Keybase-style identity proofs via Stellar assets
- **Message Reactions**: Emoji reactions stored as contract events
- **Read Receipts**: Optional delivery and read tracking flags
- **Communities**: Topic-based public channels with membership management
- **Moderation Tools**: User-controlled muting, blocking, and reporting
- **Cross-chain Bridges**: Connect to Ethereum/Solana via Stellar Asset Contracts
- **DAO Governance**: Token-weighted voting for protocol upgrades and parameters
- **Accessibility**: WCAG 2.1 AA compliance with full screen reader support
- **Performance**: IPFS Cluster pinning and CDN gateways for media delivery
- **Mobile**: React Native app with shared crypto/IPFS primitives

## Community & Contributions

We welcome contributions of all kinds — code, design, documentation, testing, and feedback.

### How to Contribute

1. **Fork the repository** on GitHub
2. **Create a feature branch**: `git checkout -b feat/your-feature`
3. **Commit your changes**: `git commit -am 'Add awesome feature'`
4. **Push to the branch**: `git push origin feat/your-feature`
5. **Open a Pull Request** with a clear description of your changes

### Development Setup

See the [Getting Started](#getting-started) section above. After setup, run the test suite:

```bash
cd frontend && npm run test:unit && npm run build && npm run test:e2e
```

Smart contract tests:

```bash
cd contracts/gasless && cargo test
```

### Code Guidelines

- Follow the existing code style (ESLint + Prettier configs are in `frontend/`)
- Smart contracts should use Soroban SDK patterns from the existing contracts
- All new features should include tests (Playwright for frontend, Rust tests for contracts)
- Write meaningful commit messages in the conventional format (`feat:`, `fix:`, `docs:`)

### Reporting Issues

- **Bug reports**: Open a [GitHub Issue](https://github.com/rylsherdamz-rgb/dMessage/issues) with steps to reproduce
- **Security vulnerabilities**: Follow [SECURITY.md](SECURITY.md); please don't open a public issue
- **Feature requests**: Use the [Discussions](https://github.com/rylsherdamz-rgb/dMessage/discussions) tab

### Community

- **GitHub Discussions**: [Join the conversation](https://github.com/rylsherdamz-rgb/dMessage/discussions)
- **Twitter/X**: [Launch announcement](https://x.com/ChichiCode0/status/2071622052705157436)
- **Discord**: [Join our server](https://discord.gg/dmessage) *(coming soon)*

## License

MIT

---

Built with ☯️ on Stellar Soroban
