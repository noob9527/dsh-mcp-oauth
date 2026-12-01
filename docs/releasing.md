# Publishing source and packages

## Publish the GitHub repository

The project uses MIT. Review the license holder and existing Git author information before public publication. Retaining commit history also publishes its author metadata; source hygiene does not remove that metadata.

1. Review `git status`, `git diff --check` and `git diff`; do not stage ignored evidence, credentials or generated packages.
2. Run the checks in CONTRIBUTING.md. Inspect the tarball file list and generated JavaScript.
3. Verify that `origin` points to the public `noob9527/dsh-mcp-oauth` GitHub repository and that package repository, homepage and issue links match it.
4. Review and commit the release changes, then push the intended branch. No script in this project performs these steps automatically.
5. Wait for the GitHub CI checks for that commit before publishing its package.
6. Enable private vulnerability reporting. Choose a default branch and protect it with the CI checks after their first successful GitHub run. Review repository permissions and enabled Actions.

Suggested description: OAuth MCP tools for unmodified DeepSeek Harness, with PKCE, CIMD and credential refresh.

## Configure npm publishing

In the npm settings for `@noob9527/dsh-mcp-oauth`, add the GitHub Actions trusted publisher for owner `noob9527`, repository `dsh-mcp-oauth`, workflow `ci.yml`. Leave the environment empty and allow direct publishing. Only the publish job requests an OIDC token. A new binding requires its first successful publish within two days. See [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/).

## Release a package

Update the version in package.json, MCP client version, changelog and affected installation examples. Complete the intended platform acceptance and push the release commit to master. Push a Git tag matching its package version when ready to publish:

```sh
version=$(node -p 'require("./package.json").version')
git tag "v$version"
git push origin "refs/tags/v$version"
```

A version-tag push runs the Linux, macOS and published-DSH compatibility checks. CI publishes the checked Linux tarball to the public npm registry after all checks pass. Stable versions use `latest`; versions ending in `-rc.N` use `next`. Branch pushes, pull requests and manual CI runs only validate the code.

CI waits for the public channel and tarball digest to match, then installs the exact version in a clean official DSH Web profile. If verification fails after upload, rerun the failed jobs after checking the registry. An existing version can pass verification only with the original digest. Check the tag run and its install result before announcing a release.

## Evidence limits

Local Web acceptance and the automated suite are recorded in acceptance.md. Desktop remains unqualified. Local screenshots, counters and tarballs under artifacts/ are intentionally ignored; review them before any separate upload. Do not publish URLs containing browser login tokens, callback codes or OAuth state.

## Publish the client metadata document

The `site/` directory contains only public OAuth client metadata. Its GitHub Pages deployment uses the `gh-pages` branch root. After reviewing and committing changes to `site/`, publish its subtree with `git subtree split --prefix=site` and push the returned commit with `git push origin <commit>:gh-pages`. Subsequent deployments must retain branch history; do not force-push. Configure repository Pages to deploy from `gh-pages` at `/ (root)`. This publishes static metadata only, not an npm package.

Verify the document URL returns HTTP 200 without redirects, a JSON Content-Type, and a `client_id` exactly matching its URL. Keep the URL stable and retain supported redirect URIs when updating the document. The default native-client document supports the `/oauth/callback` path on localhost and 127.0.0.1 with variable ports; it contains no credentials or deployment-specific service addresses.
