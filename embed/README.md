# Embed a saved GeoLens map in your own page

See [Sharing & embedding](https://docs.getgeolens.com/guides/user/map-builder/#sharing--embedding)
for the builder's Share dialog; this page covers the API and viewer mechanics behind it.

`iframe.html` puts a saved GeoLens map inside a responsive iframe on a page that
is not GeoLens. There is no build step and no map library. The map you already
styled in the builder renders itself, and your page just gives it a box to live
in.

Every other example here reads GeoLens data and re-styles it client-side. This
one keeps the styling, legend and popups you configured.

It targets one specific share link on the demo, "Restless Earth". That link is
durable, not permanent: it would stop working if anyone revoked it or the demo
map were rebuilt from scratch. If you see GeoLens's "Map not found" card where
the map should be, that is what happened, and the code is fine.

CI loads this page against the live demo on pull requests, on pushes to `main`,
and every morning on a schedule, and fails if the frame stops rendering the map.
So a revoked link surfaces as a red build rather than as a blank box someone
eventually notices.

What that check does not cover: "Restless Earth" draws seven layers, and GeoLens
styles them server-side. CI asserts the frame loaded and its tiles flowed, not
that all seven are present, because pinning their colours here would turn a
restyle of the demo map into a failing build in this repo. One layer could
disappear without CI noticing.

## The URL

```
https://demo.getgeolens.com/m/<shareToken>?embed=true
```

`<shareToken>` is a share token, not the map's UUID. Requesting
`/api/maps/shared/<mapUUID>` returns 404. The token is a separate 32-byte random
secret.

`/m/<token>` is the only embeddable path. The ordinary viewer route,
`/maps/<mapUUID>`, serves `X-Frame-Options: SAMEORIGIN` and
`Content-Security-Policy: frame-ancestors 'self'`, so framing it from another
origin gives you a blank rectangle and this in the console:

```
Framing 'https://demo.getgeolens.com/' violates the following Content Security
Policy directive: "frame-ancestors 'self'". The request has been blocked.
```

That is deliberate. Only `/m/*` is built to be framed.

### Query parameters

Read by the viewer at `frontend/src/pages/PublicViewerPage.tsx`:

| Parameter | Effect |
|---|---|
| `embed=true` | Hides the site banner, footer and basemap switcher. Leaves the map, its title pill and optionally the legend. |
| `legend=true` / `legend=false` | Shows or hides the layer legend. Left out, an embed shows it when a visible layer draws colour classes. A shown legend starts collapsed in frames narrower than 500 px, whatever this parameter says. |
| `center=lng,lat` | Overrides the map's saved centre. Silently ignored if out of range. |
| `zoom=<0-24>` | Overrides the saved zoom. |
| `dashboard=collapsed` | Opens the map with its dashboard panel collapsed. The reader can still open it. Has no effect on a map without a dashboard. |
| `et=<embedToken>` | A scoped embed token, for maps with private layers. Viewer only; the API takes it as a header. See below. |

`embed=true` also keeps a GeoLens credit in the map's attribution control, which
is the trade for a free embed. Enterprise instances can switch it off through the
branding setting.

From GeoLens 1.35.0, a map framed on another page with `embed=true` asks for
Ctrl (Cmd on a Mac) plus scroll to zoom, and for two fingers to move it on a
touchscreen, so it does not capture the host page's scrolling. Opened directly,
or framed without `embed=true`, the map behaves as before.

## Using your own map

Make the map public first, or `POST /api/maps/{id}/share/` answers
`400 Map must be public before sharing`. Then create the link from the builder's
Share dialog, or call the API yourself:

```bash
curl -sS -X POST "https://your-geolens/api/maps/<mapId>/share/" \
  -H "Authorization: Bearer $JWT" -H 'Content-Type: application/json' -d '{}'
```

Put the returned `token` in `SHARE_TOKEN` and your host in `GEOLENS`.

On a map with no share token yet, an empty body creates one that never expires.
Community also supports 1, 7, 30 or 90 days. For example, pass
`{"expires_in_days": 30}` for a 30-day link. Custom expiry dates require
Enterprise. See
[Sharing & embedding](https://docs.getgeolens.com/guides/user/map-builder/#sharing--embedding).

Against a map that already has an active token, the endpoint reuses the existing
row, and two things change. The raw token is not returned again, only an
eight-character hint, so you get nothing you can embed. And an empty body leaves
the stored expiry alone rather than clearing it, so a token minted with 30 days
stays on 30 days. Sending `expires_in_days` does update it. To change or clear
the expiry without revoking, send `PATCH /api/maps/{id}/share/`: `expires_in_days`
(1, 7, 30 or 90) sets a new one, and `{"expires_at": null}` clears it.

If you lost the raw token for an active link, revoke it with
`DELETE /api/maps/{id}/share/`, then repeat the POST above. The 1.37 builder's
**Regenerate link** does the same. Revocation also invalidates the map's embed
tokens. If creation fails, the old link stays revoked. Set `expires_in_days`
on the new POST to change the expiry. Otherwise the replacement keeps any
future deadline.

From GeoLens 1.35.0, a POST replaces an expired link without a separate revoke.
The new link never expires unless you set an expiry. Before 1.35.0, you had to
revoke the expired link and set a new expiry on the POST. Otherwise the
replacement inherited the past deadline.

In the unreleased 1.38 builder, choose **Regenerate link** to replace an
active link. This also replaces the active embed token, if any. Update both
the published share URL and the iframe URL on your host page, then test
them signed out. If GeoLens rejects the change, both links stay as they were.

## Public maps vs. private layers

Only public maps can have share links. When switching a map to public,
the builder requires public, published datasets. If a layer must stay
private, remove it and save, or keep the map restricted and send group
members its ordinary `/maps/{id}` URL.

Anyone with a public link can open the map. If an existing public map
references a private layer, readers without a separate grant see only
the public, published layers.
The dashboard follows the map's audience. A text widget can remain
visible even when no layers are visible. Check the text and charts
separately while signed out.

If the embed may show those layers, pass a scoped embed token as `et=` alongside the
share token. Never commit it, paste it into a ticket or ship it in a client
bundle. Mint it with an authenticated `POST /api/maps/{mapId}/embed-tokens`.

A token is scoped to a snapshot of that map's layer dataset IDs, frozen at mint
time, so a layer added afterwards is not covered by a token minted before it.
Tokens default to a 30-day expiry and one active token per map. Custom expiries
and `allowed_origins` domain-locking are Enterprise features.

In 1.38 (unreleased), regenerating just the embed token leaves the share
link intact. Replace the iframe URL. Either kind of regeneration preserves
the allowed origins and gives the replacement token 30 days. The token's
creator can include the map's current layers. Another admin cannot add
layers and gets a 409 if the creator can no longer sign in.

Holding a token grants read access to exactly those datasets, via the
`X-Embed-Token` header. It reads them through the tile and feature endpoints,
the dashboard aggregate endpoint (`POST /datasets/{id}/aggregate`) and, while the
map's "Readers can open the attribute table" setting is on,
`GET /datasets/{id}/rows/`. All of these keep to the dataset's `tile_columns`
allowlist when it has one. The header is the only
way in. No tile or feature route reads a token from the query string, so
`/api/tiles/data.foo/12/1/1.pbf?et=<token>` gets you nothing. `et=` is a viewer
parameter rather than an API one: the `/m/` page reads it client-side and sends
it as a header on the requests it makes for you. The token is bearer-equivalent
either way, so anyone who has it sees that data.

With `allowed_origins` set, the shell itself is domain-locked. The edge
validates the token and emits a per-token `frame-ancestors` policy on the HTML,
so a site that is not on the list gets blocked by the browser before the app
boots. An invalid or revoked token fails closed to `frame-ancestors 'none'`. From
GeoLens 1.35.0, a domain-locked token given more than once in the embed URL, or
as `ET` in another capitalization, is refused framing.

### `api_key=`

The share viewer has ignored an `api_key=` query parameter since GeoLens 1.25.0. Use `et=`.

## React and Next.js

An embed is an `<iframe>`, so the React version is a component with no
dependencies and nothing GeoLens-specific in it. It works in the app and pages
routers, and as a server component:

```jsx
export function GeoLensMap({
  host = 'https://demo.getgeolens.com',
  shareToken,
  legend = true,
  title = 'Map',
}) {
  const src = `${host}/m/${shareToken}?embed=true&legend=${legend}`;
  return (
    <div style={{ position: 'relative', width: '100%', minHeight: 270, aspectRatio: '16 / 9' }}>
      <iframe
        src={src}
        title={title}
        sandbox="allow-scripts allow-same-origin"
        style={{ width: '100%', height: '100%', border: 0 }}
      />
    </div>
  );
}
```

Anyone who can load the iframe can read its URL, even if the server
constructed it from an environment variable. Check the host page's audience
before including an embed token.

## The sandbox attribute

Use `sandbox="allow-scripts allow-same-origin"`, or leave `sandbox` off
entirely. Both work.

`sandbox="allow-scripts"` on its own does not, and it fails in a way worth
recognizing. The opaque origin makes the viewer's `/api/` calls cross-origin
requests with no CORS header to answer them, so the app boots but the map
never loads and the viewer reports it as not found.

`allow-same-origin` restores the frame's own origin, which is already a
different origin from your page. It gives the map no access to anything of
yours.

## Embedding a story

`story.html` frames "A Century of Manhattan's Skyline", a published story on the
demo with five chapters. It is the demo's smallest story that still moves the
map between scenes and carries a photo gallery, and its map is already the
skyline map in the gallery.

```
https://demo.getgeolens.com/stories/<storyId>/embed
```

The [stories guide](https://docs.getgeolens.com/guides/user/stories/#embed-a-story-in-another-site)
covers the Embed button in a story's header, which shows the same snippet.
Two things differ from a map:

- There is no share token. A published public story embeds with its UUID alone,
  and the frame stops showing it once the story is no longer public.
- The route answers with `frame-ancestors *` and no `X-Frame-Options`, so a page
  on any origin can frame it. The reader at `/stories/<id>` is the full page and
  is not what you frame.

The same sandbox values and stall timer as `iframe.html` apply, and so does the
caveat that the page cannot tell a gone story from a working one. CI checks that
the frame draws story content and that the story's id, title, visibility and
chapter count still match `ci/fixtures.json`.

## Detecting a dead embed

Mostly you cannot, and the shape of what you can detect is worth understanding
before you write a health check that does not work.

An iframe fires `load` whether the frame succeeded or failed, and never fires
`error`. Measured in Chromium with both listeners attached before `src` was set:

| case | first event |
|---|---|
| dead host | `load` at 5ms |
| DNS failure | `load` at 28ms |
| 404 on a live host | `load` at 130ms |
| CSP frame-refused | `load` at 145ms |
| working embed | `load` at 295ms |
| server accepts then stalls | no event, ever |

Every failure the browser can detect resolves faster than the success case, so
no timeout separates a broken embed from a working one. A revoked token is the
hardest of those: the shell returns 200 and renders GeoLens's own "Map not
found" card, a successful load by every measure available from outside, and the
frame is cross-origin so nothing on the host page can read into it.

The last row is the exception, and it is the only thing a timer is good for. A
server that accepts the connection and then holds it open fires no event at all,
so without a timeout the page waits on "Loading map…" indefinitely.
`iframe.html` therefore keeps a 15-second timer that reports a stall and says
nothing about whether the link is valid. Those are genuinely different
questions, and a timer can only answer the first.

Asking the API instead depends on the deployment. On a default instance
`/api/maps/shared/{token}` sends no CORS headers, so the fetch fails in the
browser; the anonymous wildcard covers the OGC surface at
`/api/collections` and, from GeoLens 1.32.0, a few native reads such as
`/api/maps/{id}`, but `/api/maps/shared/{token}` is on neither list. If the operator has listed your site in
`CORS_ALLOWED_ORIGINS`, which is the setup the rest of this repo recommends,
then `DynamicCORSMiddleware` serves credentialed CORS on every route including
that one, and a client-side check becomes possible. That only helps when you
control the instance. Against the demo you do not.

So check server-side if it matters, and tell the reader what a stale link looks
like when it does not. That is what the caption under the map is for.
