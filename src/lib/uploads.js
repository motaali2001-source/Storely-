// Image uploads (stored on disk under UPLOAD_DIR/<storeId>/). Only raster images are accepted.
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const config = require('../config');
const { randomToken } = require('./crypto');

const EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' };

const storage = multer.diskStorage({
  destination(req, file, cb) {
    const dir = path.join(config.uploadDir, String(req.store.id));
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename(req, file, cb) {
    cb(null, `${Date.now().toString(36)}-${randomToken(6)}${EXT[file.mimetype]}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: 12 },
  fileFilter: (req, file, cb) => cb(null, !!EXT[file.mimetype]),
});

const publicUrl = (req, file) => `/uploads/${req.store.id}/${file.filename}`;

module.exports = { upload, publicUrl };
