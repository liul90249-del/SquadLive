# Deploy SquadLive Backend

## Required Server Info

- Linux server with SSH access
- Domain name, for example `api.squadlive.app`
- HTTPS certificate through Nginx + Let's Encrypt
- `DEEPSEEK_API_KEY`
- Strong `ADMIN_TOKEN`
- Numeric App Store app ID in `APPLE_APP_ID`
- `APPLE_AUTH_AUDIENCE` matching the iOS bundle ID for Sign in with Apple
- Persistent storage through a mounted disk or managed PostgreSQL

## Render Deployment

This repo includes `render.yaml` for the current Render deployment:

```text
https://squadlive.onrender.com
```

The blueprint declares:

- `DATA_DIR=/var/data`
- Secret env vars for `DEEPSEEK_API_KEY` and `ADMIN_TOKEN`
- `APPLE_BUNDLE_ID=com.liuzhigang.AI-Live-Streaming`
- Secret `APPLE_APP_ID` containing the numeric App Store app ID
- `APPLE_AUTH_AUDIENCE=com.liuzhigang.AI-Live-Streaming` for Sign in with Apple identity verification
- A 1 GB persistent disk mounted at `/var/data`
- `AI_MAX_CONCURRENCY=40`, `AI_QUEUE_LIMIT=300`, and `INSTANCE_MEMORY_MB=512`
- `IP_GEOLOCATION_ENABLED=true` to resolve user IP addresses into country, city, ASN, and network organization for the protected admin dashboard

Confirm these are present in the Render dashboard after deployment. If the service is downgraded to a Free instance without a persistent disk, local JSON data can be lost.

The admin dashboard at `/admin` includes daily request and AI usage, average/max AI latency, timeout and provider failure counts, queue pressure, process memory, disk usage, upgrade warnings, configurable new-user starting coins, and audited manual user coin adjustments. The current JSON store is protected against same-process concurrent overwrites, but PostgreSQL remains the recommended next step before running multiple instances.

The user dashboard stores the most recent IP and up to 10 recent IP addresses for operational analytics and abuse prevention. Country and network organization lookup runs asynchronously through `IP_GEOLOCATION_BASE_URL` (default: `https://ipwho.is`) and never blocks purchases or AI replies. A “possible Apple network” badge means only that the resolved ISP/organization contains the word Apple; it does not identify an App Review employee. Set `IP_GEOLOCATION_ENABLED=false` to disable third-party IP enrichment while retaining proxy-provided IP/country information.

## Smart Cleaner Operations and Referral Prerequisites

`PARTNER_EVENT_KEYS` is a Render secret containing a JSON object of product keys to their partner event keys, for example `{"cleaner":"<secret>"}`. The existing `PARTNER_EVENT_KEY` is for SquadLive only and does not enable Smart Cleaner. Do not put either secret in `render.yaml`, source control, or the iOS app. The Smart Cleaner session and invite endpoints return 503 until `PARTNER_API_ORIGIN` and the `cleaner` key are configured.

Keep `DATA_DIR` on the persistent disk. The service writes Apple-verified product transactions under `DATA_DIR/partner-inbox/cleaner` and stores anonymous account and activity records in its data store. Configure App Store Server Notifications V2 for Smart Cleaner with production and sandbox URLs set to `https://squadlive.onrender.com/v1/partners/cleaner/notifications`; send a TEST notification in each environment and confirm it is accepted before relying on offline renewals or refunds. Smart Cleaner posts signed transactions to `https://squadlive.onrender.com/v1/partners/cleaner/transactions` when the app receives them.

The protected `/admin` page selects Smart Cleaner from the product picker. Its order totals come from Apple-verified production transactions; the historical price table shows observed charges, not the current App Store Connect price. The Smart Cleaner catalog panel separately checks the US weekly price and introductory offer through Apple's read-only App Store Connect API. Set `ASC_API_KEY_ID`, `ASC_API_ISSUER_ID`, `ASC_API_PRIVATE_KEY` (the private `.p8` contents, stored only as a Render secret), and `ASC_CLEANER_WEEKLY_SUBSCRIPTION_ID` (Apple's numeric subscription resource ID). An unconfigured or failed API check is visibly marked unverified, never replaced with the local StoreKit test price. The target is US$9.90 per week with a seven-day free trial; this read-only check does not change the price or offer in App Store Connect. Configure the actual subscription there, then refresh `/admin` to verify it matches. Apple may cache the check for up to ten minutes on the service.

Singular server-side revenue enrollment is staged behind `SINGULAR_S2S_CLEANER_ENABLED=false`. Store the SDK **key** (not its secret or the Reporting API key) in the `SINGULAR_SDK_KEY_CLEANER` Render secret. The new iOS build opts an anonymous account into server-owned revenue only after enrollment is enabled and the SDK supplies its Singular device ID. Older builds remain client-owned. The cutover is 60 seconds after the successful session response so the app can persist the same timestamp before new purchases are eligible; the purchase flow refreshes that decision before opening StoreKit. Once an account has opted in, keep the SDK key configured even if new enrollment is turned off: existing accounts still require server delivery. Only positive Apple-verified production charges after the cutover are sent as revenue; zero-price trials and sandbox transactions never count as paid revenue. Verified refunds reverse the matching server-reported amount, including Apple's prorated refund percentage.

Before enabling the flag in production, deploy the backend and the compatible iOS build, verify a real launch and eligible trial, and validate the Singular V2 form request with a test account/device. Then enable the flag for new opt-ins and verify first charge, offline renewal, refund, and AppLovin checkout mapping. A timeout after sending revenue may mean Singular accepted the event; such entries are marked `uncertain` and are not automatically retried. Inspect the protected admin order row and Singular console before any manual resend. The server-side revenue ledger and `SINGULAR_S2S_CLEANER_ENABLED` setting are not a substitute for App Store Connect financial reports.

## Basic Deployment

```bash
ssh root@YOUR_SERVER
apt update
apt install -y nodejs npm nginx certbot python3-certbot-nginx

mkdir -p /opt/squadlive
cd /opt/squadlive
# upload Backend files here
npm install --omit=dev

cat > .env <<EOF
PORT=8787
DEEPSEEK_API_KEY=your_deepseek_key
ADMIN_TOKEN=use-a-long-random-token
APPLE_BUNDLE_ID=com.liuzhigang.AI-Live-Streaming
APPLE_APP_ID=your_numeric_app_store_id
APPLE_AUTH_AUDIENCE=com.liuzhigang.AI-Live-Streaming
EOF

npm run start
```

Use `pm2` or a systemd service for long-running production.

## Nginx Example

```nginx
server {
  server_name api.squadlive.app;

  location / {
    proxy_pass http://127.0.0.1:8787;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
```

Then run:

```bash
certbot --nginx -d api.squadlive.app
```

## Admin

Open:

```text
https://api.squadlive.app/admin
```

Enter `ADMIN_TOKEN` in the top-right field.

For customer support, copy either `Backend User ID` or `User Lookup ID` from the feedback email into the user search field. Open the matching user detail page to inspect purchases and wallet history, then add or deduct coins with an operations note. The App synchronizes the server balance when it starts or returns to the foreground.

For the current Render service:

```text
https://squadlive.onrender.com/admin
```

## iOS Config

Set `SQUADLIVE_API_BASE_URL` in the iOS target Info.plist build setting:

```text
https://api.squadlive.app
```

For the current Render service, Release is configured as:

```text
https://squadlive.onrender.com
```

## Legal Links

Use these links for App Store Connect and in-app purchase metadata while the Render service is the production backend:

```text
Privacy Policy: https://squadlive.onrender.com/privacy
Terms of Use: https://squadlive.onrender.com/terms
```

## App Store URLs

Use these public pages for App Store Connect after deploying the current backend version:

```text
Marketing URL: https://squadlive.onrender.com/
Support URL: https://squadlive.onrender.com/support
```

## App Store Purchases

Verified StoreKit purchases use:

- `POST /v1/storekit/coins/claim` for consumable coin packs.
- `POST /v1/storekit/subscriptions/claim` for PRO subscriptions and renewals received by the app.
- `POST /v1/storekit/notifications` for App Store Server Notifications V2.

- The iOS app attaches a stable `appAccountToken` to each coin purchase.
- The backend verifies Apple's signed transaction with Apple's official server library and bundled Apple root certificates.
- Product IDs are allowlisted and the signed account token must match the requesting device account.
- Each Apple transaction ID can be credited only once; retries return the existing result without adding coins again.
- Production verification requires `APPLE_APP_ID`. Sandbox/TestFlight verification does not require it.
- Mock coin and VIP routes are disabled when `NODE_ENV=production`; local development requires `ENABLE_MOCK_PURCHASES=true`.

Before relying on the backend as the sole subscription authority, configure App Store Server Notifications V2 so renewals, billing retry, grace-period changes, refunds, and revocations are received even when the app is not running.

In App Store Connect, configure both Production and Sandbox notification URLs as `https://squadlive.onrender.com/v1/storekit/notifications` and select the V2 notification format. Confirm `/health` reports `productionReady: true` and `notificationVerificationConfigured: true` after `APPLE_APP_ID` is set in Render.

Sign in with Apple is available from the iOS Settings screen. The backend verifies Apple's rotating JWKS keys, binds the Apple subject to the existing device wallet, and refuses to merge two different wallets automatically. Support must reconcile a conflict before linking.

In App Store Connect, configure the production and sandbox notification URLs to:

```text
https://api.squadlive.app/v1/storekit/notifications
```

For the current Render service, use:

```text
https://squadlive.onrender.com/v1/storekit/notifications
```

The endpoint verifies the signed notification and its nested transaction and renewal JWS values, deduplicates by `notificationUUID`, and updates subscriptions by `originalTransactionId`. Unlinked legacy transactions are retained for later reconciliation instead of being assigned to an arbitrary device.

The legacy `/v1/coins/purchase` and `/v1/vip/subscribe` routes remain mock development routes and must not be called by production clients.

## Authoritative Coin Wallet

The backend is the source of truth for coin balances after this deployment:

- `POST /v1/wallet/balance` returns the current server balance for the device account.
- Verified StoreKit claims return the complete server balance instead of asking the client to add coins locally.
- Lobby and in-live audience purchases are charged through `POST /v1/audience/commit`.
- A newly created user receives one server-authoritative free lobby start; the first live is marked as used when the start is committed, and lobby audience costs apply from the second live onward. In-live viewer purchases are never covered by this promotion.
- Deploy the API, share-post.mjs and admin together before the iOS update. Verify the authenticated GET /v1/rewards/share-submissions policy and wallet using an isolated account. New clients require this response before submitting. Keep the single-writer deployment for the JSON wallet.
- POST /v1/rewards/share-submissions checks the post shape only. Legacy clients with an existing device wallet may submit links. Screenshot-only claims are no longer accepted. New clients send the policy version and installation token. The initial credit is exposed to plausible but unpublished links until manual review.
- Each new submission snapshots its schedule. Reviewers verify the author, public clip and visible social likes once, paste a direct URL for short links, and enter an integer count. The API subtracts the 100 daily payment from the highest eligible tier. Only one non-rejected claim per submission day. Replacements do not earn the daily payment again. Existing legacy claims retain the manual bonus and cap. Do not roll back to a server without schedule support while new claims are pending.
- Wallet operation IDs make retries idempotent and prevent duplicate charges or duplicate daily rewards.
- The first valid share submission of each calendar day grants 100 coins. Daily reset uses `REWARD_TIME_ZONE` and defaults to `Asia/Shanghai`.
- If the backend is unavailable, paid actions are blocked and the cached balance is display-only.

The first-live promotion is bound to the backend user account, not local app storage. Existing users migrated from older store data are intentionally ineligible, so reinstalling the app cannot reset the promotion.

Balances that existed only in an older app's local preferences are intentionally not trusted or uploaded. Verified purchases and server-recorded rewards remain in the backend ledger; manually altered local balances are replaced during the next successful wallet sync.

Run `scripts/storekit-regression.sh` from the repository root before each TestFlight release. It checks the payment health contract and prints the required Sandbox/TestFlight purchase, retry, restore, refund, and account-linking matrix.
