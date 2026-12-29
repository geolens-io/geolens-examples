# Catalog as code with the GeoLens CLI

See the [CLI guide](https://docs.getgeolens.com/guides/cli/) for install and command reference.

A GeoLens catalog can be a thing people click together, or it can be a file in Git that a machine
reconciles. [`geolens.yaml`](geolens.yaml) is the second one: it declares what datasets exist, where
their data comes from, what metadata rides along, and whether each is published. `geolens apply`
POSTs that declaration to an instance, and the instance makes itself match. What the catalog holds
then shows up in a diff and a review, instead of in someone's memory of last Tuesday.

```
   geolens.yaml            geolens apply          the catalog
   in a Git repo    ─────────────────────────▶   on your instance
        │                (POST the manifest)            │
        │                                               │
   reviewed in a PR                            served straight out as
   like any code                               OGC API Features + Records,
                                               STAC 1.0, MVT and raster tiles
```

Nothing special happens at the far end. A dataset that arrived through a manifest is an ordinary
dataset. Use its ID and column names when adapting the other examples.

## What is in this directory

| file | what it is |
| --- | --- |
| [`geolens.yaml`](geolens.yaml) | Two Natural Earth layers declared as a catalog. Comments explain each field that carries a decision. |
| [`github-actions.yml`](github-actions.yml) | A workflow for *your* repo: validate and preview on a PR, apply on a push to main. |

The supplied version 1 manifest points at pinned Natural Earth GeoJSON on
`raw.githubusercontent.com`. The CLI sends only the manifest, so the server
must be able to fetch each source. A scheme-less path in a manifest is resolved against the
*server's* staging directory, not yours, and the CLI warns when it sees one, on stderr and only outside
`--json` mode. `geolens publish <file>` is the command that actually uploads a local file; see
[Publish a single file](https://docs.getgeolens.com/guides/cli/#publish-a-single-file).

## The three commands

Everything below runs the CLI through `uvx`, which fetches the pinned release on demand. There is
nothing to install and no virtualenv to keep.

### `validate`: offline, no instance, no credential

```bash
uvx --from geolens-cli==1.37.0 geolens validate cli/geolens.yaml
# Manifest valid: cli/geolens.yaml
```

This reads the manifest against the JSON Schema packaged inside the CLI and never opens a socket.
A dataset `key` that breaks the identity pattern, a `publication` block with no `intent`, a vector
source whose URI does not end in a format the server ingests: all of it fails here, in a second, on
a fork, with no secrets configured. `geolens schema` prints the schema itself over the same offline
path, which is what an editor wants for completion.

### Preview the supplied version 1 manifest

Check [credentials for preview and apply](#credentials-for-preview-and-apply)
first. The supplied countries layer requests public visibility. Previewing
this version 1 manifest leaves the catalog unchanged.

If you switch to [version 2 (preview)](https://docs.getgeolens.com/guides/cli/),
`apply --dry-run` **uploads local files** before requesting the preview
(GeoLens v1.35.0 or newer). Check the destination before sending sensitive data.

```bash
uvx --from geolens-cli==1.37.0 geolens --json apply --dry-run cli/geolens.yaml
```

The instance matches each entry to an existing dataset by `key`, fingerprints the rest, and answers
with a `create` / `update` / `skip` per entry. That is the review-time answer to "what does merging
this branch actually change?", and it is the reason `key` is worth thinking about once: it is the
identity across every future apply, so an entry whose key changes reads as a brand new dataset
rather than an edit to an old one. From GeoLens 1.29.2 a key acts only on a dataset the applying
account owns. Issue both CI keys (`GEOLENS_PREVIEW_API_KEY` and `GEOLENS_API_KEY`, below) from the
account that first applied the manifest, or transfer the datasets to it; otherwise the preview and
the apply can disagree.

`--json` goes *before* the subcommand. It is a global option, so `geolens --json apply` works and
`geolens apply --json` is an error.

### Apply the supplied version 1 manifest

```bash
uvx --from geolens-cli==1.37.0 geolens --json apply cli/geolens.yaml
```

For this version 1 manifest, `apply` skips an unchanged entry even if the source URL
now serves different data. On GeoLens v1.18.0 or newer, change the `vector`
source's `checksum` (`sha256:<digest>`) to trigger an update. GeoLens does
not verify the checksum against the file
([Manifest schema (v1)](https://docs.getgeolens.com/guides/cli/#manifest-schema-v1)).

`geolens refresh <dataset-id>` re-pulls datasets that keep an upstream binding (a WFS/ArcGIS/OGC API
Features service, a registered PostGIS table, a STAC item). A manifest source the server downloaded
is an ordinary upload once ingested, so refresh refuses it; change a `vector` source's `checksum`,
or its URI, so apply sees an update.

From GeoLens 1.22.0 an update that needs review, such as a source that drops a column, is held
rather than published: the run ends `blocked` and the live data stays as it was. A plain `apply`
returns once the work is queued and exits 0. The exception, from 1.23.0, is an entry whose earlier
update is still held: it comes back `blocked` with its run id, nothing is queued, and the command
exits 6. Add `--wait` to follow each run to its end; a newly held one prints why, with the
`geolens refresh <dataset> --accept-blocked-run <run-id>` command that accepts it, and the command
exits 6.

### Before upgrading a version 2 workflow

Pause scheduled version 2 publishes before [upgrading](https://docs.getgeolens.com/guides/quickstart/upgrade/)
to the upcoming GeoLens 1.38. An unchanged entry can restore access that someone removed
in GeoLens, depending on the publishing account's permissions and intervening data edits.
Preview each manifest on the upgraded instance with the permissions the schedule uses.
Review every `update` for data replacement and sharing changes, especially `A057`
(wider access). A restricted publish key can instead report `skip` with `A056`
and leave sharing unchanged. [Check the publishing rules](https://docs.getgeolens.com/guides/cli/).
Reconcile edits with the source before changing sharing fields to avoid overwriting
those edits. Resume only the schedules you reviewed.

## Authenticating non-interactively

`geolens login` is interactive and writes to your OS keyring. CI wants neither. The CLI reads two
credential and instance variables, and setting both replaces login entirely, so no credential ever
touches the runner's disk:

| variable | what it does |
| --- | --- |
| `GEOLENS_INSTANCE` | The instance URL. The CLI normalizes it and appends `/api` if you left it off. A `--instance` flag beats it. |
| `GEOLENS_TOKEN` | A bearer token, checked *before* the credentials file and the keyring. |

That is the whole list. `geolens_cli/config.py` reads only these two for credentials and the instance (`GEOLENS_MANIFEST_APPLY_TIMEOUT` is an `apply` option).
There is no `GEOLENS_API_KEY`. If an API key is what you have, the CLI takes one only through
storage:

```bash
echo "$GEOLENS_API_KEY" | uvx --from geolens-cli==1.37.0 geolens login \
  https://geolens.example.com --api-key - --no-keyring
```

That writes a `0600` credentials file and makes no network call, so it is a local step rather than a
login round-trip. Piping through stdin keeps the key out of `argv` and out of the runner's process
list. Note the precedence: a bearer token in `GEOLENS_TOKEN` wins over a stored API key, so set one
or the other and not both. Bearer tokens expire and the environment variable path does not refresh
itself, which is the argument for the API key on a schedule that runs unattended.

## What you can test offline

Run `validate` and `schema` without credentials. Both preview and apply contact
the server, so use your own instance for those commands. This repository's CI
tests the workflow with simulated CLI responses. It never applies a manifest
to a live catalog.

## Wiring it into your repo

[`github-actions.yml`](github-actions.yml) is meant to be copied into `.github/workflows/` in the
repo that holds your manifest. It is three jobs, plus a `no-preview` job that only reports. `validate` runs on every event with no secrets and
checks the manifest offline. `preview` runs on pull requests and asks the instance what applying
would change, with `--dry-run`. `apply` runs on a push to `main`, and only there. A fork's or
Dependabot's pull request gets no secrets, so it skips `preview` (and its approval gate) and a
small `no-preview` job says that only offline validation ran; `preview` itself skips its dry run
and says so when the environment's secrets are missing. Either way the check stays green and honest
about what it checked. `apply` does the opposite: a push to `main` with `GEOLENS_INSTANCE` or
`GEOLENS_API_KEY` unset fails on purpose, because green on `main` has to mean the manifest was
applied (the step passes `--wait`, so a run held for review is red too), and a `catalog`
environment nobody has set up yet must not pass for one. Applies to `main` run one at a time, and a run in progress is left to finish rather than cancelled half way. A pull request's newer push
does cancel its older run, which may be sitting at the preview approval.
Because GitHub queues runs without promising their order, the apply step also checks that its
commit is still the tip of `main` before writing, and steps aside if a newer push has landed, so
the catalog ends up holding the manifest on `main` and not an older one that happened to run last.

Why three jobs rather than one: a pull request from a branch in the same repository receives the
repository's secrets, and it can edit the workflow it runs. A write-capable key in a job that runs
on pull requests is therefore a key any contributor can read out or use for a real apply. So the
write key is never in the pull-request path. `preview` has its own key, stored only as a secret of
an environment named `catalog-preview` that requires reviewers, so a maintainer approves each pull
request's preview after reading its diff, workflow edits included; a pull request that drops the
`environment:` line gets no secret at all. Do not restrict that environment to a branch, because
pull-request runs use `refs/pull/N/merge`. `apply` runs behind an environment named `catalog`,
whose secrets GitHub hands only to runs that target the branch you restrict it to.

One GitHub Actions detail worth copying rather than rediscovering: the `secrets` context cannot be
read from an `if:` condition. The secrets go into job-level `env`, and the steps guard on
`env.GEOLENS_API_KEY != ''`. Writing `if: ${{ secrets.GEOLENS_API_KEY != '' }}` does not work.

Both jobs sign in with `geolens login --api-key - --no-keyring`. A successful preview
must report `dry_run: true` and an apply must report `dry_run: false`. Remove
`dry_run: true` from a version 2 manifest before merging.

### Reading the workflow log

Review the action counts and message codes even on a green run. A warning such as
`A057` needs review before merging. After an apply, check `retention_paused` for
the number of rules the CLI reported as paused.

When the CLI fails, the step keeps its exit code. If the server accepted the request, some
entries may have published. Check the job IDs in Jobs before retrying, especially
if `failed_stage` is `wait` or a job ended `blocked` (exit 6).

The workflow discards the full report, including private share links and embed code.
If you need one-time links, arrange to save them privately before publishing.

### Credentials for preview and apply

Set `GEOLENS_INSTANCE` to your site root as a repository secret. Store two
separate keys for the same account in GitHub environment secrets.

| Environment | Secret | Access |
| --- | --- | --- |
| `catalog-preview` | `GEOLENS_PREVIEW_API_KEY` | Require a reviewer for each preview |
| `catalog` | `GEOLENS_API_KEY` | Restrict deployments to `main` |

Both jobs need an account with upload access that owns the managed datasets.
The preview key can also apply changes. Review the workflow diff before approving it.

- **Public countries layer.** The supplied `published` intent requires a
  `full` key for an account allowed to make data public in both jobs. If your
  instance restricts public visibility to admins, use the draft option below
  unless you intend to grant that access.
- **Private drafts.** Change the countries entry to `intent: draft` so both
  entries are drafts. Use `publish` keys for this workflow. A `read_only` key
  cannot preview a manifest.

Set an expiry when creating each [API key](https://docs.getgeolens.com/guides/api/auth/#api-keys).
Before it expires, create a replacement, update its environment secret and verify
the next run before revoking the old key.

## Editing the manifest

Change titles, descriptions, tags and `publication.intent` freely; those are updates to the datasets
their keys name. Tags only accumulate, though: from GeoLens 1.19.1 they merge into the dataset's
keywords, and one you drop from the manifest stays on the dataset until someone edits it there. Keep `key` stable,
or you get a new dataset next to the old one. See
[Manifest schema (v1)](https://docs.getgeolens.com/guides/cli/#manifest-schema-v1) for the full
field list. Only one `sources` entry per dataset is allowed by the schema, and the source URI must
end in something the ingest path recognises: `zip`, `gpkg`, `geojson`, `json`, `csv`, `xlsx`, `xls`,
`fgb`, `kml`, `kmz` or `parquet` (GeoParquet) for `vector`, and `tif` or `tiff` for `raster_cog`.

`publication.intent` is deliberately not a fixed enum. The valid values come from the workflow
statuses your deployment defines, validated server-side when you apply. The community default runs
`draft`, `ready`, `internal`, `published`, which is why `geolens validate` accepts an intent your
instance may still reject.
