# DSH MCP OAuth

[![npm latest](https://img.shields.io/npm/v/%40noob9527/dsh-mcp-oauth/latest?label=npm%20latest)](https://www.npmjs.com/package/@noob9527/dsh-mcp-oauth)
[![npm next](https://img.shields.io/npm/v/%40noob9527/dsh-mcp-oauth/next?label=npm%20next)](https://www.npmjs.com/package/@noob9527/dsh-mcp-oauth?activeTab=versions)
[![CI](https://github.com/noob9527/dsh-mcp-oauth/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/noob9527/dsh-mcp-oauth/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

OAuth-protected MCP tools, resources and skills for an unmodified DeepSeek Harness installation. The plugin owns its MCP connections and uses the official tool registry, credential store, authorization service and plugin-page extension.

[中文](README.zh.md)

## Status and compatibility

Independent community plugin; not an official DeepSeek product. The npm 0.1.0 release supports local callbacks. Version 0.2.0-rc.2 adds remote personal-instance callbacks and manual response submission.

| Surface | Status |
| --- | --- |
| Official DSH 0.3.0-rc.2 Headless, local macOS | Packed plugin verified with OAuth, real model calls, skills and resources |
| Official DSH 0.2.2-rc.3 and 0.3.0-rc.2 Web, local macOS | Verified OAuth, model tool calls, skills, native resource reads and right sidebar previews |
| Official DSH 0.2.1-alpha.3 / 0.2.2-rc.1 Web, local macOS | Current candidate: browser CIMD OAuth and real chat tool calls verified |
| Official Desktop | Intended scope; acceptance pending |
| Other DSH versions | Not declared compatible |
| Remote personal DSH, 0.2.0-rc.2 | HTTPS proxy fixture verified; actual deployment acceptance required |
| Shared multi-user DSH | Not supported |

The plugin requires DSH `>=0.2.1-alpha.3`. The [compatibility matrix](docs/compatibility.md) covers selected 0.2.x versions and discovers published 0.3.x versions from npm. The 0.3.0-alpha.1, 0.3.0-rc.1 and 0.3.0-rc.2 checks passed on 2026-12-16. The minimum version alone does not guarantee compatibility with future releases.

The plugin probes each MCP server with `server/discover` and falls back to the legacy `initialize` handshake when the server does not recognize discovery. On modern connections it subscribes to advertised tool-list changes. On legacy connections the server can deliver those changes over SSE. Each notification refreshes the full tool catalog, including descriptions and input schemas.

For services that support tool-list notifications, expand **Tool update details** to see the negotiated protocol, the number of tool-list notifications received on this connection, and the times of the last notification and successful catalog sync.

If a modern tool subscription ends or its acknowledgement fails, the plugin keeps the registered tools and in-flight calls available while it retries the subscription on the same client. The settings page warns that the catalog may be stale. After resubscribing, the plugin fetches the full catalog. Rapid disconnects share the configured retry budget until a subscription lasts for the maximum retry delay. If retries run out, Reconnect in the service settings refreshes the catalog.

## Read MCP resources

When a connected server advertises resources and the profile provides DSH’s MCP resource service, use its service ID as `server` with `list_mcp_resources`, `list_mcp_resource_templates` and `read_mcp_resource`. A resource-only server works even when its tool count is zero. OAuth and Bearer connections use the same credentials for tools and resources.

Tool results show embedded text and the server, name, URI, description and MIME type of resource links when supplied. To fetch a link, call `read_mcp_resource` with its server and URI, even if the URI is absent from the list. Links do not trigger automatic downloads. Binary data stays in the programmatic result. On servers advertising Skills, use the skill workflow below for skill files.

In Web, select **Preview** below a reply to read a linked resource in the native right sidebar. Each service and URI pair appears once per turn. The plugin reads the current text on demand through the same authenticated connection as the native resource tools. It renders Markdown, formats JSON when lossless and displays other text verbatim. Binary content is unsupported.

The plugin records structured link metadata in new tool results and keeps a digest for each link in the profile's `mcp-oauth/skill-approvals.sqlite`. Preview requires the original session, tool call, service ID, endpoint and URI. Reopening a conversation works after a restart. Sessions from before this feature lack the metadata. Rerun the tool to generate preview buttons. The default tool cards and Markdown links remain unchanged.

## Use remote skills

Connect the service as usual. When the server advertises Skills over MCP and the profile provides the DSH skill registry, its skills appear in the DSH catalog. Names include the service ID and a suffix derived from the skill URI. Listing fetches metadata only.

Open **Skills** on the service card. By default, approve or revoke individual versions on the right of each skill row. Selecting **Trust skills from this MCP server** lets chats load existing, new and updated top-level skills from that exact endpoint without another loading prompt. Nested skills still require individual approval. Switching back preserves individual approvals and invalidates open file handles. Both modes survive reconnects and restarts in this profile. Clearing authorization or deleting a service removes both kinds of approval for its endpoint.

On a connected service that advertises Skills over MCP, select the count in the **Skills** column to manage loading approval and individual versions. Use **Review** to inspect the skill URI, version, verified SKILL.md, manifest and text attachments without activating the skill. Service-trusted rows show **Review** only. Select a file in the folder list to preview it. **File information** shows its URI, size and digest. **Save copy** downloads previewed text for use in a local editor. Use **Refresh** above the list to reload the catalog. **Revoke** removes that version and invalidates its active file handles. Service-wide loading remains enabled until you switch back to per-version approval. Revocation cannot remove content already delivered to a chat.

The plugin checks the file size and SHA-256 digest against the current manifest before returning content in either mode. Dynamic manifests remain unsupported. Ordinary tools such as `preview_shipment` use the host’s normal tool policy in both modes. For a session containing a skill version without individual approval, the plugin requests confirmation before calls to known host code execution tools or skill file readers outside the originating service. If you install additional tools that run local code, list their registered names in the plugin configuration under `additionalExecutionTools`.

Resource-list notifications invalidate the catalog. Changes confined to file content are detected on the next load or referenced-file read once the server has reloaded its catalog.

## Install from npm

Requires Node 24.9+ and an unmodified official DSH installation satisfying `>=0.2.1-alpha.3`. The public package name is `@noob9527/dsh-mcp-oauth`.

Version `0.2.0-rc.10` is a release candidate distributed under `next`. Use `latest` for the stable release.

Install the published preview:

```sh
dsh plugin --profile web add @noob9527/dsh-mcp-oauth@next
```

The unscoped `dsh-mcp-oauth` package is a different project. When migrating a local unscoped installation, remove its plugin entry before installing this package; do not enable both together. Use the same DSH profile and home to retain locally stored service settings and grants.

## Install from source

Requires Node **24.9+**, pnpm **12.5.1**, and an unmodified official DSH installation satisfying **`>=0.2.1-alpha.3`**. Clone this repository and run these commands from its directory:

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm run typecheck
pnpm test
pnpm pack --pack-destination artifacts
dsh plugin --profile web add "$(pwd)/artifacts/noob9527-dsh-mcp-oauth-0.2.0-rc.10.tgz"
```

Tests require OpenSSL supporting `req -addext`. No model API key or business MCP endpoint is needed for automated tests. Restart DSH when prompted. If DSH uses a custom `DSH_HOME`, use the same value for plugin installation and startup. For npm installation, check `npm config get registry` if the package cannot be resolved; the public registry is `https://registry.npmjs.org/`.

Desktop has a separate profile; installation and OAuth behavior there are not yet qualified.

## Sign in

Enter a Bearer token for the MCP URL, or leave the field blank for OAuth. The editor displays the current token in plain text. Edit or clear it and save to update the credential or switch to OAuth.

Open **Plugins → Built-in plugin settings → OAuth MCP → Add service** (the current public DSH slot places this settings entry in that group). Enter the service URL and registration settings, save, click **Sign in**, then **Open authorization page**. For local mode, approve in the browser on the computer running DSH. For remote mode, open the link in your own browser after the administrator configures the HTTPS callback. The callback page only confirms receipt; the DSH page separately displays authorization and connection completion. Tools become available to normal chat once connected.

## Configuration

The initial service list is empty. A placeholder endpoint is `https://mcp.example.com/mcp`; it is not a live service.

| Setting | Meaning |
| --- | --- |
| Service ID | Stable lower-case identifier; namespaces tools and credentials |
| Registration mode | Automatic, CIMD, pre-registered or DCR |
| Client metadata document URL | Public HTTPS CIMD document maintained by the client operator |
| Client ID / secret | Pre-registered identity; the secret is stored separately |
| Callback mode | Local automatic, remote HTTPS automatic, or manual response paste; remote automatic requires an administrator-configured proxy |
| Internal loopback listener port | Remote mode only; defaults to 6274, always bound to 127.0.0.1 |
| Callback URL | Defaults to `http://127.0.0.1/oauth/callback`; local mode chooses a free port when none is specified |
| Scopes | Optional space-separated scope names |

Automatic mode uses configured pre-registration first, then CIMD when configured and supported, then dynamic registration. Explicit CIMD fails when unsupported. The public CIMD document declares native-client callbacks at `http://127.0.0.1/oauth/callback` and `http://localhost/oauth/callback`. Local mode binds an OS-assigned port before authorization and uses that exact URL for authorization and token exchange. Explicitly configured ports remain fixed and report conflicts; existing settings are not migrated. Authorization servers must support native loopback port matching (RFC 8252). Manual mode uses the registered callback URL as entered, including HTTP loopback URLs without an explicit port. Remote HTTPS callbacks and manual responses retain exact matching.

Timeout and reconnection defaults: connection timeout 30 seconds, sign-in timeout 5 minutes, tool deadline 10 minutes, refresh lead time 60 seconds, 5 reconnect attempts with a maximum delay of 30 seconds. Tool deadlines are total deadlines, not progress-reset timers.

For remote instances without a callback proxy, choose **Manual response paste**. After browser consent, paste the complete callback URL into the service’s pending-login form. No listener starts; PKCE, one-time state and registered redirect validation remain required. See [manual authorization](docs/manual-authorization.md).

## Credentials and lifecycle

Service configuration is stored in the active profile's `mcp-oauth/servers.json`. Grants are stored through DSH credentials, with keys derived from the canonical profile directory and service ID. The default DSH store is a local credential file, not an OS keychain. A service's URL, registration mode, client identity, scopes and callback bind its credentials; changing them requires new authorization.

Client secrets, access tokens and refresh tokens are not returned to the UI or written to service configuration. PKCE verifiers and state remain in memory during authorization. One running DSH process per profile is supported; concurrent processes sharing a profile are not a token-refresh coordination mechanism.

Disabling preserves authorization. Clearing authorization disconnects and deletes the local grant. Deleting removes both the configuration and its grant. These actions do not claim server-side revocation. Uninstalling the package leaves local persisted data; clear grants and delete services first if you want to remove that data.

Requests refresh an expiring token when possible. Concurrent refresh work is coalesced; a 401 permits one SDK authentication retry. Refresh alone does not interrupt accepted calls. Network failures and tool timeouts never cause automatic replay; an unknown outcome must be checked before manually repeating a state-changing tool.

Local instances and remote personal Web instances are in scope. Shared multi-user Hosts, legacy SSE/stdio transports, MCP Tasks, general resource browsing and prompt browsing are unsupported. See [remote deployment](docs/remote-personal-instances.md) for proxy routing, CIMD documents, isolation requirements and downgrade precautions.

## Upgrade and uninstall

Install a supported release with `dsh plugin --profile web add @noob9527/dsh-mcp-oauth@<version>`, then restart DSH. Check that release's DSH compatibility before upgrading.

To uninstall, run `dsh plugin --profile web remove @noob9527/dsh-mcp-oauth` and restart DSH. If you want to remove saved service settings and grants, delete the services in the plugin settings before uninstalling. Keep the same `DSH_HOME` for these commands.

## Development and validation

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm run typecheck
pnpm test
pnpm run build
pnpm pack
pnpm exec tsx tests/serve-fixture.ts
```

Tests run deterministic OAuth/MCP and HTTPS metadata servers on loopback. CIMD authorization fetches and validates the actual metadata document, including client identity and redirect URI, before consent. OpenSSL generates a temporary per-run certificate trusted only by the test authorization server; TLS verification remains enabled. Run `pnpm exec tsx tests/serve-cimd.ts` for browser acceptance. This local test does not certify public hosting or a third-party authorization server.

See [acceptance](docs/acceptance.md) for the official-client workflow and current verification status. Protocol tests are not a substitute for actual chat invocation.

## Troubleshooting

- `OAUTH_CALLBACK_UNAVAILABLE`: free the configured loopback port, or configure a different redirect permitted by your client metadata.
- `OAUTH_CIMD_UNSUPPORTED`: choose a registration method supported by the authorization server.
- `OAUTH_ISSUER_CHANGED`: verify the server's issuer and clear the old authorization before logging in again.
- `OAUTH_LOGIN_REQUIRED`: refresh is unavailable or rejected; sign in again.
- `MCP_CALL_OUTCOME_UNKNOWN`: inspect the operation on the server before retrying it.
- `OAUTH_CONFIG_UNREADABLE`: repair the profile configuration file; the plugin does not discard unreadable configuration.

## Contributing and releases

See [CONTRIBUTING.md](CONTRIBUTING.md) for development, [SECURITY.md](SECURITY.md) for sensitive reports, and [the release guide](docs/releasing.md) for publishing source or packages. GitHub CI checks, tests and builds the project without model credentials; a green CI run does not replace Desktop or real-chat acceptance.

Authentication recovery failure withdraws the affected service’s tools and requires sign-in. A lost response or timeout reports an unknown outcome and never automatically replays tools/call; reconnect only reinitializes the connection and discovers tools. Closing a connection rejects new calls and drains admitted work. See the [failure acceptance matrix](docs/acceptance.md#high--and-medium-priority-failure-acceptance) for automated versus browser evidence.

## License

[MIT](LICENSE). Dependencies retain their own licenses.

### Host OAuth diagnostics

OAuth login and refresh failures emit a JSON `mcp_oauth_failure` record to Host stderr. Container operators should inspect the Host/container logs, not the chat transcript. Records contain a hashed service identifier, the failure stage, and up to six allowlisted error classifications, network codes and HTTP status numbers. Stages are `callback_setup`, `resource_challenge`, `discovery_and_registration`, `authorization_callback`, `token_exchange`, `credential_persistence` and `refresh`. The discovery stage includes SDK-managed registration. Unknown errors remain `UnknownError`; absence of a classified reason does not imply success. Proxy tunnel rejection status is extracted from recognized proxy error text without retaining the text.

Diagnostics omit raw messages, stacks, URLs, service labels, request/response bodies, headers, authorization codes, state and credentials. They are not returned in Client state or session events. UI error codes remain unchanged. A hashed identifier correlates failures but is not an access credential.

When adding a service, Service ID is blank, with a placeholder generated from the display name. Saving uses the entered ID or, when blank, the generated ID. Clearing a manually entered ID restores automatic generation. Non-ASCII letters use Unicode code-point segments. Duplicate IDs are rejected; enter a different ID. Saved services retain their existing, read-only ID when renamed.

New services prefill the [public client metadata document](https://noob9527.github.io/dsh-mcp-oauth/oauth/client-metadata.json) in **OAuth settings → Client metadata document URL**. You can edit or clear this value. Existing services retain their saved value, including an empty value. The hosted document supports both local hostnames with the `/oauth/callback` path and variable ports. Other callback paths or remote callbacks require a matching document.

Scopes appears under OAuth settings and defaults to empty for automatic discovery. Separate multiple scopes with spaces. Existing configured scopes remain unchanged.

The editor shows the service name and read-only ID above the form. OAuth settings group registration, credentials, callbacks and scopes. Both OAuth settings and Timeouts and reconnection are collapsed by default. Saving an invalid draft opens any section with errors and focuses the first invalid field. Each field shows how to correct its value until it is valid.

Each configuration field has a help button with a localized tooltip. Hover, focus with the keyboard or click to read its purpose; click outside or press Escape to dismiss it.

Registration mode controls the fields in OAuth settings: Automatic shows Client ID, Client secret and Client metadata document URL; CIMD shows only the document URL; Pre-registration shows Client ID and Client secret; DCR shows none of these. Switching modes retains draft values. Saving DCR or pre-registered settings clears the unused metadata URL; hidden client identity values are retained. The callback URL is hidden for local callbacks or when the active registration identity uses the default hosted document; its saved value is preserved. The default document supports local callbacks only. Remote or manual callbacks need compatible client metadata and callback settings.
