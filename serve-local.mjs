/* Doc Hub · serve-local.mjs
 * 零依赖本地预览服务器：同一套 doc-hub 外壳同时支持本地只读目录挂载与 GitHub 私有仓。
 *
 * 用法示例：
 *   node serve-local.mjs --port 5175 --mount "my-docs=C:\path\to\docs"
 *
 * 安全边界：
 *   - 仅监听 127.0.0.1
 *   - 严格只读，拒绝 .. 路径穿越
 *   - 公开仓库不硬编码任何私人本地路径，完全通过 --mount 参数传入
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const SHELL_ROOT = path.dirname(__filename)

const args = process.argv.slice(2)
let port = 5175
/** @type {Array<{ id: string, label: string, dir: string }>} */
const mounts = []

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--port' && args[i + 1]) {
    port = Number(args[++i]) || 5175
  } else if (args[i] === '--mount' && args[i + 1]) {
    const raw = args[++i]
    const eq = raw.indexOf('=')
    if (eq > 0) {
      const label = raw.slice(0, eq).trim()
      const dir = path.resolve(raw.slice(eq + 1).trim())
      if (label && fs.existsSync(dir) && fs.statSync(dir).isDirectory()) {
        const id = 'local_' + crypto.createHash('sha1').update(dir.toLowerCase()).digest('hex').slice(0, 8)
        mounts.push({ id, label, dir })
      } else {
        console.warn('[warn] 挂载目录不存在或无效:', raw)
      }
    }
  }
}

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.md': 'text/markdown; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg'
}

const IGNORE_DIRS = new Set(['node_modules', '.git', '_archive', 'cache', 'dist'])

function walkTree(rootDir, curRel, out) {
  const fullDir = curRel ? path.join(rootDir, curRel) : rootDir
  let entries = []
  try {
    entries = fs.readdirSync(fullDir, { withFileTypes: true })
  } catch {
    return
  }
  for (const ent of entries) {
    if (ent.name === '.DS_Store' || ent.name === 'Thumbs.db') continue
    if (ent.name.endsWith('~') && !/^(?:docs|documentation)~$/i.test(ent.name)) continue
    if (ent.isDirectory()) {
      if (IGNORE_DIRS.has(ent.name)) continue
      if (ent.name.startsWith('.') && ent.name !== '.vitepress') continue
      if (curRel.endsWith('.vitepress') && (ent.name === 'cache' || ent.name === 'dist')) continue
      const nextRel = curRel ? `${curRel}/${ent.name}` : ent.name
      walkTree(rootDir, nextRel, out)
    } else if (ent.isFile()) {
      if (ent.name.startsWith('.')) continue
      const relPath = (curRel ? `${curRel}/${ent.name}` : ent.name).replace(/\\/g, '/')
      if (!/\.(md|mts|ts|mjs|js|vue|css|json|mp3|wav|m4a|ogg|png|jpg|jpeg|webp|svg)$/i.test(ent.name)) continue
      const fullPath = path.join(rootDir, relPath)
      let stat
      try { stat = fs.statSync(fullPath) } catch { continue }
      const sha = crypto.createHash('sha1').update(`${relPath}:${stat.size}:${stat.mtimeMs}`).digest('hex')
      out.push({ path: relPath, type: 'blob', sha, size: stat.size })
    }
  }
}

function resolveSafePath(rootDir, relPath) {
  const cleaned = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '')
  const resolved = path.resolve(rootDir, cleaned)
  const normRoot = path.resolve(rootDir) + path.sep
  if (!resolved.startsWith(normRoot)) return null
  return resolved
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  })
  res.end(JSON.stringify(data))
}

const server = http.createServer((req, res) => {
  const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${port}`)
  const pathname = decodeURIComponent(reqUrl.pathname)

  // Local read-only API for doc-hub
  if (pathname === '/api/local/roots') {
    return sendJson(res, 200, {
      ok: true,
      roots: mounts.map(m => ({ id: m.id, label: m.label }))
    })
  }

  if (pathname === '/api/local/tree') {
    const rootId = reqUrl.searchParams.get('root') || ''
    const mount = mounts.find(m => m.id === rootId)
    if (!mount) return sendJson(res, 404, { error: 'Unknown local root' })
    const tree = []
    walkTree(mount.dir, '', tree)
    return sendJson(res, 200, { ok: true, tree })
  }

  if (pathname === '/api/local/file') {
    const rootId = reqUrl.searchParams.get('root') || ''
    const relPath = reqUrl.searchParams.get('path') || ''
    const mount = mounts.find(m => m.id === rootId)
    if (!mount) return sendJson(res, 404, { error: 'Unknown local root' })
    const safePath = resolveSafePath(mount.dir, relPath)
    if (!safePath || !fs.existsSync(safePath) || !fs.statSync(safePath).isFile()) {
      return sendJson(res, 404, { error: 'File not found' })
    }
    const ext = path.extname(safePath).toLowerCase()
    res.writeHead(200, {
      'Content-Type': MIME_MAP[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store'
    })
    fs.createReadStream(safePath).pipe(res)
    return
  }

  // Static shell files
  let filePath = path.join(SHELL_ROOT, pathname === '/' ? 'index.html' : pathname)
  if (!filePath.startsWith(SHELL_ROOT + path.sep) && filePath !== path.join(SHELL_ROOT, 'index.html')) {
    res.writeHead(403)
    return res.end('Forbidden')
  }
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(SHELL_ROOT, 'index.html')
  }
  const ext = path.extname(filePath).toLowerCase()
  res.writeHead(200, {
    'Content-Type': MIME_MAP[ext] || 'application/octet-stream',
    'Cache-Control': 'no-store'
  })
  fs.createReadStream(filePath).pipe(res)
})

server.listen(port, '127.0.0.1', () => {
  console.log(`Doc Hub local server listening at http://127.0.0.1:${port}/`)
  if (mounts.length) {
    console.log('Mounted local roots:')
    for (const m of mounts) {
      console.log(`  - ${m.label} (${m.id}) -> ${m.dir}`)
    }
  } else {
    console.log('No local roots mounted (pass --mount "name=C:\\path\\to\\docs")')
  }
})
