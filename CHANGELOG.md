# Changelog

## 0.3.0-rc.1 — 2026-12-16

- List and read MCP resources through native DSH tools over OAuth and Bearer connections. Tool results expose embedded text and resource link details.
- Preview linked text, Markdown and JSON in the Web sidebar from buttons below the reply. Links in new conversations remain available after restart.
- Check published DSH 0.3.x releases in CI and retain the DSH minimum of `>=0.2.1-alpha.3`.

## 0.2.0-rc.10 — 2026-12-10

- Connect to remote MCP services with a bearer token. You can view and edit the saved token in service settings.
- Use loopback URLs without an explicit port in manual OAuth mode.
- Show validation errors beside the affected fields, highlight the Save button, and use the DSH error color for OAuth errors.

## 0.2.0-rc.9 — 2026-12-08

- Keep showing Sign in when a service that requires OAuth sign-in is disabled or re-enabled.

## 0.2.0-rc.8 — 2026-12-08

- Show tool update subscription status in the Connection column. Services that support notifications have expandable protocol, notification count, and synchronization details.
- Keep the last valid service list visible during a refresh failure and clear the retry warning when the next refresh succeeds.

## 0.2.0-rc.7 — 2026-12-08

- View services in a table with tool and skill counts. Select a positive skill count to manage that service’s skills inline.
- Approve a skill version with one click. Individual approvals can still be reviewed and revoked.

## 0.2.0-rc.6 — 2026-12-07

- Keep individual skill approvals across reconnects and host restarts when the endpoint, skill URI and file version are unchanged.
- Review verified skill files, approve or revoke a version, or trust current and future top-level skills from one service in its settings. Ordinary MCP tools retain the host’s existing tool permissions.

## 0.2.0-rc.5 — 2026-12-04

- Discover remote MCP skills through an OAuth connection, approve a specific file manifest in plugin settings, and load verified instructions and referenced files on demand. Resource-list notifications refresh the skill catalog.

## 0.2.0-rc.4 — 2026-12-01

- Recover interrupted modern MCP tool subscriptions with bounded retries while keeping registered tools and in-flight calls available. The settings page reports a stale catalog until resubscription and refresh succeed.

## 0.2.0-rc.3 — 2026-11-27

- Negotiate modern MCP connections with legacy fallback and refresh registered tool descriptions and schemas when the server sends a tool-list change.

## 0.2.0-rc.2 — 2026-11-17

- Report malformed MCP URLs as field validation errors. Exclude unused metadata URLs when saving DCR or pre-registered settings, and identify invalid fields in localized messages.

- Allocate an available local callback port when the URL omits it; declare native CIMD redirects for both localhost and 127.0.0.1. Keep explicit ports and existing configuration unchanged.

- Host a public CIMD document on GitHub Pages and prefill its editable URL under Advanced for new services; preserve existing values. Invalid metadata URLs report validation errors.

- Simplify the service form with Advanced settings, registration-specific fields and bilingual help tooltips. Restrict the default hosted CIMD document to local callbacks.

- Move Service ID into Advanced and generate it from the display name for new services. Keep saved IDs read-only and report duplicate IDs for manual correction.
- Add sanitized Host OAuth failure diagnostics with operation stages, bounded error chains, network/OAuth reason codes and proxy tunnel rejection status. Raw messages, URLs, stacks and credentials are excluded.
- Preserve existing Client error codes and authentication recovery behavior.

## 0.2.0-rc.1 — 2026-11-16

- Lower the DSH requirement to `>=0.2.1-alpha.3`, using the public `dsh-llm` error export and the Client locale type entry. Build against the minimum version and validate all 17 published 0.2.x versions.

- Manual authorization response submission through an owner-only settings form, with no listener, one-use state and PKCE retained.

- Remote personal-instance OAuth callbacks through an HTTPS reverse proxy, with a separate loopback listener port.
- Deployment selection and bilingual guidance in settings.
- Reject ambiguous callback parameters; preserve one-use state, PKCE and owner-only credential access.
- Existing settings default to local mode. Older versions cannot read newly saved callback fields; restore compatible configuration before downgrade.

## 0.1.0 — 2026-11-16

- Public npm identity: `@noob9527/dsh-mcp-oauth`, including scoped Host and Client module registration.

- Standalone Host/Client plugin targeting unmodified DSH 0.2.2-rc.2.
- Streamable HTTP tools with OAuth Authorization Code + PKCE, CIMD, pre-registration and DCR.
- Profile/service credential isolation, refresh rotation, cancellation and bounded connection recovery.
- Service settings with English and Chinese labels.
- Deterministic local OAuth/MCP and HTTPS metadata fixtures; Web acceptance and failure matrix.

Initial preview release. Desktop qualification remains pending.
