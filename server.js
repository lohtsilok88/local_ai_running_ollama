// LocalAI prototype – Express backend
// ----------------------------------
// This server exposes a small REST API that talks to the Ollama
// language‑model server (gpt‑oss:20b).  It also provides endpoints
// for file uploads, file generation, chat persistence and a tiny
// chat listing API.
//
// All data lives under the `storage` directory, which is created
// automatically at runtime.

import express from 'express'
import ollama from 'ollama'
import fs from 'fs'
import path from 'path'
import multer from 'multer'

const app = express()
const PORT = 3001
// -------------------------------------------------------------------
const BASE_DIR = process.cwd()
const STORAGE_DIR = path.join(BASE_DIR, 'storage')
const UPLOADS_DIR = path.join(STORAGE_DIR, 'uploads')
const GENERATED_DIR = path.join(STORAGE_DIR, 'generated')
const CHATS_DIR = path.join(STORAGE_DIR, 'chats')

// Ensure required directories exist
;[STORAGE_DIR, UPLOADS_DIR, GENERATED_DIR, CHATS_DIR].forEach((dir) => {
  fs.mkdirSync(dir, { recursive: true })
})

// -------------------------------------------------------------------
// Multer configuration for file uploads
// Multer configuration – allow only specific file types and limit size
const allowedExtensions = new Set([
  '.txt',
  '.md',
  '.pdf',
  '.docx',
  '.py',
  '.js',
  '.html',
  '.css',
  '.json',
  '.csv',
])

const upload = multer({
  dest: UPLOADS_DIR,
  limits: {
    fileSize: 5 * 1024 * 1024, // 5 MB max per file
  },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase()
    if (!allowedExtensions.has(ext)) {
      return cb(new Error('File type not allowed'))
    }
    cb(null, true)
  },
})

// -------------------------------------------------------------------
// Express middle‑wares
app.use(express.json())
app.use(express.urlencoded({ extended: true }))
app.use(express.static('public'))
app.use('/uploads', express.static(UPLOADS_DIR))
app.use('/generated', express.static(GENERATED_DIR))

// -------------------------------------------------------------------
// API: /api/chat – forwards a conversation to Ollama and returns the
// response.  The request body must contain a `messages` array.
app.post('/api/chat', async (req, res) => {
  try {
    const response = await ollama.chat({
      model: 'gpt-oss:20b',
      messages: req.body.messages,
    })
    res.json({ message: response.message.content })
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Could not connect to Ollama.' })
  }
})

// -------------------------------------------------------------------
// API: /api/upload-file – accepts a single file under the field name
// `file`.  The file is stored in `storage/uploads`.
app.post('/api/upload-file', upload.single('file'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No file uploaded' })
  }
  const tempPath = req.file.path
  const originalName = req.file.originalname
  const targetPath = path.join(UPLOADS_DIR, originalName)
  // Move file from temp to final destination (keeping original name)
  fs.rename(tempPath, targetPath, (err) => {
    if (err) {
      return res.status(500).json({ error: 'File processing error' })
    }
    res.json({ filename: originalName, path: targetPath })
  })
})

// -------------------------------------------------------------------
// API: /api/upload – accepts multiple files under field name `files`.
app.post('/api/upload', upload.array('files', 10), (req, res) => {
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ error: 'No files uploaded' })
    }
    const results = []
    req.files.forEach((file) => {
      const tempPath = file.path
      const originalName = path.basename(file.originalname)
      const uniqueName = `${Date.now()}-${originalName}`
      const targetPath = path.join(UPLOADS_DIR, uniqueName)
      // Move the temp file to the final destination
      fs.renameSync(tempPath, targetPath)
      results.push({ originalName, storedName: uniqueName, path: targetPath })
    })
    res.json({ files: results })
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Upload failed' })
  }
})

// -------------------------------------------------------------------
// API: /api/generate-file – asks Ollama to generate content and
// writes it to `storage/generated`.
app.post('/api/generate-file', async (req, res) => {
  const { prompt, filename } = req.body
  if (!prompt || !filename) {
    return res.status(400).json({ error: 'prompt and filename required' })
  }
  try {
    const response = await ollama.chat({
      model: 'gpt-oss:20b',
      messages: [{ role: 'user', content: prompt }],
    })
    const content = response.message.content
    const filePath = path.join(GENERATED_DIR, filename)
    // Overwrite confirmation – for now we simply overwrite.
    fs.writeFileSync(filePath, content, 'utf8')
    res.json({ filename, path: filePath, content })
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'AI generation failed' })
  }
})

// -------------------------------------------------------------------
// API: /api/save-chat – persists a conversation to `storage/chats`.
app.post('/api/save-chat', (req, res) => {
  const { title, messages } = req.body
  if (!title || !messages) {
    return res.status(400).json({ error: 'title and messages required' })
  }
  const timestamp = Date.now()
  const safeTitle = title.replace(/[^a-z0-9_-]/gi, '_')
  const filename = `${timestamp}-${safeTitle}.json`
  const filePath = path.join(CHATS_DIR, filename)
  const data = { title, messages, timestamp }
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8')
  res.json({ filename, path: filePath })
})

// -------------------------------------------------------------------
// API: /api/import-chat – upload a JSON chat file and store it.
app.post('/api/import-chat', upload.single('chatfile'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No chat file uploaded' })
  }
  const tempPath = req.file.path
  const originalName = req.file.originalname
  const targetPath = path.join(CHATS_DIR, originalName)
  fs.rename(tempPath, targetPath, (err) => {
    if (err) {
      return res.status(500).json({ error: 'Chat import error' })
    }
    res.json({ filename: originalName, path: targetPath })
  })
})

// -------------------------------------------------------------------
// API: /api/chats – list all saved chats
app.get('/api/chats', (req, res) => {
  const files = fs.readdirSync(CHATS_DIR).filter((f) => f.endsWith('.json'))
  const chats = files.map((f) => {
    const data = JSON.parse(fs.readFileSync(path.join(CHATS_DIR, f), 'utf8'))
    return { filename: f, title: data.title, timestamp: data.timestamp }
  })
  res.json(chats)
})

// API: /api/files – list all uploaded files
app.get('/api/files', (req, res) => {
  const files = fs.readdirSync(UPLOADS_DIR)
  const fileInfos = files.map((f) => {
    const filePath = path.join(UPLOADS_DIR, f)
    const stats = fs.statSync(filePath)
    return {
      filename: f,
      size: stats.size,
      mtime: stats.mtime,
    }
  })
  res.json(fileInfos)
})

// API: /api/chats/:filename – retrieve a single chat file
app.get('/api/chats/:filename', (req, res) => {
  const filePath = path.join(CHATS_DIR, req.params.filename)
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'Chat not found' })
  }
  const data = JSON.parse(fs.readFileSync(filePath, 'utf8'))
  res.json(data)
})

// -------------------------------------------------------------------
// Start the server
app.listen(PORT, '0.0.0.0', () => {
  console.log(`LocalAI server listening on 0.0.0.0:${PORT}`)
  console.log('Network:  http://192.168.1.54:3001')
})
