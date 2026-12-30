# Manual Social Broadcast

Open **Social Broadcast**, upload or select a saved private draft, and choose one action. A public or private P2P offer does not publish to any external service. **External social publication** requires separately connecting an account and approving the exact draft, destination, and settings. The legacy Telegram archive is read-only and is not a draft source.

## Provider setup

Use approved provider apps and disposable test accounts before enabling real destinations. Keep the provider secrets and `SOCIAL_CREDENTIAL_KEY` in Secrets; do not check them into source control. The encryption key must be 32 random bytes expressed as 64 hex characters. Keep it stable: changing it without a planned rotation makes saved connections and upload sessions unusable.

Set `SOCIAL_OAUTH_ORIGIN` to the exact HTTPS origin (no trailing slash). Register its appropriate callback(s) with the providers. Apply the manual-social database migration in the target environment before enabling the destinations. The app does not apply this migration at startup.

| Destination | Configuration | Eligibility |
| --- | --- | --- |
| Instagram Reels | `SOCIAL_META_CLIENT_ID`, `SOCIAL_META_CLIENT_SECRET`, `SOCIAL_META_CONFIG_ID`; callback `/api/manual-social/connect/instagram` | Facebook Login for Business configured for a user access token; grant `instagram_basic`, `instagram_content_publish`, `pages_show_list`, and `pages_read_engagement`. Only granted Facebook Pages with content-publishing access and a linked Instagram Business or Creator account appear. Instagram controls the post audience from account settings. |
| YouTube Shorts upload | `SOCIAL_GOOGLE_CLIENT_ID`, `SOCIAL_GOOGLE_CLIENT_SECRET`; callback `/api/manual-social/connect/youtube` | Enable YouTube Data API v3. A web OAuth client must grant `youtube.upload` and `youtube.readonly`. Sign in as the intended channel and select private, unlisted, or public visibility and whether it is made for kids. YouTube determines Shorts classification. |

The first version accepts verified square or portrait H.264 MP4 drafts (3–180 seconds, up to 32 MiB, within provider dimensions, without rotation metadata). It sends bytes directly to the selected provider, not via a public URL. A platform may impose additional limits.

## Interpreting results

- **Processing** means the provider has not yet confirmed a published result. Use **Check provider status**; Instagram may complete the already-approved publication at this check, once its container is ready.
- **Status unknown** means NexusOS cannot prove the outcome. It does not resend the file or repeat an uncertain publish. Inspect the selected account in the provider's studio. The same verified file digest cannot launch a new upload to the same provider account.
- **Confirmed** means NexusOS read the result from the destination account. YouTube also confirmed processing and the requested visibility. No file, receipt, or P2P permissions are changed by disconnecting. You can revoke the app's grant in Meta or Google settings; disconnect in NexusOS removes stored credentials, but does not cancel already submitted media.

## Validation boundary

Repository tests use disposable PostgreSQL and controlled provider responses. They exercise exact-byte uploads, one-use OAuth, owner isolation, status readback and no-resend behavior. They do not certify a particular provider app's approval, a real account's permissions, or live publishing.
