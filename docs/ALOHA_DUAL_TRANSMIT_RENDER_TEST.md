# AlohaScan dual transmission (production + Render TEST)

The sender keeps the existing production destination and credentials:
- `TRANSMIT_BASE_URL`
- `TRANSMIT_TOKEN`

A second, independent destination can be enabled for the Render test receiver:
- `TRANSMIT_TEST_BASE_URL` — `https://aloha-bot-test-n2hj.onrender.com/api/v1/integration/aloha/matches`
- `TRANSMIT_TEST_TOKEN` — dedicated secret matching Render TEST's `ALOHABOT_ALOHA_INGEST_TOKEN`

Never reuse the production token for Render TEST. Do not commit secret values.

## Delivery behavior

- Production continues to use the original `transmit_matches` delivery state and existing retry behavior.
- Render TEST uses `transmit_test_deliveries`, with its own sent hash, attempted flag, retry counter, retry deadline, and last error.
- A failure or retry at one destination does not block the other destination.
- Both destinations receive the same canonical match payload and 50-match batch limit.
- Removing a selected fixture tracks delivery/removal independently for both destinations.
- If the Render destination is not configured, production-only behavior is retained.
- GET `/api/transmit` exposes `test_configured` as a boolean; it never exposes credentials.

## Frankfurt deployment configuration

Set the following GitHub Actions repository secrets for the AlohaScan Frankfurt deployment:
1. `TRANSMIT_TEST_BASE_URL` = the Render TEST ingest URL above.
2. `TRANSMIT_TEST_TOKEN` = a newly generated, dedicated random token.
3. Set Render service `aloha-bot-test` environment variable `ALOHABOT_ALOHA_INGEST_TOKEN` to exactly the same token.

The existing `TRANSMIT_BASE_URL` and `TRANSMIT_TOKEN` secrets must remain unchanged. The deploy workflow forwards both test secrets to the Frankfurt host and writes them to the AlohaScan `.env` file with mode 600.

## Verification checklist

1. Confirm `GET /api/transmit` reports `test_configured: true`.
2. Select a fixture and confirm it is delivered to both the production receiver and Render TEST.
3. Confirm Render TEST persists the fixture and displays it in its dashboard.
4. Send a fixture update and confirm both receivers update the same source match.
5. Simulate a Render-only failure; confirm production still receives/acknowledges and Render retries independently.
6. Remove a fixture and confirm both destinations process the removal independently.
7. Confirm the production URL/token have not changed.

This branch does not deploy itself. Do not merge to `main` or deploy until code tests pass and the dedicated Render token is configured. The Render end-to-end checks require access to the Frankfurt host and Render environment.
