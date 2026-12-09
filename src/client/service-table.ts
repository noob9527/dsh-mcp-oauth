/** Service list layout responds to the plugin panel's available width. */
export const serviceTableCss = `
.oauth-services { container-type: inline-size }
.oauth-field { --oauth-error-color:var(--dsw-alias-state-error-primary, light-dark(#b42318, #ff8a80)) }
.oauth-field > span:has(input[aria-invalid="true"]), .oauth-field > select[aria-invalid="true"] {
  border:1px solid var(--oauth-error-color);
}
.oauth-field-error { margin:-8px 0 0; color:var(--oauth-error-color) }
.oauth-services form summary { padding:0; margin-bottom:8px; font-weight:500 }
.oauth-services form summary { cursor:pointer }
.oauth-services-heading { display:flex; align-items:center; justify-content:space-between; gap:12px }
.oauth-services-heading h3 { margin:0; font-size:1em; font-weight:500 }
.oauth-services small, .oauth-services thead { color:var(--dsw-alias-text-secondary, inherit) }
.oauth-services-heading small { font-weight:400 }
.oauth-services table { width:100%; border-collapse:collapse; table-layout:fixed; font-size:14px }
.oauth-services th, .oauth-services td { text-align:start; padding:10px 6px; vertical-align:middle; overflow-wrap:anywhere }
.oauth-services thead th { font-size:13px; font-weight:400 }
.oauth-services thead th:nth-child(1) {width:27%}
.oauth-services thead th:nth-child(2) {width:21%}
.oauth-services thead th:nth-child(3) {width:15%}
.oauth-services thead th:nth-child(4) {width:8%}
.oauth-services thead th:nth-child(5) {width:10%}
.oauth-services thead th:last-child {text-align:end;width:7rem}
.oauth-services tbody {border-block-start:1px solid var(--dsw-alias-border-l, color-mix(in srgb,currentColor 18%,transparent))}
.oauth-service-summary th strong, .oauth-service-summary th small {display:block;font-weight:400}
.oauth-service-summary th strong {font-weight:500}
.oauth-service-summary th small {margin-top:3px}
.oauth-connection.connected::before {content:'';display:inline-block;vertical-align:middle;width:5px;height:5px;border-radius:50%;margin-inline-end:7px;background:var(--dsw-alias-success,#24a148)}
.oauth-connection.disconnected,.oauth-connection.disabled,.oauth-tool-updates {color:var(--dsw-alias-text-secondary,GrayText)}
.oauth-tool-updates {font-size:0.93em}
.oauth-tool-updates summary {cursor:pointer}
.oauth-service-auth {display:grid;justify-items:start;gap:3px}
.oauth-service-auth a, :is(.oauth-service-auth .oauth-auth-link, .oauth-services .oauth-count-link) {font-size:0.93em;color:LinkText;text-decoration:underline;text-underline-offset:2px}
:is(.oauth-service-auth .oauth-auth-link, .oauth-services .oauth-count-link) {background:none;border:0;padding:0;font-family:inherit;text-align:start;cursor:pointer}
:is(.oauth-service-auth .oauth-auth-link, .oauth-services .oauth-count-link):focus-visible {outline:2px solid currentColor;outline-offset:2px}
:is(.oauth-service-auth .oauth-auth-link, .oauth-services .oauth-count-link):disabled {color:GrayText;text-decoration:none;cursor:default}
.oauth-service-actions > div {display:flex; align-items:center; white-space:nowrap; gap:2px 4px; justify-content:flex-end}
.oauth-services .oauth-count-link {font-size:inherit}
.oauth-count-disabled {color:GrayText;cursor:default}
@container (max-width:760px) {
  .oauth-services table, .oauth-services tbody, .oauth-services tbody > tr:not(.oauth-service-summary), .oauth-services td[colspan] { display:block }
  .oauth-services thead {position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
  .oauth-service-summary {display:grid;grid-template-columns:repeat(4,minmax(0,1fr));align-items:start;padding-block:6px}
  .oauth-service-summary th,.oauth-service-actions {grid-column:1/-1}
  .oauth-service-summary td[data-label]::before {content:attr(data-label);display:block;font-size:12px;margin-bottom:4px}
  .oauth-service-actions > div {justify-content:flex-start}
}
@container (max-width:400px) {
  .oauth-service-summary {grid-template-columns:repeat(2,minmax(0,1fr))}
}
`
