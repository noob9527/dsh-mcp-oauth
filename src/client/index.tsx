/** Settings surface mounted through the official plugin-page slot. */
import { cloneElement, createContext, useContext, useLayoutEffect, useRef, useEffect, useId, useState, type ReactElement, type CSSProperties } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-api-gateway/client'
import { Button, Input, Menu, Tooltip, IconInfoOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { z } from 'zod'
import { registerPreviews } from './previews.tsx'
import { remoteInfo } from '../remote.ts'
import { bearerTokenSchema, catalogItemSchema, reviewSchema, skillVersionSchema, serverSchema, statusSchema, type ServerConfig, type ServerStatus, type Action } from '../config.ts'
import { defaultMetadataUrl, usesDefaultMetadata, showsCallbackUrl, changeCallbackMode, validateServiceForm } from './form.ts'
import { serviceIdFromLabel } from './service-id.ts'
import { refreshServiceList } from './refresh-service-list.ts'
import { serviceTableCss } from './service-table.ts'
import { en, zh, type Key } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' { interface LocaleNamespaceMap { 'mcp.oauth': Key } }
type Invoke = (method: 'previewResource' | 'list' | 'readBearerToken' | 'save' | 'act' | 'submitResponse' | 'reviewSkill' | 'revokeSkill' | 'skillCatalog' | 'approveVersion' | 'setServiceSkillApproval', input: object, signal?: AbortSignal) => Promise<unknown>
type Props = PropsRuntime<'plugins.item'> & PropsLocale<'mcp.oauth'> & { invoke: Invoke }
const stack: CSSProperties = { display: 'grid', gap: 12, minWidth: 0 }
const actions: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 8 }
const box: CSSProperties = { ...stack, padding: 16, border: '1px solid var(--dsw-alias-border-l, color-mix(in srgb, currentColor 18%, transparent))', borderRadius: 12, overflowWrap: 'anywhere' }
const numeric = ['connectTimeoutMs', 'authTimeoutMs', 'toolTimeoutMs', 'refreshSkewMs', 'reconnectAttempts', 'reconnectMaxDelayMs'] as const
const FieldErrors = createContext<Partial<Record<Key, Key>>>({})
/** Localized field labels with keyboard- and pointer-accessible help. */
function Field({ name, t, children }: { name: 'bearerToken' | 'label' | 'url' | 'id' | 'mode' | 'clientId' | 'secret' | 'metadataUrl' | 'callbackMode' | 'redirectUrl' | 'callbackPort' | 'scope' | 'connectTimeoutMs' | 'authTimeoutMs' | 'toolTimeoutMs' | 'refreshSkewMs' | 'reconnectAttempts' | 'reconnectMaxDelayMs' | 'manualResponse'; t: Props['t']; children: ReactElement<{ id?: string; value?: string | number; 'aria-invalid'?: boolean; 'aria-describedby'?: string }> }) {
  const id = useId()
  const error = useContext(FieldErrors)[name]
  return <div className="oauth-field" style={stack}>
    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
      <label htmlFor={id}>{t(name)}</label>
      <Tooltip label={t(`${name}Tooltip`)} side="top" portal openOnClick maxWidth={320}>
        <Button type="button" size="sm" aria-label={`${t(name)} — ${t('fieldHelp')}`}><IconInfoOutlineRegular size={16} /></Button>
      </Tooltip>
    </div>
    {cloneElement(children, error ? { id, 'aria-invalid': true, 'aria-describedby': id + '-error' } : { id })}
    {error && <p className="oauth-field-error" id={id + '-error'}>{name === 'redirectUrl' && !String(children.props.value ?? '').trim() && t('missingCallback') + ' '}{t(error)}</p>}
  </div>
}
/** Input lives only for one pending attempt and is cleared before submission. */
function ManualInput({ id, t, invoke }: { id: string; t: Props['t']; invoke: Invoke }) {
  const [response, setResponse] = useState('')
  const [pending, setPending] = useState(false)
  const [received, setReceived] = useState(false)
  const [error, setError] = useState('')
  return <form style={stack} onSubmit={async event => {
    event.preventDefault()
    if (pending || received) return
    const value = response; setResponse(''); setPending(true); setError('')
    try { await invoke('submitResponse', { id, response: value }); setReceived(true) }
    catch { setError(t('manualInvalid')) }
    finally { setPending(false) }
  }}>
    <p>{t('manualInstructions')}</p>
    <Field name="manualResponse" t={t}><Input type="password" autoComplete="off" spellCheck={false} maxLength={16384} value={response} disabled={pending || received} onChange={event => setResponse(event.target.value)} /></Field>
    <Button type="submit" disabled={pending || received || !response.trim()}>{t('manualSubmit')}</Button>
    {error && <p role="alert">{error}</p>}
    {received && <p role="status">{t('manualReceived')}</p>}
  </form>
}
type SkillVersion = z.infer<typeof skillVersionSchema>
function Review({ row, skill, invoke, t }: { row: ServerStatus; skill: SkillVersion; invoke: Invoke; t: Props['t'] }) {
  const [preview, setPreview] = useState<z.infer<typeof reviewSchema>>()
  const [file, setFile] = useState('')
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const open = async (resource?: string) => {
    setPending(true); setFailed(false)
    try {
      const value = await invoke('reviewSkill', { id: row.config.id, url: row.config.url, ...skill, resource })
      setPreview(reviewSchema.parse(value)); setFile(resource ?? skill.uri)
    } catch { setPreview(undefined); setFailed(true) }
    finally { setPending(false) }
  }
  useEffect(() => { void open() }, [row.config.url,skill.uri,skill.version])
  const root = skill.uri.slice(0,skill.uri.lastIndexOf('/')+1)
  const relative = (uri: string) => uri.startsWith(root) ? uri.slice(root.length) : uri
  const selected = preview?.files.find(item => item.uri === file)
  const folders = new Map<string,NonNullable<typeof preview>['files']>()
  for (const item of preview?.files ?? []) {
    const path = relative(item.uri)
    const folder = path.slice(0,path.lastIndexOf('/')+1)
    const group = folders.get(folder) ?? []
    group.push(item); folders.set(folder,group)
  }
  const download = () => {
    if (!preview || preview.text === null) return
    let name = relative(file).split('/').pop()?.replace(/[^a-zA-Z0-9._-]/g,'_') || 'skill-file'
    if (!/\.(?:md|txt)$/i.test(name)) name += '.txt'
    const url = URL.createObjectURL(new Blob([preview.text],{type:'text/plain;charset=utf-8'}))
    const anchor = document.createElement('a')
    anchor.href=url; anchor.download=name; anchor.click()
    setTimeout(() => URL.revokeObjectURL(url),30000)
  }
  return <div style={box}>
    {failed && <p role="alert">{t('reviewFailed')}</p>}
    {pending && <small role="status">{t('loading')}</small>}
    {preview && <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%, 260px),1fr))',gap:16,alignItems:'start',minWidth:0}}>
      <nav aria-label={t('manifest')} style={{...stack,gap:4,minWidth:0}}>
        <strong>{t('manifest')} ({preview.files.length})</strong>
        {[...folders].sort(([a],[b])=>a.localeCompare(b)).map(([folder,items])=>{
          const links = items.map(item => <Button key={item.uri} size="sm" disabled={pending} aria-current={file === item.uri ? 'page' : undefined}
            style={{display:'block',width:'100%',textAlign:'start',justifyContent:'flex-start',height:'auto',whiteSpace:'normal',overflowWrap:'anywhere',background:file===item.uri?'color-mix(in srgb,currentColor 10%,transparent)':undefined}}
            onClick={() => void open(item.uri)}>{relative(item.uri).slice(folder.length)}</Button>)
          return folder ? <details key={folder} open><summary style={{cursor:'pointer'}}>{folder}</summary><div style={{paddingInlineStart:12}}>{links}</div></details> : <div key="">{links}</div>
        })}
      </nav>
      <div style={{...stack,minWidth:0}}>
        <div style={{...actions,alignItems:'baseline',justifyContent:'space-between'}}><strong>{relative(file)}</strong>
          {preview.text !== null && <Button size="sm" disabled={pending} onClick={download}>{t('saveCopy')}</Button>}</div>
        <pre dir="auto" style={{margin:0,whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxHeight:320,overflow:'auto'}}>{preview.text ?? t('binaryFile')}</pre>
        <details><summary style={{cursor:'pointer'}}>{t('fileInfo')}</summary><div style={{...stack,gap:4}}>
          <small>{file}</small><small>{t('versionId')} {skill.version}</small>
          {selected && <small>{selected.size} B · {selected.digest}</small>}</div></details>
      </div>
    </div>}
  </div>
}
function SkillList({row,invoke,t,busy,run}: {row: ServerStatus; invoke: Invoke; t: Props['t']; busy: boolean; run: (op: () => Promise<unknown>) => Promise<void>}) {
  const approved = row.approvedSkills ?? []
  const requests = row.skillRequests ?? []
  const [items,setItems] = useState<z.infer<typeof catalogItemSchema>[]>()
  const [reviewing,setReviewing] = useState<{uri:string;version:string}>()
  const [failed,setFailed] = useState(false)
  const [refresh,setRefresh] = useState(0)
  const {id,url} = row.config
  useEffect(() => {
    if (row.connection !== 'connected') return
    const abort = new AbortController()
    setFailed(false); setItems(undefined)
    void invoke('skillCatalog',{id,url},abort.signal).then(result => {
      if (!abort.signal.aborted) setItems(z.array(catalogItemSchema).parse(result))
    }).catch(() => { if (!abort.signal.aborted) setFailed(true) })
    return () => abort.abort()
  },[row.connection,refresh,id,url,invoke])
  const catalog = row.connection === 'connected' ? items ?? [] : []
  const uris = [...new Set([...requests,...approved,...catalog].map(item => item.uri))]
  return <section id={'skills-'+id} aria-label={t('skills')} style={{...stack,borderTop:box.border,paddingTop:12}}>
      <div style={{...actions,alignItems:'center',justifyContent:'space-between'}}>
      <label style={{...actions,alignItems:'center',cursor:'pointer'}}>
        <input type="checkbox" disabled={busy} checked={!!row.serviceSkillApproval} onChange={event => {
          const enabled = event.currentTarget.checked
          void run(() => invoke('setServiceSkillApproval',{id,url,enabled}))
        }} />{t('trustServer')}
      </label>
      <Button size="sm" disabled={busy} onClick={() => setRefresh(x => x+1)}>{t('refreshSkills')}</Button>
      </div>
      {row.serviceSkillApproval && <small>{t('serviceHint')}</small>}
      {row.connection === 'connected' && !items && !failed && <small role="status">{t('loading')}</small>}
      {failed && <small role="alert">{t('reviewFailed')}</small>}
      {!uris.length && (items || row.connection !== 'connected') && <small>{t('emptySkills')}</small>}
      <ul style={{...stack,listStyle:'none',margin:0,padding:0}}>{uris.map(uri => {
        const saved = approved.find(item => item.uri === uri)
        const request = requests.find(item => item.uri === uri)
        const current = catalog.find(item => item.uri === uri)
        const skill = request?.version ? {uri,version:request.version} : current ?? saved
        const covered = row.serviceSkillApproval && current?.topLevel
        const showVersionActions = !row.serviceSkillApproval || current?.topLevel === false
        const showing = !!skill && reviewing?.uri === uri && reviewing.version === skill.version
        const isApproved = saved && (!skill || saved.version === skill.version)
        const label = uri.replace(/^[^:]+:\/\//,'').replace(/\/SKILL\.md$/,'')
        return <li key={uri} style={{borderTop:box.border,paddingTop:8,minWidth:0}}>
          <div style={{...actions,alignItems:'center',justifyContent:'space-between'}}>
            <div style={{...actions,alignItems:'baseline',minWidth:0}}><span style={{fontWeight:500}}>{label}</span>
              <small>{t(covered ? 'trustedStatus' : request ? 'pendingCount' : isApproved ? 'approvedCount' : 'noIndividual')}</small></div>
            <div style={{...actions,marginInlineStart:'auto'}}>
              {skill && <Button size="sm" aria-expanded={showing} onClick={() => setReviewing(showing ? undefined : {uri,version:skill.version})}>{t(showing ? 'closeReview' : 'reviewSkill')}</Button>}
              {showVersionActions && !isApproved && skill && <Button size="sm" disabled={busy} onClick={() => void run(() => invoke('approveVersion',{id,url,uri,version:skill.version}))}>{t('approveSkill')}</Button>}
              {showVersionActions && saved && <Button size="sm" disabled={busy} onClick={() => void run(() => invoke('revokeSkill',{id,url,...saved}))}>{t('revokeSkill')}{!isApproved && ' · '+saved.version.slice(0,12)}</Button>}
            </div>
          </div>
          {request && <p>{request.description}</p>}
          {showing && skill && <Review key={skill.version} row={row} skill={{uri,version:skill.version}} invoke={invoke} t={t} />}
        </li>
      })}</ul>

  </section>
}
function Card({ t, view, invoke }: Props) {
  const [rows, setRows] = useState<ServerStatus[]>()
  const [refreshFailed,setRefreshFailed] = useState(false)
  useEffect(() => {
    if (view === 'summary') return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      await refreshServiceList(() => invoke('list', {}, controller.signal), controller.signal, setRows, setRefreshFailed)
      if (!controller.signal.aborted) timer = setTimeout(() => { void poll() }, 1500)
    }
    void poll()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [invoke, view])
  if (view === 'summary') return t('description')
  return <section className="oauth-services" style={stack}>
    <style>{serviceTableCss}</style>
    {refreshFailed && <p role="alert">{t('serviceListRetry')}</p>}
    {!rows ? <p>{t('loading')}</p> : <>
      <ServiceCard {...{rows,setRows,t,invoke}} />
      {!rows.length ? <p>{t('empty')}</p> : <table aria-label={t('services')}>
        <thead><tr>{(['service','authColumn','connectionColumn','tools','skills','actionsColumn'] as const).map(key => <th key={key} scope="col">{t(key)}</th>)}</tr></thead>
        {rows.map(row => <ServiceCard key={row.config.id} {...{row,rows,setRows,t,invoke}} />)}
      </table>}
    </>}
  </section>
}
function ServiceCard({row,rows,setRows,t,invoke}: { row?: ServerStatus; rows: ServerStatus[]; setRows: (rows: ServerStatus[]) => void; t: Props['t']; invoke: Invoke }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [draft, setDraft] = useState<ServerConfig>()
  const [menuOpen,setMenuOpen] = useState(false)
  const [panel,setPanel] = useState<'edit'|'skills'>()
  const editing = !!row
  const count = row?.connection !== 'connected' ? undefined : row.supportsSkills === false ? 0 : row.skillCount
  const available = count !== undefined && count > 0
  const countHint = t(row?.connection !== 'connected' ? 'skillsDisconnected' : row.supportsSkills === false ? 'skillsUnsupported' : count === 0 ? 'emptySkills' : 'skillCountUnknown')
  useEffect(() => { if (!available && panel === 'skills') setPanel(undefined) },[available,panel])
  const [customId, setCustomId] = useState('')
  const [attempt, setAttempt] = useState(0)
  const form = useRef<HTMLFormElement>(null)
  useLayoutEffect(() => {
    if (!attempt || !form.current) return
    form.current.querySelectorAll('details').forEach(section => {
      if (section.querySelector('[aria-invalid="true"]')) section.open = true
    })
    const first = form.current.querySelector<HTMLElement>('[aria-invalid="true"]')
    first?.focus({ preventScroll: true })
    first?.scrollIntoView({ block: 'center' })
  }, [attempt])
  const [token, setToken] = useState('')
  const [secret, setSecret] = useState('')
  const run = async (operation: () => Promise<unknown>) => {
    setBusy(true); setError('')
    try { await operation(); setRows(z.array(statusSchema).parse(await invoke('list', {}))) }
    catch { setError(t('failed')) }
    finally { setBusy(false) }
  }
  const act = (id: string, action: Action) => {
    if (action === 'remove' && !window.confirm(t('deleteConfirm'))) return
    if (action === 'clear' && !window.confirm(t('clearConfirm'))) return
    void run(() => invoke('act', { id, action }))
  }
  const editorTitle = row ? t('edit') + ' ' + row.config.label : t('add')
  const authMode = token ? 'bearer' : 'oauth'
  const openEditor = async () => {
    if (!row || busy) return
    setBusy(true); setError('')
    try {
      const { id, url } = row.config
      const value = row.config.authMode === 'bearer' ? z.string().parse(await invoke('readBearerToken', { id, url })) : ''
      setToken(value); setSecret(''); setAttempt(0)
      setDraft(row.config); setPanel('edit')
    } catch { setError(t('failed')) }
    finally { setBusy(false) }
  }
  const validate = (config: ServerConfig) => {
    const id = editing ? config.id : customId || serviceIdFromLabel(config.label)
    const result = validateServiceForm({ ...config, authMode, id }, !editing && rows.some(service => service.config.id === id))
    const errors: Partial<Record<Key, Key>> = result.errors
    if (authMode === 'bearer' && !bearerTokenSchema.safeParse(token).success) errors.bearerToken = 'invalidBearer'
    return { ...result, errors }
  }
  const errors = draft && attempt ? validate(draft).errors : {}
  const editor = draft && <FieldErrors.Provider value={errors}><form ref={form} aria-label={editorTitle} noValidate style={editing ? {...stack, borderTop:box.border, paddingTop:16} : box} onSubmit={event => {
      event.preventDefault()
      if (busy) return
      const { parsed, errors } = validate(draft)
      if (!parsed.success || Object.keys(errors).length) {
        setError('')
        setAttempt(n => n + 1)
        return
      }
      void run(async () => { await invoke('save', { config: row ? {...parsed.data,enabled:row.config.enabled} : parsed.data, ...(token ? { bearerToken: token } : secret ? { secret } : {}) }); setDraft(undefined); setPanel(undefined); setSecret(''); setToken('') })
    }}>
      <header><h3 style={{margin:0,fontWeight:500}}>{editorTitle}</h3>
        {row && <small>{t('id')} · {row.config.id}</small>}
      </header>
      {error && <p role="alert">{error}</p>}
      {(['label', 'url'] as const).map(key => <Field key={key} name={key} t={t}>
        <Input autoFocus={key === 'label'} value={draft[key]} disabled={busy} onChange={event => {
          if (key === 'url' && row?.config.url === draft.url && row.config.authMode === 'bearer') setToken('')
          setDraft({ ...draft, [key]: event.target.value })
        }} />
      </Field>)}
      <Field name="bearerToken" t={t}><Input type="text" autoComplete="off" autoCapitalize="none" spellCheck={false}
        value={token} disabled={busy} placeholder={t('optionalBearer')} onChange={event => setToken(event.target.value)} /></Field>
      {!editing && <Field name="id" t={t}><Input value={customId} placeholder={serviceIdFromLabel(draft.label)} disabled={busy} onChange={event => setCustomId(event.target.value)} /></Field>}
      {authMode === 'oauth' &&
      <details><summary>{t('oauthSettings')}</summary><div style={stack}>
        <Field name="mode" t={t}><select disabled={busy} value={draft.mode} onChange={event => setDraft({ ...draft, mode: serverSchema.shape.mode.parse(event.target.value) })}>
          {(['auto', 'cimd', 'preregistered', 'dcr'] as const).map(mode => <option key={mode} value={mode}>{t(mode)}</option>)}
        </select></Field>
        {(draft.mode === 'auto' || draft.mode === 'cimd') && <Field name="metadataUrl" t={t}><Input value={draft.metadataUrl} required={draft.mode === 'cimd'} disabled={busy} onChange={event => setDraft({ ...draft, metadataUrl: event.target.value })} /></Field>}
        {(draft.mode === 'auto' || draft.mode === 'preregistered' || errors.clientId) && <>
          <Field name="clientId" t={t}><Input value={draft.clientId} placeholder={t(draft.mode === 'auto' ? 'clientIdAutoPlaceholder' : 'clientIdRequiredPlaceholder')} required={draft.mode === 'preregistered'} disabled={busy} onChange={event => setDraft({ ...draft, clientId: event.target.value })} /></Field>
          <Field name="secret" t={t}><Input type="password" autoComplete="new-password" placeholder={t(editing ? 'secretEditPlaceholder' : 'secretPlaceholder')} value={secret} disabled={busy} onChange={event => setSecret(event.target.value)} /></Field>
        </>}
        <Field name="callbackMode" t={t}><select disabled={busy} value={draft.callbackMode} onChange={event => setDraft(changeCallbackMode(draft, serverSchema.shape.callbackMode.parse(event.target.value)))}>
          <option value="local">{t('localMode')}</option><option value="remote">{t('remoteMode')}</option><option value="manual">{t('manualMode')}</option>
        </select></Field>
        {!errors.callbackMode && usesDefaultMetadata(draft) && draft.callbackMode !== 'local' && <p role="status">{t('defaultCallbackHelp')}</p>}
        <p>{t(draft.callbackMode === 'manual' ? 'manualHelp' : draft.callbackMode === 'remote' ? 'remoteHelp' : 'local')}</p>
        {(draft.callbackMode === 'remote' || errors.callbackPort) && <Field name="callbackPort" t={t}><Input type="number" disabled={busy} value={draft.callbackPort} onChange={event => setDraft({ ...draft, callbackPort: Number(event.target.value) })} /></Field>}
        {(showsCallbackUrl(draft) || errors.redirectUrl) && <Field name="redirectUrl" t={t}><Input value={draft.redirectUrl} disabled={busy} onChange={event => setDraft({ ...draft, redirectUrl: event.target.value })} /></Field>}
        <Field name="scope" t={t}><Input value={draft.scope} disabled={busy} placeholder={t('scopePlaceholder')} onChange={event => setDraft({ ...draft, scope: event.target.value })} /></Field>
      </div></details>}
      <details><summary>{t('timingSettings')}</summary><div style={stack}>
        {numeric.filter(key => authMode === 'oauth' || (key !== 'authTimeoutMs' && key !== 'refreshSkewMs')).map(key => <Field key={key} name={key} t={t}><Input type="number" disabled={busy} value={draft[key]} onChange={event => setDraft({ ...draft, [key]: Number(event.target.value) })} /></Field>)}</div></details>
      <div style={actions}><Button type="submit" variant="primary" disabled={busy}>{t('save')}</Button><Button type="button" disabled={busy} onClick={() => { setDraft(undefined); setPanel(undefined); setSecret(''); setToken(''); setError('') }}>{t('discard')}</Button></div>
    </form></FieldErrors.Provider>
  if (!row) return <div style={stack}>
    <header className="oauth-services-heading"><h3>{t('services')} <small>{rows.length}</small></h3>{!draft && <Button disabled={busy} onClick={() => { setDraft(serverSchema.parse({ id: serviceIdFromLabel('MCP'), label: 'MCP', url: 'https://mcp.example.com/mcp', metadataUrl: defaultMetadataUrl })); setCustomId(''); setAttempt(0); setSecret(''); setToken('') }}><span aria-hidden="true">+ </span>{t('add')}</Button>}</header>
    {editor}
  </div>
  const manualUrl = row.config.callbackMode === 'manual' && row.authentication === 'authorizing' && row.authorizationUrl
  const hasNotice = (error && panel !== 'edit') || row.error || manualUrl
  return <tbody>
    <tr className="oauth-service-summary">
      <th scope="row"><strong>{row.config.label}</strong><small>{row.config.url}</small></th>
      <td data-label={t('authColumn')}><div className="oauth-service-auth">
        {row.authentication !== 'required' && <span>{t(row.authentication)}</span>}
        {row.authorizationUrl && <a href={row.authorizationUrl} target="_blank" rel="noopener noreferrer">{t('open')}</a>}
        {row.config.authMode === 'bearer' && row.authentication === 'required' ?
        <button type="button" className="oauth-auth-link" disabled={busy} onClick={() => void openEditor()}>{t('setToken')}</button> :
        <button type="button" className="oauth-auth-link"  disabled={busy || (row.authentication !== 'authorized' && !row.config.enabled)}
          onClick={() => act(row.config.id, row.authentication === 'authorized' ? 'clear' : row.authentication === 'authorizing' ? 'cancel' : 'login')}>
          {t(row.authentication === 'authorized' ? 'clear' : row.authentication === 'authorizing' ? 'cancel' : 'login')}
        </button>}
      </div></td>
      <td data-label={t('connectionColumn')}>
        <span className={'oauth-connection ' + row.connection}>{t(row.connection === 'failed' ? 'connectionFailed' : row.connection)}</span>
        {row.connection === 'connected' && row.toolUpdates && <div className="oauth-tool-updates">
          <div>{t(row.toolUpdates.state === 'active' ? 'updatesActive' : row.toolUpdates.state === 'interrupted' ? 'updatesInterrupted' : 'updatesUnsupported')}</div>
          {row.toolUpdates.state !== 'unsupported' && <details><summary>{t('updateDetails')}</summary>
            <div>{t('protocol')}: {row.toolUpdates.protocol ?? '—'}</div>
            <div>{t('notifications')}: {row.toolUpdates.count}</div>
            <div>{t('lastNotification')}: {row.toolUpdates.lastNotification == null ? '—' : new Date(row.toolUpdates.lastNotification).toLocaleString()}</div>
            <div>{t('lastSync')}: {row.toolUpdates.lastSync == null ? '—' : new Date(row.toolUpdates.lastSync).toLocaleString()}</div>
          </details>}
        </div>}
      </td>
      <td data-label={t('tools')}>{row.toolCount}</td>
      <td data-label={t('skills')}>{available
        ? <button type="button" className="oauth-count-link" disabled={busy} aria-label={t('skills') + ' · ' + count + ' · ' + row.config.label} aria-expanded={panel === 'skills'} aria-controls={panel === 'skills' ? 'skills-'+row.config.id : undefined} onClick={() => setPanel(panel === 'skills' ? undefined : 'skills')}>{count}</button>
        : <Tooltip label={countHint} side="top" portal openOnClick>
            <span tabIndex={0} aria-disabled="true" className="oauth-count-disabled" aria-label={t('skills') + ' · ' + (count ?? '—') + ' · ' + countHint}>{count ?? '—'}</span>
          </Tooltip>}
      </td>
      <td className="oauth-service-actions"><div>
        <Button size="sm" disabled={busy} aria-expanded={panel === 'edit'} onClick={() => {
          if (panel === 'edit') { setPanel(undefined); setDraft(undefined); setToken(''); setSecret('') }
          else void openEditor()
        }}>{t('edit')}</Button>
        <Menu open={menuOpen} onClose={() => setMenuOpen(false)} align="end" portal autoFocus compact
          anchor={<Button size="sm" disabled={busy} aria-label={t('actionsColumn') + ' · ' + row.config.label} aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(open => !open)}>…</Button>}
          items={[
            {id:'reconnect',label:t('reconnect'),disabled:busy || row.authentication !== 'authorized' || !row.config.enabled},
            {id:'toggle',label:t(row.config.enabled ? 'disable' : 'enable'),disabled:busy},
            {type:'separator',id:'separator'},
            {id:'remove',label:t('remove'),disabled:busy,danger:true},
          ]}
          onSelect={id => {
            setMenuOpen(false)
            if (busy) return
            if (id === 'toggle') {
              void run(() => invoke('save', {config:{...row.config,enabled:!row.config.enabled}}))
            } else if (id === 'reconnect' || id === 'remove') act(row.config.id,id)
          }} /></div></td>
    </tr>
    {hasNotice ? <tr><td colSpan={6}>{error && panel !== 'edit' && <p role="alert">{error}</p>}
      {row.error && <p role="alert">{row.error === 'MCP_BEARER_TOKEN_REQUIRED' ? t('rejectedBearer') : row.error === 'MCP_BEARER_FORBIDDEN' ? t('forbiddenBearer') : row.error === 'MCP_TOOL_CATALOG_STALE' ? t('catalogStale') : <>{t('failed')} ({row.error})</>}</p>}
      {manualUrl && <ManualInput key={manualUrl} id={row.config.id} t={t} invoke={invoke} />}
</td></tr> : null}
    {((panel === 'skills' && available) || panel === 'edit') && <tr><td colSpan={6}>
      {panel === 'edit' ? editor : <SkillList key={row.config.url} {...{row,invoke,t,busy,run}} />}
    </td></tr>}
  </tbody>
}
export const inject = ['slots', 'locale', 'remote']
export async function apply(ctx: Context): Promise<void> {
  const dispose = await ctx.remote.$mount(remoteInfo)
  ctx.effect(() => dispose, 'mcp-oauth: client remote mount')
  ctx.effect(() => ctx.locale.register('mcp.oauth', { en, zh }), 'mcp-oauth: dictionaries')
  ctx.inject(['remote.mcpOAuth', 'slots', 'locale'], consumer => {
  const t = consumer.locale.bind('mcp.oauth')
  const invoke: Invoke = async (name, input, signal) => {
    const method = remoteInfo.methods[`mcpOAuth/${name}`]!
    const result = await method.invoke(consumer.remote, input, signal)
    if ('ok' in result && result.ok) return result.value
    throw new Error('ok' in result && !result.ok ? result.error.code : 'MCP_OAUTH_REMOTE_FAILED')
  }
  registerPreviews(consumer, invoke)
  consumer.effect(() => consumer.slots.inject('plugins.item', () => consumer.slots.register({ name: 'plugins.item', id: 'mcp-oauth', order: 50, label: () => t('title'), locale: 'mcp.oauth', inject: () => ({ invoke }) }, Card)), 'mcp-oauth: settings page')
  })
}
