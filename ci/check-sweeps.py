# /// script
# requires-python = ">=3.11"
# dependencies = ["PyYAML==6.0.4"]
# ///
"""Run the release and alarm steps offline with fake registries and GitHub."""

import json
import os
import subprocess
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

import yaml

ROOT = Path(__file__).resolve().parents[1]
FULL = "chromium,firefox,webkit"


def workflow_step(workflow, job, step_id):
    path = ROOT / ".github/workflows" / f"{workflow}.yml"
    steps = yaml.safe_load(path.read_text())["jobs"][job]["steps"]
    return next(step for step in steps if step.get("id") == step_id)


SCOPE = workflow_step("verify", "browser", "scope")
ALARM = workflow_step("verify", "alarm", "incident")
DISPATCH = workflow_step("release-dispatch", "pins", "dispatch")


class Sweeps(unittest.TestCase):
    def setUp(self):
        work = TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.work = Path(work.name)
        (self.work / "ci").symlink_to(ROOT / "ci")
        (self.work / "cli").mkdir()
        version = "2.3.4"
        (self.work / "cli/github-actions.yml").write_text(f"run: uvx --from geolens-cli=={version}")
        self.env = dict(
            PATH=f"{self.work}:{os.environ['PATH']}", RELEASED=version, BRANCH="chore/pins-auto",
            HEALTH=json.dumps({"version": version, "status": "healthy"}),
            GITHUB_ENV="env", GITHUB_OUTPUT="output", GITHUB_STEP_SUMMARY="summary",
            GITHUB_REPOSITORY="owner/examples", NUMBER="42", TITLE=ALARM["env"]["TITLE"],
        )
        (self.work / "issue").write_text("{}")
        self.stub("curl", r"""
url="${!#}"
echo "$url" >> requests
[[ -z "$MISSING" || "$url" != *"$MISSING"* || -f published ]] || exit 22
case "$url" in
  https://pypi.org/*/"$RELEASED"/json)
    echo '{"info":{"version":"2.3.4"},"urls":[{"yanked":false}]}' ;;
  https://registry.npmjs.org/@geolens/sdk/"$RELEASED")
    echo '{"version":"2.3.4","dist":{"tarball":"https://example.org/sdk.tgz"}}' ;;
  https://demo.getgeolens.com/api/health)
    echo "$HEALTH" ;;
  *) exit 1 ;;
esac
""")
        self.stub("gh", r"""
case "$1 $2" in
  "issue list") jq -s "${!#}" issue ;;
  "issue create"|"issue edit") jq -n --arg body "${!#}" '{number:42, title:env.TITLE, body:$body}' > issue ;;
  *) echo "$*" >> commands ;;
esac
""")

    def stub(self, name, body):
        path = self.work / name
        path.write_text("#!/bin/bash -e\n" + body)
        path.chmod(0o755)

    def step(self, step, ok=True, **env):
        # Advance Bash's clock instead of waiting out the dispatch deadline.
        clock = 'sleep() { if [[ $DELAYED && ! -f published ]]; then touch published; else SECONDS=1900; fi; }\n'
        result = subprocess.run(
            ["bash", "-e", "-c", clock + step["run"]], cwd=self.work,
            env={**self.env, **env}, capture_output=True, text=True, timeout=5,
        )
        self.assertEqual(result.returncode == 0, ok, result.stdout + result.stderr)
        return (self.work / "commands").read_text() if (self.work / "commands").exists() else ""

    def test_late_registry_then_dispatch(self):
        output = self.step(DISPATCH, MISSING="geolens-mcp", DELAYED="1")
        self.assertEqual((self.work / "requests").read_text().count("geolens-mcp"), 2)
        self.assertIn("workflow run verify.yml --ref chore/pins-auto", output)

    def test_timeout_comments_and_fails(self):
        output = self.step(DISPATCH, ok=False, MISSING="npmjs")
        self.assertIn("issues/42/comments", output)
        self.assertNotIn("\nworkflow run", "\n" + output)

    def test_every_pin_revision(self):
        self.env.update(GITHUB_EVENT_NAME="pull_request", GITHUB_HEAD_REF="chore/pins-auto",
                        GITHUB_REF_NAME="42/merge")
        for revision in ("first", "second"):
            self.step(SCOPE, REVISION=revision)
            self.assertIn(f"{revision}: {FULL}", (self.work / "summary").read_text())
        self.assertEqual((self.work / "env").read_text().splitlines(), [f"BROWSERS={FULL}"] * 2)
        for missing in ("/geolens/", "/geolens-cli/", "/geolens-mcp/", "/@geolens/sdk/"):
            self.step(SCOPE, ok=False, MISSING=missing)
        self.step(SCOPE, ok=False, HEALTH='{"version":"2.3.4","status":"degraded"}')
        self.step(SCOPE, ok=False, HEALTH='{"version":"2.3.3","status":"healthy"}')

    def test_other_runs(self):
        self.step(SCOPE, GITHUB_EVENT_NAME="pull_request", GITHUB_HEAD_REF="docs")
        self.step(SCOPE, GITHUB_EVENT_NAME="schedule", SCHEDULE="0 6 * * 1")
        self.step(SCOPE, GITHUB_EVENT_NAME="workflow_dispatch")
        self.step(SCOPE, ok=False, GITHUB_EVENT_NAME="workflow_dispatch",
                  GITHUB_REF_NAME="chore/pins-auto", MISSING="npmjs")
        self.assertEqual((self.work / "env").read_text().splitlines(),
                         ["BROWSERS=chromium"] + [f"BROWSERS={FULL}"] * 3)

    def alarm(self, browsers, result, failed=""):
        return self.step(ALARM, GITHUB_EVENT_NAME="schedule", BROWSERS=browsers, FAILED_ENGINES=failed,
                         RESULTS=json.dumps({"browser": {"result": result}}))

    def test_firefox_recovery(self):
        self.alarm(FULL, "failure", "firefox")
        self.assertIn("Failed browser engines: firefox", (self.work / "issue").read_text())
        self.assertNotIn("issue close", self.alarm("chromium", "success"))
        self.assertIn("issue close 42", self.alarm(FULL, "success"))

    def test_wider_failure_sticks_even_without_engine_output(self):
        self.alarm("chromium", "failure")
        self.alarm(FULL, "failure")
        self.alarm("chromium", "failure")
        self.assertNotIn("issue close", self.alarm("chromium", "success"))
        self.assertIn("issue close 42", self.alarm(FULL, "success"))

    def test_missing_scope_requires_full_recovery(self):
        self.alarm("", "failure")
        self.assertNotIn("issue close", self.alarm("chromium", "success"))
        self.assertIn("issue close 42", self.alarm(FULL, "success"))

    def test_chromium_recovery(self):
        self.alarm("chromium", "failure")
        self.assertIn("issue close 42", self.alarm("chromium", "success"))


if __name__ == "__main__":
    unittest.main()
