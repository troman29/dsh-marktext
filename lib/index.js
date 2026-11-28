/**
 * dsh-marktext — 宿主半边。
 *
 * 职责只有三件：
 *   1. 把 renderer/（muya 构建产物）当静态资源发出去；
 *   2. 用 ctx.fs 提供 open / save / stat —— 全部走版本守卫，绝不盲写；
 *   3. 给每份文档发一个路径 token，让 markdown 里的相对图片按原目录加载。
 *
 * 架构说明见 README.md。渲染器是独立的同源页面（iframe），不依赖 DSH 的 React 环境；
 * 客户端半边只负责“开哪个文件、把内容递给渲染器、把保存请求转给宿主”。
 */

import { createReadStream } from 'node:fs'
import { stat as fsStat } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname, extname, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'dsh-marktext'

export const inject = ['webServer', 'connection', 'fs', 'sandboxPolicy', 'sessions']

const ROUTE_PREFIX = '/dsh-marktext'
const STATIC_PREFIX = `${ROUTE_PREFIX}/renderer/`
const API_PREFIX = `${ROUTE_PREFIX}/api/`

const MAX_DOCUMENT_BYTES = 8 * 1024 * 1024
const MAX_BODY_BYTES = 2 * MAX_DOCUMENT_BYTES
const MAX_DIAGNOSTIC_BYTES = 16 * 1024
const MAX_DIAGNOSTICS = 20
const MAX_ASSET_BYTES = 16 * 1024 * 1024
const MAX_TOKENS = 64

const MARKDOWN_EXTENSIONS = new Set(['.md', '.markdown', '.mdown', '.mkd'])
const IMAGE_TYPES = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.bmp', '.ico'])

const HERE = dirname(fileURLToPath(import.meta.url))
export const PLUGIN_ROOT = normalize(join(HERE, '..'))

export const MIME_BY_EXT = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.eot': 'application/vnd.ms-fontobject',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.pdf': 'application/pdf',
  '.wasm': 'application/wasm',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
}

function mimeOf(filePath) {
  return MIME_BY_EXT[extname(filePath).toLowerCase()] ?? 'application/octet-stream'
}

function sendJson(res, status, value) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(value))
}

function sendText(res, status, text) {
  res.statusCode = status
  res.setHeader('content-type', 'text/plain; charset=utf-8')
  res.end(text)
}

function fail(res, code, message) {
  sendJson(res, 200, { ok: false, error: { code, message } })
}

/** 逐段解码并拒绝 `..`，避免以 URL 编码绕过的目录穿越。 */
export function safeRelativePath(rawPath) {
  let decoded
  try {
    decoded = decodeURIComponent(rawPath)
  } catch {
    return undefined
  }
  if (decoded.includes('\\') || decoded.includes('\0')) {
    return undefined
  }
  const segments = decoded.split('/').filter((segment) => segment.length > 0)
  if (segments.some((segment) => segment === '..' || segment === '.')) return undefined
  return segments.join('/')
}

async function isRegularFile(filePath) {
  try {
    const info = await fsStat(filePath)
    return info.isFile()
  } catch {
    return false
  }
}

function streamFile(res, filePath, size) {
  res.statusCode = 200
  res.setHeader('content-type', mimeOf(filePath))
  if (typeof size === 'number') res.setHeader('content-length', String(size))
  res.setHeader('cache-control', 'no-store')
  if (extname(filePath) === '.html') {
    res.setHeader('content-security-policy', "object-src 'none'; base-uri 'none'; frame-src 'none'; form-action 'none'; frame-ancestors 'self'; script-src 'self'; connect-src 'self'")
  }
  const stream = createReadStream(filePath)
  stream.on('error', () => {
    if (!res.headersSent) sendText(res, 404, 'not found')
    else res.end()
  })
  stream.pipe(res)
}

async function readBody(req, limit) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > limit) {
      const error = new Error('request body too large')
      error.code = 'BODY_TOO_LARGE'
      throw error
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

export function createHost(options) {
  const { fs, connection, sandboxPolicy, sessions } = options
  const log = options.log ?? console
  const pluginRoot = normalize(options.rootDir ?? PLUGIN_ROOT)
  const staticRoot = normalize(join(pluginRoot, 'renderer'))

  const tokens = new Map()
  const diag = []

  function mintToken(document) {
    const token = randomUUID().replace(/-/g, '')
    tokens.set(token, document)
    if (tokens.size > MAX_TOKENS) {
      tokens.delete(tokens.keys().next().value)
    }
    return token
  }

  /**
   * `/renderer/<token>/<rel>`：先当插件静态资源找，找不到再按该 token 的文档目录找。
   * 这样 `![](assets/a.png)` 这类相对图片不用改 markdown 就能加载。
   */
  async function serveAsset(res, rest) {
    const slash = rest.indexOf('/')
    const first = slash === -1 ? rest : rest.slice(0, slash)
    const entry = tokens.get(first)
    const relativeRaw = entry ? (slash === -1 ? '' : rest.slice(slash + 1)) : rest
    const relative = safeRelativePath(relativeRaw === '' ? 'index.html' : relativeRaw)
    if (relative === undefined || relative === '') return sendText(res, 400, 'bad path')

    const pluginFile = normalize(join(staticRoot, relative))
    if (pluginFile.startsWith(staticRoot + sep) && (await isRegularFile(pluginFile))) {
      return streamFile(res, pluginFile)
    }
    if (!entry || !IMAGE_TYPES.has(extname(relative).toLowerCase())) {
      return sendText(res, 404, 'not found')
    }
    return serveDocumentImage(res, { folder: dirname(fs.processPath(entry.target)), relative })
  }

  async function serveDocumentImage(res, { folder, relative }) {
    try {
      const parent = await fs.resolve(folder)
      const image = await fs.resolve(relative, { cwd: folder })
      if (!fs.contains(parent, image) || !IMAGE_TYPES.has(extname(fs.processPath(image)).toLowerCase())) {
        return sendText(res, 404, 'not found')
      }
      const bytes = await fs.readBytes(image, undefined, MAX_ASSET_BYTES)
      res.setHeader('content-type', mimeOf(relative))
      res.end(bytes)
    } catch (error) {
      if (error.code === 'FS_TOO_LARGE') {
        return sendText(res, 413, 'file too large')
      }
      if (['FS_NOT_FOUND', 'FS_NOT_REGULAR_FILE'].includes(error.code)) {
        return sendText(res, 404, 'not found')
      }
      log.warn?.('dsh-marktext: image read failed', error)
      return sendText(res, 500, 'image unavailable')
    }
  }

  async function resolveTarget(payload) {
    if (typeof payload?.path !== 'string' || !MARKDOWN_EXTENSIONS.has(extname(payload.path).toLowerCase())) {
      throw Object.assign(new Error('A Markdown path is required'), { code: 'BAD_REQUEST' })
    }
    const session = typeof payload.sessionId === 'string' ? sessions.get(payload.sessionId) : undefined
    if (payload.sessionId !== undefined && !session) {
      throw Object.assign(new Error('Session is not open'), { code: 'UNKNOWN_SESSION' })
    }
    const policy = sandboxPolicy.resolve({ session })
    const target = await fs.resolve(payload.path, { cwd: policy.workspaceRoot })
    if (!MARKDOWN_EXTENSIONS.has(extname(fs.processPath(target)).toLowerCase())) {
      throw Object.assign(new Error('Target is not a Markdown file'), { code: 'BAD_REQUEST' })
    }
    return { target, session }
  }

  async function documentTarget(payload) {
    const token = payload?.documentToken ?? payload?.cwd
    if (token === undefined) {
      return resolveTarget(payload)
    }
    const document = typeof token === 'string' ? tokens.get(token) : undefined
    if (!document) {
      throw Object.assign(new Error('Reopen the Markdown tab'), { code: 'UNKNOWN_DOCUMENT' })
    }
    const { target, session } = document
    return { target, session, token }
  }

  async function apiOpen(payload) {
    const { target, session, token } = await documentTarget(payload)
    const info = await fs.stat(target)
    if (!info || info.type !== 'file') {
      return { ok: false, error: { code: 'FS_NOT_REGULAR_FILE', message: 'Markdown file is unavailable' } }
    }
    const bytes = await fs.readBytes(target, undefined, MAX_DOCUMENT_BYTES)
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    const documentToken = token ?? mintToken({ target, session })
    return {
      ok: true,
      value: {
        text,
        version: String(info.version ?? ''),
        displayPath: target.displayPath,
        size: info.size,
        documentToken,
        frameSrc: `${STATIC_PREFIX}${documentToken}/index.html`,
      },
    }
  }

  async function apiSave(payload) {
    const { target, session, token } = await documentTarget(payload)
    if (!token || !session || sessions.get(session.id) !== session) {
      throw Object.assign(new Error('An open session is required to save'), { code: 'FS_SANDBOX_DENIED' })
    }
    const policy = sandboxPolicy.resolve({ session })
    if (policy.mode === 'read-only') {
      throw Object.assign(new Error('This session does not allow saving'), { code: 'FS_SANDBOX_DENIED' })
    }
    if (policy.mode === 'workspace-write') {
      const workspace = await fs.resolve(policy.workspaceRoot)
      if (!fs.contains(workspace, target)) {
        throw Object.assign(new Error('The file is outside the session workspace'), { code: 'FS_SANDBOX_DENIED' })
      }
    }
    const { text, baseVersion } = payload
    if (typeof text !== 'string' || typeof baseVersion !== 'string' || !baseVersion) {
      throw Object.assign(new Error('Text and a version are required'), { code: 'BAD_REQUEST' })
    }
    const size = Buffer.byteLength(text)
    if (size > MAX_DOCUMENT_BYTES) {
      return { ok: false, error: { code: 'FS_TOO_LARGE', message: 'Markdown file is too large' } }
    }
    const saved = await fs.writeText(target, text, { kind: 'replaceIfVersion', version: baseVersion }, undefined, policy)
    return { ok: true, value: { version: saved.version, size } }
  }

  async function apiStat(payload) {
    const { target, token } = await documentTarget(payload)
    if (!token) {
      throw Object.assign(new Error('Open the Markdown file first'), { code: 'UNKNOWN_DOCUMENT' })
    }
    const info = await fs.stat(target)
    if (!info) return { ok: true, value: { missing: true } }
    return {
      ok: true,
      value: {
        missing: false,
        version: String(info.version ?? ''),
        size: info.size,
        type: info.type,
        displayPath: target.displayPath,
      },
    }
  }

  async function handleApi(req, res, endpoint) {
    let payload
    try {
      const limit = endpoint === 'diag' ? MAX_DIAGNOSTIC_BYTES : MAX_BODY_BYTES
      const raw = await readBody(req, limit)
      payload = raw.length > 0 ? JSON.parse(raw) : {}
    } catch (cause) {
      if (cause?.code === 'BODY_TOO_LARGE') return fail(res, 'BODY_TOO_LARGE', 'request body too large')
      return fail(res, 'BAD_JSON', 'request body must be JSON')
    }
    try {
      if (endpoint === 'open') return sendJson(res, 200, await apiOpen(payload))
      if (endpoint === 'save') return sendJson(res, 200, await apiSave(payload))
      if (endpoint === 'stat') return sendJson(res, 200, await apiStat(payload))
      if (endpoint === 'diag') {
        diag.unshift({ ...payload, receivedAt: Date.now() })
        diag.length = Math.min(diag.length, MAX_DIAGNOSTICS)
        return sendJson(res, 200, { ok: true })
      }
      return fail(res, 'NOT_FOUND', `unknown endpoint: ${endpoint}`)
    } catch (cause) {
      const code = cause?.code ?? 'INTERNAL'
      if (!['FS_STALE_VERSION', 'FS_SANDBOX_DENIED'].includes(code)) {
        log.warn?.('dsh-marktext: request failed', cause)
      }
      const message = { __proto__: null,
        FS_SANDBOX_DENIED: 'The session file policy denied this change',
        UNKNOWN_DOCUMENT: 'Reopen the Markdown tab',
        UNKNOWN_SESSION: 'Open the session before editing its files',
      }[code] ?? 'Markdown request failed'
      return fail(res, code, message)
    }
  }

  async function handle(req, res) {
    const rejection = connection.requestRejection(req)
    res.setHeader('cache-control', 'no-store')
    res.setHeader('x-content-type-options', 'nosniff')
    if (rejection !== undefined) {
      return sendText(res, rejection, 'request rejected')
    }
    let url
    try {
      url = new URL(req.url ?? '/', `http://${req.headers?.host ?? '127.0.0.1'}`)
    } catch {
      return sendText(res, 400, 'bad request')
    }
    const pathname = url.pathname
    const isRead = req.method === 'GET' || req.method === 'HEAD'

    if (isRead && (pathname === STATIC_PREFIX || pathname === `${ROUTE_PREFIX}/renderer`)) {
      return serveAsset(res, 'index.html')
    }
    if (isRead && pathname.startsWith(STATIC_PREFIX)) {
      return serveAsset(res, pathname.slice(STATIC_PREFIX.length))
    }
    if (isRead && pathname === `${API_PREFIX}diag`) {
      return sendJson(res, 200, { ok: true, value: diag })
    }
    if (req.method === 'POST' && pathname.startsWith(API_PREFIX)) {
      if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
        return sendText(res, 415, 'JSON required')
      }
      return handleApi(req, res, pathname.slice(API_PREFIX.length))
    }
    return sendText(res, 404, 'not found')
  }

  return { handle, close: () => { tokens.clear(); diag.length = 0 }, _internals: { tokens, diag } }
}

/** @param ctx - Host Cordis context carrying webServer + fs. */
export function apply(ctx) {
  const log = ctx.logger ?? console
  ctx.effect(() => {
    const host = createHost({
      fs: ctx.fs,
      connection: ctx.connection,
      sandboxPolicy: ctx.sandboxPolicy,
      sessions: ctx.sessions,
      log,
    })
    const dispose = ctx.webServer.register({ kind: 'prefix', path: ROUTE_PREFIX, handler: host.handle })
    log.info?.('dsh-marktext: routes mounted on %s', ROUTE_PREFIX)
    return () => {
      host.close()
      try {
        dispose?.()
      } catch {
        /* 已释放 */
      }
    }
  }, 'dsh-marktext: routes')
}
