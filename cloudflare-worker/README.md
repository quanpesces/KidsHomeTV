# Kids Home TV – Gemini moderation Worker

This Worker is the server-side Gemini proxy. It keeps the Gemini API key out of the browser and fails closed: a video that cannot be checked is not approved.

## 1. Create the Worker

1. Sign in at https://dash.cloudflare.com/
2. Open **Workers & Pages** → **Create** → **Worker**.
3. Name it `kids-home-tv-moderation`.
4. Deploy a basic Worker, then open **Edit code** and replace its source with `src/index.js` from this folder.
5. In **Settings → Variables and Secrets**, add a Secret named `GEMINI_API_KEY` and paste the Gemini key. Never put it in GitHub or the app.
6. Deploy. Copy the Worker URL, for example `https://kids-home-tv-moderation.<your-subdomain>.workers.dev`.

## 2. Test

Send a POST request with JSON:
```json
{
  "ageProfile": "7-9",
  "videos": [{
    "id": "VIDEO_ID_11",
    "title": "Video title",
    "channel": "Channel",
    "thumb": "https://i.ytimg.com/vi/VIDEO_ID_11/hqdefault.jpg"
  }]
}
```
Allowed age profiles: `0-3`, `4-6`, `7-9`, `10-12`, `13+`.

## Important

- Do not add the Gemini key to `public/`, Firebase config, or browser JavaScript.
- The Worker currently accepts up to 8 videos per request and checks title, channel, and thumbnail image.
- Any Gemini/API/network/parse error rejects that video (fail closed).
- AI moderation is not perfect and cannot guarantee every video is safe.
- Do not connect the app to this endpoint until the Worker is deployed and its URL is configured in the app.
- Protect the public endpoint against abuse before production use. The app integration should authenticate requests and apply rate limits; CORS alone is not authentication.
- Gemini free-tier availability and quotas depend on the Google AI project and can change. A quota error will cause videos to be rejected rather than bypassing moderation.
