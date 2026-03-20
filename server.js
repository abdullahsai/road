const express = require('express');
const bodyParser = require('body-parser');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 80;
const API_KEY = process.env.API_KEY;
// Contractor sync configuration: set CONTRACTOR_BASE_URL to enable notifications; toggle with CONTRACTOR_NOTIFICATIONS_ENABLED=true/false.
const CONTRACTOR_BASE_URL = process.env.CONTRACTOR_BASE_URL || '';
const CONTRACTOR_SOURCE_NAME = process.env.CONTRACTOR_SOURCE_NAME || 'road-app';
const CONTRACTOR_NOTIFICATIONS_ENABLED =
  String(process.env.CONTRACTOR_NOTIFICATIONS_ENABLED || 'true').toLowerCase() !== 'false';
const CONTRACTOR_AUTH_HEADER = process.env.CONTRACTOR_AUTH_HEADER || '';

const upload = multer();

// directories for database and uploaded files
const dbDir = path.join(__dirname, 'data');
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}
const filesDir = path.join(dbDir, 'reports');
if (!fs.existsSync(filesDir)) {
  fs.mkdirSync(filesDir, { recursive: true });
}
const genericFilesDir = path.join(dbDir, 'generic');
if (!fs.existsSync(genericFilesDir)) {
  fs.mkdirSync(genericFilesDir, { recursive: true });
}
const visitFilesDir = path.join(dbDir, 'visit-reports');
if (!fs.existsSync(visitFilesDir)) {
  fs.mkdirSync(visitFilesDir, { recursive: true });
}

// Schema helpers for generic damages
const GENERIC_TABLE_SQL = `CREATE TABLE IF NOT EXISTS generic_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  street TEXT,
  damage_date TEXT,
  coordinates TEXT,
  notes TEXT,
  damage_type TEXT,
  damage_details TEXT,
  stable_id TEXT UNIQUE,
  status TEXT DEFAULT 'open',
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  fixed_at TIMESTAMP,
  fix_notes TEXT,
  fix_photos TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)`;
const GENERIC_SHARE_QUEUE_SQL = `CREATE TABLE IF NOT EXISTS generic_share_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  generic_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  attempt_count INTEGER NOT NULL DEFAULT 0,
  last_attempt_at TIMESTAMP,
  queued_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  processed_at TIMESTAMP,
  error TEXT,
  UNIQUE(generic_id),
  FOREIGN KEY(generic_id) REFERENCES generic_reports(id) ON DELETE CASCADE
)`;
const REQUIRED_GENERIC_COLUMNS = new Set([
  'id',
  'street',
  'damage_date',
  'coordinates',
  'notes',
  'damage_type',
  'damage_details',
  'stable_id',
  'status',
  'updated_at',
  'fixed_at',
  'fix_notes',
  'fix_photos',
  'created_at',
]);

app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/files', express.static(filesDir));
app.use('/generic-files', express.static(genericFilesDir));
app.use('/visit-files', express.static(visitFilesDir));

// Utility to safely parse arrays stored as JSON strings
function safeParseArray(val) {
  try {
    const parsed = JSON.parse(val);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function generateStableId() {
  if (crypto.randomUUID) {
    return `gen-${crypto.randomUUID()}`;
  }
  return `gen-${crypto.randomBytes(16).toString('hex')}`;
}

function safeJsonParseObject(val) {
  try {
    const parsed = JSON.parse(val);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function ensureVisitReportDir(reportId) {
  const dir = path.join(visitFilesDir, String(reportId));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function mapVisitSignatureRow(row) {
  return {
    role: row.role,
    signer_name: row.signer_name || '',
    signed_at: row.signed_at || '',
    image_url: row.image_path ? `/visit-files/${row.report_id}/${row.image_path}` : '',
  };
}

function normalizeVisitSiteChecks(rawChecks = []) {
  const defaultChecks = [
    'اكتمال الطاقم الفني في الموقع',
    'عدد المعدات في الموقع',
    'تنفيذ ملاحظات الزيارة الميدانية السابقة',
    'منهجية تنفيذ الأعمال',
    'اتباع تعليمات الأمن والسلامة',
    'طريقة التخلص من مخلفات البناء',
    'صرف المستحقات المالية للمقاولين من الباطن',
    'الالتزام بتنفيذ أوامر العمل حسب المدة المحددة',
  ];
  return defaultChecks.map((label, index) => {
    const incoming = Array.isArray(rawChecks)
      ? rawChecks.find(item => item && String(item.label || '').trim() === label)
      : null;
    return {
      sort_order: index,
      label,
      result: ['yes', 'no', 'partial'].includes(incoming && incoming.result) ? incoming.result : '',
      notes: incoming && incoming.notes ? String(incoming.notes) : '',
    };
  });
}

function fetchVisitReportById(reportId, cb) {
  const reportQuery = `
    SELECT id, contractor, project_name, visit_date, general_notes, recommendations, created_at, updated_at
    FROM visit_reports
    WHERE id = ?
  `;
  db.get(reportQuery, [reportId], (err, reportRow) => {
    if (err) return cb(err);
    if (!reportRow) return cb(null, null);
    db.all(
      `SELECT attendee_name, job_title, attendance_status, sort_order
       FROM visit_attendees
       WHERE report_id = ?
       ORDER BY sort_order ASC, id ASC`,
      [reportId],
      (err2, attendeeRows = []) => {
        if (err2) return cb(err2);
        db.all(
          `SELECT label, result, notes, sort_order
           FROM visit_site_checks
           WHERE report_id = ?
           ORDER BY sort_order ASC, id ASC`,
          [reportId],
          (err3, checkRows = []) => {
            if (err3) return cb(err3);
            db.all(
              `SELECT work_description, work_order_date, work_duration, execution_status, quality_status, notes, sort_order
               FROM visit_work_items
               WHERE report_id = ?
               ORDER BY sort_order ASC, id ASC`,
              [reportId],
              (err4, workRows = []) => {
                if (err4) return cb(err4);
                db.all(
                  `SELECT report_id, role, signer_name, signed_at, image_path
                   FROM visit_signatures
                   WHERE report_id = ?
                   ORDER BY id ASC`,
                  [reportId],
                  (err5, signatureRows = []) => {
                    if (err5) return cb(err5);
                    cb(null, {
                      ...reportRow,
                      attendees: attendeeRows.map(row => ({
                        attendee_name: row.attendee_name || '',
                        job_title: row.job_title || '',
                        attendance_status: row.attendance_status || '',
                        sort_order: row.sort_order || 0,
                      })),
                      site_checks: normalizeVisitSiteChecks(checkRows),
                      work_items: workRows.map(row => ({
                        work_description: row.work_description || '',
                        work_order_date: row.work_order_date || '',
                        work_duration: row.work_duration || '',
                        execution_status: row.execution_status || '',
                        quality_status: row.quality_status || '',
                        notes: row.notes || '',
                        sort_order: row.sort_order || 0,
                      })),
                      signatures: signatureRows.map(mapVisitSignatureRow),
                    });
                  }
                );
              }
            );
          }
        );
      }
    );
  });
}

function formatGenericRow(row, includePhotos = false) {
  const mapped = {
    ...row,
    damage_details: row.damage_details ? safeParseArray(row.damage_details) : [],
    fix_photos: row.fix_photos ? safeParseArray(row.fix_photos) : [],
  };
  if (includePhotos) {
    const photos = listGenericPhotos(row.id);
    mapped.photos = photos.mainPhotos;
    mapped.fix_photos_urls = photos.fixPhotos;
  }
  return mapped;
}

function listGenericPhotos(entryId) {
  const baseDir = path.join(genericFilesDir, String(entryId));
  const mainPhotos = [];
  const fixPhotos = [];
  if (fs.existsSync(baseDir)) {
    for (const f of fs.readdirSync(baseDir)) {
      const full = path.join(baseDir, f);
      let stat;
      try {
        stat = fs.statSync(full);
      } catch {
        continue;
      }
      if (stat.isDirectory()) {
        if (f === 'fix') {
          const inner = fs
            .readdirSync(full)
            .filter(name => /\.(jpe?g|png)$/i.test(name))
            .map(name => `/generic-files/${entryId}/fix/${name}`);
          fixPhotos.push(...inner);
        }
        continue;
      }
      if (/\.(jpe?g|png)$/i.test(f)) {
        mainPhotos.push(`/generic-files/${entryId}/${f}`);
      }
    }
  }
  return { mainPhotos, fixPhotos };
}

function tableExists(tableName, cb) {
  db.get(
    "SELECT name FROM sqlite_master WHERE type='table' AND name = ?",
    [tableName],
    (err, row) => {
      if (err) return cb && cb(err, false);
      cb && cb(null, !!row);
    }
  );
}

function findLatestGenericBackup(cb) {
  db.get(
    "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'generic_reports_backup_%' ORDER BY name DESC LIMIT 1",
    (err, row) => {
      if (err) return cb && cb(err, null);
      cb && cb(null, row ? row.name : null);
    }
  );
}

function loadGenericRowsForMigration(cb) {
  db.all('SELECT * FROM generic_reports', (err, rows) => {
    if (!err) {
      return cb && cb(null, rows || []);
    }
    // If generic_reports cannot be read (e.g., mid-migration), try a leftover backup table.
    findLatestGenericBackup((err2, backupName) => {
      if (err2) {
        console.error('Failed to look up generic_reports backup', err2);
        return cb && cb(err2);
      }
      if (!backupName) {
        console.warn('No generic_reports backup table found; skipping backup restore');
        return cb && cb(null, []);
      }
      tableExists(backupName, (err3, exists) => {
        if (err3) {
          console.error('Failed to check generic_reports backup existence', err3);
          return cb && cb(err3);
        }
        if (!exists) {
          console.warn(`Backup table ${backupName} missing; assuming migration already applied`);
          return cb && cb(null, []);
        }
        db.all(`SELECT * FROM "${backupName}"`, (err4, backupRows = []) => {
          if (err4) {
            console.error('Failed to read backup generic_reports table', backupName, err4);
            return cb && cb(err4);
          }
          cb && cb(null, backupRows || []);
        });
      });
    });
  });
}

function ensureGenericShareQueueSchema(cb) {
  // Ensure the share queue table exists and references generic_reports (not any backup table).
  tableExists('generic_share_queue', (err, exists) => {
    if (err) return cb && cb(err);
    const recreateQueue = existingRows => {
      db.serialize(() => {
        db.run('DROP TABLE IF EXISTS generic_share_queue', err2 => {
          if (err2) {
            console.error('Failed to drop stale generic_share_queue', err2);
            return cb && cb(err2);
          }
          db.run(GENERIC_SHARE_QUEUE_SQL, err3 => {
            if (err3) {
              console.error('Failed to recreate generic_share_queue', err3);
              return cb && cb(err3);
            }
            if (!existingRows || existingRows.length === 0) {
              return cb && cb(null);
            }
            const stmt = db.prepare(
              `INSERT OR REPLACE INTO generic_share_queue
                (id, generic_id, status, attempt_count, last_attempt_at, queued_at, processed_at, error)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
            );
            existingRows.forEach(row => {
              stmt.run(
                [
                  row.id || null,
                  row.generic_id,
                  row.status || 'pending',
                  row.attempt_count || 0,
                  row.last_attempt_at || null,
                  row.queued_at || null,
                  row.processed_at || null,
                  row.error || null,
                ],
                err5 => {
                  if (err5) {
                    console.warn(
                      `Skipped restoring share queue row for generic ${row.generic_id} due to constraint`,
                      err5
                    );
                  }
                }
              );
            });
            stmt.finalize(err4 => cb && cb(err4 || null));
          });
        });
      });
    };

    if (!exists) {
      db.run(GENERIC_SHARE_QUEUE_SQL, err2 => {
        if (err2) console.error('Failed to create generic_share_queue', err2);
        cb && cb(err2 || null);
      });
      return;
    }
    db.all('PRAGMA foreign_key_list(generic_share_queue)', (err2, fkRows = []) => {
      if (err2) {
        console.error('Failed to inspect generic_share_queue foreign keys', err2);
        return cb && cb(err2);
      }
      const referencesGenericReports = fkRows.some(r => r.table === 'generic_reports');
      if (referencesGenericReports) {
        return cb && cb(null);
      }
      db.all('SELECT * FROM generic_share_queue', (err3, rows = []) => {
        if (err3) {
          console.error('Failed to read existing share queue rows', err3);
          return cb && cb(err3);
        }
        recreateQueue(rows);
      });
    });
  });
}

function ensureGenericTableExists(cb) {
  db.run(GENERIC_TABLE_SQL, err => {
    if (err) {
      console.error('Failed to ensure generic_reports table exists', err);
      return cb && cb(err);
    }
    cb && cb(null);
  });
}

function rebuildGenericTable(existingRows, cb) {
  const backupName = `generic_reports_backup_${Date.now()}`;
  db.serialize(() => {
    db.run(`ALTER TABLE generic_reports RENAME TO "${backupName}"`, err => {
      if (err) {
        console.error('Failed to rename generic_reports for rebuild', err);
        return cb && cb(err);
      }
      db.run(GENERIC_TABLE_SQL, err2 => {
        if (err2) {
          console.error('Failed to recreate generic_reports', err2);
          return cb && cb(err2);
        }
        const stmt = db.prepare(
          `INSERT OR IGNORE INTO generic_reports
            (id, street, damage_date, coordinates, notes, damage_type, damage_details, stable_id, status, updated_at, fixed_at, fix_notes, fix_photos, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, 'open'), COALESCE(?, CURRENT_TIMESTAMP), ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP))`
        );
        existingRows.forEach(row => {
          const stableId = row.stable_id || generateStableId();
          stmt.run([
            row.id || null,
            row.street || '',
            row.damage_date || '',
            row.coordinates || '',
            row.notes || '',
            row.damage_type || '',
            row.damage_details || '',
            stableId,
            row.status || 'open',
            row.updated_at || row.created_at || null,
            row.fixed_at || null,
            row.fix_notes || null,
            row.fix_photos || null,
            row.created_at || row.updated_at || null,
          ]);
        });
        stmt.finalize(err3 => {
          if (err3) {
            console.error('Failed to backfill generic_reports after rebuild', err3);
            return cb && cb(err3);
          }
          db.run(`DROP TABLE IF EXISTS "${backupName}"`, () => cb && cb(null));
        });
      });
    });
  });
}

function ensureGenericTableUpToDate(cb) {
  ensureGenericTableExists(err => {
    if (err) return cb && cb(err);
    db.all('PRAGMA table_info(generic_reports)', (err2, rows) => {
      if (err2) {
        console.error('Failed to inspect generic_reports schema', err2);
        return cb && cb(err2);
      }
      const colNames = new Set(rows.map(r => r.name));
      const missing = Array.from(REQUIRED_GENERIC_COLUMNS).filter(c => !colNames.has(c));
      if (missing.length === 0) {
        db.serialize(() => {
          db.run(
            `UPDATE generic_reports
                SET created_at = COALESCE(created_at, updated_at, CURRENT_TIMESTAMP)
              WHERE created_at IS NULL`,
            () => {}
          );
          db.run(
            `UPDATE generic_reports
                SET updated_at = COALESCE(updated_at, created_at, CURRENT_TIMESTAMP),
                    status = COALESCE(status, 'open')
              WHERE updated_at IS NULL OR status IS NULL`,
            () => {}
          );
        });
        return cb && cb(null);
      }
      // Rebuild the table when SQLite cannot ALTER with UNIQUE/defaults
      loadGenericRowsForMigration((err3, existingRows = []) => {
        if (err3) return cb && cb(err3);
        rebuildGenericTable(existingRows, cb);
      });
    });
  });
}

function ensureGenericSchemaThen(action) {
  ensureGenericTableUpToDate(err => {
    if (err) return action && action(err);
    ensureGenericShareQueueSchema(action);
  });
}

function getGenericByExternalId(externalId, columns, cb) {
  const selectCols =
    columns ||
    `id, stable_id, street, damage_date, coordinates, notes, damage_type, damage_details,
     status, fixed_at, fix_notes, fix_photos, created_at, updated_at`;
  db.get(
    `SELECT ${selectCols}
       FROM generic_reports
      WHERE stable_id = ?`,
    [externalId],
    (err, row) => cb && cb(err, row)
  );
}

async function notifyContractorGenericDamage(stableId, action = 'updated') {
  // The contractor app expects external_id to match our stable damage identifier.
  if (!stableId || !CONTRACTOR_BASE_URL || !CONTRACTOR_NOTIFICATIONS_ENABLED) {
    return false;
  }
  if (typeof fetch !== 'function') {
    console.error('Contractor notify skipped: fetch API not available in this runtime');
    return false;
  }
  const url = `${CONTRACTOR_BASE_URL.replace(/\/$/, '')}/api/webhooks/${CONTRACTOR_SOURCE_NAME}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (CONTRACTOR_AUTH_HEADER) {
      headers.Authorization = CONTRACTOR_AUTH_HEADER;
    }
    const resp = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        external_id: stableId,
        source: CONTRACTOR_SOURCE_NAME,
        action,
        sent_at: new Date().toISOString(),
      }),
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (!resp.ok) {
      console.error(`Contractor notify failed for ${stableId}: ${resp.status} ${resp.statusText}`);
      return false;
    }
    return true;
  } catch (err) {
    clearTimeout(timeout);
    console.error(`Contractor notify error for ${stableId}`, err);
    return false;
  }
}

function listGenericStableIds() {
  return new Promise((resolve, reject) => {
    db.all(
      'SELECT id, stable_id FROM generic_reports WHERE stable_id IS NOT NULL AND stable_id != ""',
      (err, rows = []) => {
        if (err) return reject(err);
        resolve(rows);
      }
    );
  });
}

async function fetchContractorDamageIds() {
  if (!CONTRACTOR_BASE_URL) {
    throw new Error('Contractor base URL is not configured');
  }
  if (typeof fetch !== 'function') {
    throw new Error('Fetch API not available in this runtime');
  }
  const cleanBase = CONTRACTOR_BASE_URL.replace(/\/+$/, '');
  const url = `${cleanBase}/api/damages/ids?source=${encodeURIComponent(CONTRACTOR_SOURCE_NAME)}`;
  const headers = {};
  if (CONTRACTOR_AUTH_HEADER) {
    headers.Authorization = CONTRACTOR_AUTH_HEADER;
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  const resp = await fetch(url, { headers, signal: controller.signal });
  clearTimeout(timeout);
  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    throw new Error(
      `Contractor id fetch failed (${resp.status} ${resp.statusText})${text ? `: ${text}` : ''}`
    );
  }
  const data = await resp.json();
  const ids = [];
  const fromItems = Array.isArray(data.items) ? data.items : [];
  fromItems.forEach(entry => {
    const val = entry && (entry.external_id || entry.stable_id || entry.id);
    if (val) ids.push(String(val));
  });
  if (Array.isArray(data.ids)) {
    data.ids.forEach(id => {
      if (id) ids.push(String(id));
    });
  }
  const uniqueIds = Array.from(new Set(ids));
  return { ids: uniqueIds, remoteTotal: data.total || uniqueIds.length };
}

async function resyncContractorDamages() {
  const localDamages = await listGenericStableIds();
  const { ids: remoteIds, remoteTotal } = await fetchContractorDamageIds();
  const remoteSet = new Set(remoteIds);
  const missing = localDamages.filter(row => row.stable_id && !remoteSet.has(row.stable_id));
  const summary = {
    ok: true,
    totalLocal: localDamages.length,
    totalDamagesChecked: localDamages.length,
    contractorKnown: remoteSet.size,
    contractorReportedTotal: remoteTotal,
    missingCount: missing.length,
    missingDamages: missing.length,
    resent: 0,
    resentCount: 0,
    failed: [],
  };

  for (const entry of missing) {
    try {
      const ok = await notifyContractorGenericDamage(entry.stable_id, 'resync');
      if (ok) {
        summary.resent += 1;
        console.log(`Resync sent for ${entry.stable_id}`);
      } else {
        console.warn(`Resync webhook rejected for ${entry.stable_id}`);
        summary.failed.push({
          stable_id: entry.stable_id,
          error: 'Contractor webhook was rejected',
        });
      }
    } catch (err) {
      console.error(`Resync webhook failed for ${entry.stable_id}`, err);
      summary.failed.push({
        stable_id: entry.stable_id,
        error: err ? String(err.message || err) : 'Unknown error',
      });
    }
  }

  summary.resentCount = summary.resent;
  summary.failedCount = summary.failed.length;
  return summary;
}

async function deleteContractorDamage(stableId) {
  if (!CONTRACTOR_BASE_URL) {
    return { attempted: false, ok: true, skipped: 'Contractor base URL not configured' };
  }
  if (typeof fetch !== 'function') {
    return { attempted: false, ok: false, skipped: 'Fetch API not available' };
  }
  const cleanBase = CONTRACTOR_BASE_URL.replace(/\/+$/, '');
  const url = `${cleanBase}/api/damages/by-external/${encodeURIComponent(
    stableId
  )}?source=${encodeURIComponent(CONTRACTOR_SOURCE_NAME)}`;
  const headers = {};
  if (CONTRACTOR_AUTH_HEADER) {
    headers.Authorization = CONTRACTOR_AUTH_HEADER;
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const resp = await fetch(url, { method: 'DELETE', headers, signal: controller.signal });
    clearTimeout(timeout);
    if (!resp.ok) {
      const text = await resp.text().catch(() => '');
      return {
        attempted: true,
        ok: false,
        error: `Contractor delete failed (${resp.status} ${resp.statusText})${text ? `: ${text}` : ''}`,
      };
    }
    const data = await resp.json().catch(() => ({}));
    return { attempted: true, ok: true, deleted: data.deleted !== false };
  } catch (err) {
    clearTimeout(timeout);
    return { attempted: true, ok: false, error: err ? err.message || String(err) : 'Unknown error' };
  }
}
// Serve report page
app.get('/report', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'report.html'));
});

// Serve archive page showing all stored reports
app.get('/doc', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'doc.html'));
});

app.get('/visit-report', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'visit-report.html'));
});

app.get('/visit-reports', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'visit-reports.html'));
});

// Serve general damage page
app.get('/generic', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'generic.html'));
});

// Serve damage follow-up page
app.get('/follow', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'follow.html'));
});

// Serve settings page
app.get('/settings', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'settings.html'));
});

// Serve damage list/export page
app.get('/list', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'list.html'));
});

// Serve quantities table page
app.get('/table', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'table.html'));
});

// Serve admin page for bulk item upload
app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

// Initialize SQLite database in ./data/data.db
const dbPath = path.join(dbDir, 'data.db');
const db = new sqlite3.Database(dbPath, err => {
  if (err) {
    console.error('Error opening database', err.message);
    return;
  }

  // Ensure sequential execution of setup queries to avoid race conditions
  db.serialize(() => {
    db.run('PRAGMA foreign_keys = ON');
    db.run(
      `CREATE TABLE IF NOT EXISTS items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        category TEXT NOT NULL,
        description TEXT NOT NULL,
        unit TEXT NOT NULL,
        cost REAL NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`
    );

    db.run(
      `CREATE TABLE IF NOT EXISTS reports (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        supervisor TEXT,
        police_report TEXT,
        street TEXT,
        state TEXT,
        location TEXT,
        coordinates TEXT,
        notes TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`
    );

    db.run(
      `CREATE TABLE IF NOT EXISTS report_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        report_id INTEGER NOT NULL,
        item_id INTEGER NOT NULL,
        description TEXT,
        unit TEXT,
        cost REAL,
        quantity REAL NOT NULL,
        FOREIGN KEY(report_id) REFERENCES reports(id),
        FOREIGN KEY(item_id) REFERENCES items(id)
      )`
    );

    db.run(
      `CREATE TABLE IF NOT EXISTS visit_reports (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        contractor TEXT,
        project_name TEXT,
        visit_date TEXT,
        general_notes TEXT,
        recommendations TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`
    );

    db.run(
      `CREATE TABLE IF NOT EXISTS visit_attendees (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        report_id INTEGER NOT NULL,
        attendee_name TEXT,
        job_title TEXT,
        attendance_status TEXT,
        sort_order INTEGER DEFAULT 0,
        FOREIGN KEY(report_id) REFERENCES visit_reports(id) ON DELETE CASCADE
      )`
    );

    db.run(
      `CREATE TABLE IF NOT EXISTS visit_site_checks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        report_id INTEGER NOT NULL,
        label TEXT NOT NULL,
        result TEXT,
        notes TEXT,
        sort_order INTEGER DEFAULT 0,
        FOREIGN KEY(report_id) REFERENCES visit_reports(id) ON DELETE CASCADE
      )`
    );

    db.run(
      `CREATE TABLE IF NOT EXISTS visit_work_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        report_id INTEGER NOT NULL,
        work_description TEXT,
        work_order_date TEXT,
        work_duration TEXT,
        execution_status TEXT,
        quality_status TEXT,
        notes TEXT,
        sort_order INTEGER DEFAULT 0,
        FOREIGN KEY(report_id) REFERENCES visit_reports(id) ON DELETE CASCADE
      )`
    );

    db.run(
      `CREATE TABLE IF NOT EXISTS visit_signatures (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        report_id INTEGER NOT NULL,
        role TEXT NOT NULL,
        signer_name TEXT,
        signed_at TEXT,
        image_path TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(report_id, role),
        FOREIGN KEY(report_id) REFERENCES visit_reports(id) ON DELETE CASCADE
      )`
    );

    // Table for storing simple key/value settings
    db.run(
      `CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT
      )`
    );

    // Ensure accuracy setting exists with a default of 5 meters
    db.get(
      'SELECT value FROM settings WHERE key = ?',
      ['accuracyThreshold'],
      (err, row) => {
        if (err) return;
        if (!row) {
          db.run(
            'INSERT INTO settings (key, value) VALUES (?, ?)',
            ['accuracyThreshold', '5']
          );
        }
      }
    );

    // Add snapshot columns if database was created with old schema
    db.all('PRAGMA table_info(report_items)', (err, rows) => {
      if (err) return;
      const cols = rows.map(r => r.name);
      if (!cols.includes('description')) {
        db.run('ALTER TABLE report_items ADD COLUMN description TEXT');
      }
      if (!cols.includes('unit')) {
        db.run('ALTER TABLE report_items ADD COLUMN unit TEXT');
      }
      if (!cols.includes('cost')) {
        db.run('ALTER TABLE report_items ADD COLUMN cost REAL');
      }
    });

    // Add coordinates column to reports if missing
    db.all('PRAGMA table_info(reports)', (err, rows) => {
      if (err) return;
      const cols = rows.map(r => r.name);
      if (!cols.includes('coordinates')) {
        db.run('ALTER TABLE reports ADD COLUMN coordinates TEXT');
      }
      if (!cols.includes('notes')) {
        db.run('ALTER TABLE reports ADD COLUMN notes TEXT');
      }
    });

    // General damage reports
    db.run(
      `CREATE TABLE IF NOT EXISTS generic_reports (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        street TEXT,
        damage_date TEXT,
        coordinates TEXT,
        notes TEXT,
        damage_type TEXT,
        damage_details TEXT,
        stable_id TEXT UNIQUE,
        status TEXT DEFAULT 'open',
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        fixed_at TIMESTAMP,
        fix_notes TEXT,
        fix_photos TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`
    );

    db.run(GENERIC_SHARE_QUEUE_SQL);

    ensureGenericSchemaThen(() => {
      db.all(
        "SELECT id, stable_id, created_at FROM generic_reports WHERE stable_id IS NULL OR stable_id = ''",
        (err, rows) => {
          if (err || !rows) return;
          rows.forEach(r => {
            db.run('UPDATE generic_reports SET stable_id = ? WHERE id = ?', [generateStableId(), r.id]);
          });
        }
      );
      db.run(
        `UPDATE generic_reports
            SET created_at = COALESCE(created_at, updated_at, CURRENT_TIMESTAMP)
          WHERE created_at IS NULL`,
        err => {
          if (err) {
            console.error('Failed to backfill generic report creation times', err);
          }
        }
      );
      db.run(
        `UPDATE generic_reports
            SET updated_at = COALESCE(updated_at, created_at, CURRENT_TIMESTAMP),
                status = COALESCE(status, 'open')
          WHERE updated_at IS NULL OR status IS NULL`,
        err => {
          if (err) {
            console.error('Failed to backfill generic report timestamps/status', err);
          }
        }
      );
    });
  });
});

function queueGenericShare(genericId) {
  db.run(
    `INSERT INTO generic_share_queue (generic_id, status, attempt_count, queued_at, processed_at, error, last_attempt_at)
         VALUES (?, 'pending', 0, CURRENT_TIMESTAMP, NULL, NULL, NULL)
     ON CONFLICT(generic_id) DO UPDATE SET
         status='pending',
         processed_at=NULL,
         queued_at=CURRENT_TIMESTAMP`,
    [genericId],
    err => {
      if (err) {
        console.error('Failed to queue generic damage for sharing', genericId, err);
      } else {
        console.log(`Queued generic damage ${genericId} for sharing`);
      }
    }
  );
}

function markGenericShareAttempt(genericId, { success, errorMessage } = {}) {
  const status = success ? 'shared' : 'failed';
  return new Promise((resolve, reject) => {
    db.run(
      `INSERT INTO generic_share_queue (generic_id, status, attempt_count, last_attempt_at, processed_at, error)
           VALUES (?, ?, 1, CURRENT_TIMESTAMP, CASE WHEN ? = 'shared' THEN CURRENT_TIMESTAMP ELSE NULL END, ?)
       ON CONFLICT(generic_id) DO UPDATE SET
           status=excluded.status,
           attempt_count=generic_share_queue.attempt_count + 1,
           last_attempt_at=CURRENT_TIMESTAMP,
           processed_at=CASE WHEN excluded.status = 'shared' THEN CURRENT_TIMESTAMP ELSE NULL END,
           error=excluded.error`,
      [genericId, status, status, errorMessage || null],
      err => {
        if (err) {
          console.error('Failed to mark share attempt', genericId, err);
          reject(err);
        } else {
          const marker = success ? 'shared' : 'failed';
          console.log(`Share attempt for generic ${genericId} marked as ${marker}`);
          resolve();
        }
      }
    );
  });
}

function getShareQueue(status = 'pending', limit = 50, offset = 0) {
  return new Promise((resolve, reject) => {
    const params = [];
    let query = `SELECT q.*, gr.stable_id, gr.updated_at, gr.status AS damage_status
                   FROM generic_share_queue q
                   JOIN generic_reports gr ON gr.id = q.generic_id`;
    if (status) {
      query += ' WHERE q.status = ?';
      params.push(status);
    }
    query += ' ORDER BY q.queued_at LIMIT ? OFFSET ?';
    params.push(limit, offset);
    db.all(query, params, (err, rows) => {
      if (err) return reject(err);
      resolve(rows || []);
    });
  });
}

async function processPendingGenericShares(processor, limit = 20) {
  const rows = await getShareQueue('pending', limit, 0);
  if (!processor) {
    return rows;
  }
  for (const row of rows) {
    try {
      await processor(row);
      await markGenericShareAttempt(row.generic_id, { success: true });
    } catch (err) {
      await markGenericShareAttempt(row.generic_id, {
        success: false,
        errorMessage: err ? String(err) : 'Unknown error',
      });
    }
  }
  return rows.length;
}

app.locals.processPendingGenericShares = processPendingGenericShares;

// Endpoint to add new item
app.post('/api/items', (req, res) => {
  const { category, description, unit, cost } = req.body;
  if (!category || !description || !unit || !cost) {
    return res.status(400).json({ error: 'All fields are required' });
  }
  const stmt = db.prepare(
    'INSERT INTO items (category, description, unit, cost) VALUES (?, ?, ?, ?)'
  );
  stmt.run([category, description, unit, cost], function (err) {
    if (err) {
      console.error(err);
      return res.status(500).json({ error: 'Failed to add item' });
    }
    res.json({ id: this.lastID });
  });
});

// Endpoint to add many items at once
app.post('/api/items/bulk', (req, res) => {
  const { items } = req.body; // [{ category, description, unit, cost }]
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'items must be a non-empty array' });
  }
  const stmt = db.prepare(
    'INSERT INTO items (category, description, unit, cost) VALUES (?, ?, ?, ?)'
  );
  for (const it of items) {
    if (!it.category || !it.description || !it.unit || !it.cost) continue;
    stmt.run([it.category, it.description, it.unit, it.cost]);
  }
  stmt.finalize(err => {
    if (err) {
      console.error(err);
      return res.status(500).json({ error: 'Failed to save items' });
    }
    res.json({ success: true });
  });
});

// Endpoint to update an existing item
app.put('/api/items/:id', (req, res) => {
  const { category, description, unit, cost } = req.body;
  if (!category || !description || !unit || !cost) {
    return res.status(400).json({ error: 'All fields are required' });
  }
  db.run(
    'UPDATE items SET category = ?, description = ?, unit = ?, cost = ? WHERE id = ?',
    [category, description, unit, cost, req.params.id],
    function (err) {
      if (err) {
        console.error(err);
        return res.status(500).json({ error: 'Failed to update item' });
      }
      if (this.changes === 0) {
        return res.status(404).json({ error: 'Item not found' });
      }
      res.json({ success: true });
    }
  );
});

// Endpoint to delete an item
app.delete('/api/items/:id', (req, res) => {
  db.run('DELETE FROM items WHERE id = ?', [req.params.id], function (err) {
    if (err) {
      console.error(err);
      return res.status(500).json({ error: 'Failed to delete item' });
    }
    if (this.changes === 0) {
      return res.status(404).json({ error: 'Item not found' });
    }
    res.json({ success: true });
  });
});

// Endpoint to list distinct item categories preserving insertion order
app.get('/api/items/categories', (req, res) => {
  // order by first appearance using MIN(id) rather than alphabetical
  db.all('SELECT category FROM items GROUP BY category ORDER BY MIN(id)', [], (err, rows) => {
    if (err) {
      console.error(err);
      return res.status(500).json({ error: 'Failed to retrieve categories' });
    }
    res.json(rows.map(r => r.category));
  });
});

// Endpoint to get all items for report page (optionally filtered by category)
app.get('/api/items/all', (req, res) => {
  const { category } = req.query;
  const params = [];
  let query = 'SELECT * FROM items';
  if (category) {
    query += ' WHERE category = ?';
    params.push(category);
  }
  // Preserve insertion order instead of alphabetical
  query += ' ORDER BY id';
  db.all(query, params, (err, rows) => {
    if (err) {
      console.error(err);
      return res.status(500).json({ error: 'Failed to retrieve items' });
    }
    res.json(rows);
  });
});

// Endpoint to retrieve a setting by key
app.get('/api/settings/:key', (req, res) => {
  const { key } = req.params;
  db.get('SELECT value FROM settings WHERE key = ?', [key], (err, row) => {
    if (err) {
      console.error(err);
      return res.status(500).json({ error: 'Failed to retrieve setting' });
    }
    res.json({ value: row ? row.value : null });
  });
});

// Endpoint to update or create a setting
app.post('/api/settings/:key', (req, res) => {
  const { key } = req.params;
  const { value } = req.body;
  if (typeof value === 'undefined') {
    return res.status(400).json({ error: 'value is required' });
  }

  // For structured damage type settings, validate JSON format
  if (key === 'damageTypes') {
    try {
      const parsed = JSON.parse(value);
      if (!Array.isArray(parsed)) {
        return res.status(400).json({ error: 'damageTypes must be an array' });
      }
    } catch {
      return res.status(400).json({ error: 'damageTypes must be valid JSON' });
    }
  }
  db.run(
    'REPLACE INTO settings (key, value) VALUES (?, ?)',
    [key, String(value)],
    err => {
      if (err) {
        console.error(err);
        return res.status(500).json({ error: 'Failed to save setting' });
      }
      res.json({ success: true });
    }
  );
});

// Endpoint to get last 5 items
app.get('/api/items', (req, res) => {
  db.all('SELECT * FROM items ORDER BY created_at DESC LIMIT 5', [], (err, rows) => {
    if (err) {
      console.error(err);
      return res.status(500).json({ error: 'Failed to retrieve items' });
    }
    res.json(rows);
  });
});

// Endpoint to add damage report entries
app.post('/api/report', (req, res) => {
  const {
    supervisor,
    police_report,
    street,
    state,
    location,
    coordinates,
    notes,
    items,
  } = req.body; // [{ itemId, quantity }]

  const entries = Array.isArray(items) ? items : [];

  db.run(
    'INSERT INTO reports (supervisor, police_report, street, state, location, coordinates, notes) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [supervisor, police_report, street, state, location, coordinates, notes],
    function (err) {
      if (err) {
        console.error(err);
        return res.status(500).json({ error: 'Failed to create report' });
      }
      const reportId = this.lastID;
      const stmt = db.prepare(
        'INSERT INTO report_items (report_id, item_id, description, unit, cost, quantity) VALUES (?, ?, ?, ?, ?, ?)'
      );
      let pending = 0;

      function done() {
        pending--;
        if (pending === 0) finalize();
      }

      function finalize() {
        stmt.finalize((err2) => {
          if (err2) {
            console.error(err2);
            return res.status(500).json({ error: 'Failed to save report items' });
          }
          res.json({ reportId });
        });
      }

      for (const entry of entries) {
        const { itemId, quantity } = entry;
        if (!itemId || !quantity || isNaN(quantity) || quantity <= 0) continue;
        pending++;
        db.get(
          'SELECT description, unit, cost FROM items WHERE id = ?',
          [itemId],
          (err2, itemRow) => {
            if (!err2 && itemRow) {
              stmt.run(
                reportId,
                itemId,
                itemRow.description,
                itemRow.unit,
                itemRow.cost,
                quantity,
                done
              );
            } else {
              done();
            }
          }
        );
      }
      if (pending === 0) finalize();
    }
  );
});

// Endpoint to get last 5 reports with totals
app.get('/api/report', (req, res) => {
  const query = `SELECT r.id, r.police_report, r.created_at,
                        COALESCE(SUM(ri.quantity * ri.cost), 0) AS total
                   FROM reports r
                   LEFT JOIN report_items ri ON ri.report_id = r.id
                  GROUP BY r.id
                  ORDER BY r.created_at DESC
                  LIMIT 5`;
  db.all(query, [], (err, rows) => {
    if (err) {
      console.error(err);
      return res.status(500).json({ error: 'Failed to retrieve reports' });
    }
    res.json(rows);
  });
});

// Endpoint to get all reports with totals
app.get('/api/report/all', (req, res) => {
  const query = `SELECT r.id, r.police_report, r.created_at,
                        COALESCE(SUM(ri.quantity * ri.cost), 0) AS total
                   FROM reports r
                   LEFT JOIN report_items ri ON ri.report_id = r.id
                  GROUP BY r.id
                  ORDER BY r.created_at DESC`;
  db.all(query, [], (err, rows) => {
    if (err) {
      console.error(err);
      return res.status(500).json({ error: 'Failed to retrieve reports' });
    }
    res.json(rows);
  });
});

// Endpoint to get detailed info for a single report
app.get('/api/report/:id', (req, res) => {
  const { id } = req.params;
  const infoQuery = `SELECT supervisor, police_report, street, state, location, coordinates, notes, created_at FROM reports WHERE id = ?`;
  const itemsQuery = `SELECT item_id, description, cost, unit, quantity,
                             (quantity * cost) AS line_total
                        FROM report_items
                       WHERE report_id = ?`;
  db.get(infoQuery, [id], (err, info) => {
    if (err || !info) {
      console.error(err);
      return res.status(500).json({ error: 'Failed to retrieve report info' });
    }
    db.all(itemsQuery, [id], (err2, rows) => {
      if (err2) {
        console.error(err2);
        return res.status(500).json({ error: 'Failed to retrieve report items' });
      }
      const total = rows.reduce((sum, r) => sum + r.line_total, 0);
      res.json({ ...info, items: rows, total });
    });
  });
});

// Endpoint to update a report
app.put('/api/report/:id', (req, res) => {
  const reportId = req.params.id;
  const {
    supervisor,
    police_report,
    street,
    state,
    location,
    coordinates,
    notes,
    items,
  } = req.body;

  const entries = Array.isArray(items) ? items : [];

  db.serialize(() => {
    db.run(
      'UPDATE reports SET supervisor = ?, police_report = ?, street = ?, state = ?, location = ?, coordinates = ?, notes = ? WHERE id = ?',
      [supervisor, police_report, street, state, location, coordinates, notes, reportId],
      function (err) {
        if (err) {
          console.error(err);
          return res.status(500).json({ error: 'Failed to update report' });
        }
        if (this.changes === 0) {
          return res.status(404).json({ error: 'Report not found' });
        }
        db.run('DELETE FROM report_items WHERE report_id = ?', [reportId], err2 => {
          if (err2) {
            console.error(err2);
            return res.status(500).json({ error: 'Failed to update report items' });
          }
          const stmt = db.prepare(
            'INSERT INTO report_items (report_id, item_id, description, unit, cost, quantity) VALUES (?, ?, ?, ?, ?, ?)'
          );
          let pending = 0;

          function done() {
            pending--;
            if (pending === 0) finalize();
          }

          function finalize() {
            stmt.finalize(err3 => {
              if (err3) {
                console.error(err3);
                return res.status(500).json({ error: 'Failed to save report items' });
              }
              res.json({ success: true });
            });
          }

          for (const entry of entries) {
            const { itemId, quantity } = entry;
            if (!itemId || !quantity || isNaN(quantity) || quantity <= 0) continue;
            pending++;
            db.get(
              'SELECT description, unit, cost FROM items WHERE id = ?',
              [itemId],
              (err4, itemRow) => {
                if (!err4 && itemRow) {
                  stmt.run(reportId, itemId, itemRow.description, itemRow.unit, itemRow.cost, quantity, done);
                } else {
                  done();
                }
              }
            );
          }
          if (pending === 0) finalize();
        });
      }
    );
  });
});

// Delete a report and its associated data
app.delete('/api/report/:id', (req, res) => {
  const reportId = req.params.id;
  db.serialize(() => {
    db.run('DELETE FROM report_items WHERE report_id = ?', [reportId], err => {
      if (err) {
        console.error(err);
        return res.status(500).json({ error: 'Failed to delete report items' });
      }
      db.run('DELETE FROM reports WHERE id = ?', [reportId], function (err2) {
        if (err2) {
          console.error(err2);
          return res.status(500).json({ error: 'Failed to delete report' });
        }
        if (this.changes === 0) {
          return res.status(404).json({ error: 'Report not found' });
        }
        const dir = path.join(filesDir, String(reportId));
        fs.rm(dir, { recursive: true, force: true }, () => {
          res.json({ success: true });
        });
      });
    });
  });
});

// Upload photos for a report
app.post('/api/report/:id/photos', upload.array('images', 4), (req, res) => {
  const reportId = req.params.id;
  if (!req.files || req.files.length === 0) {
    return res.json({ success: true });
  }
  const destDir = path.join(filesDir, reportId);
  fs.mkdirSync(destDir, { recursive: true });
  req.files.forEach((file, idx) => {
    const name = file.originalname || `photo${idx + 1}.jpg`;
    fs.writeFileSync(path.join(destDir, name), file.buffer);
  });
  res.json({ success: true });
});

// List photos for a report
app.get('/api/report/:id/photos', (req, res) => {
  const reportId = req.params.id;
  const dir = path.join(filesDir, reportId);
  if (!fs.existsSync(dir)) return res.json([]);
  const files = fs.readdirSync(dir).filter(f => /\.(jpe?g|png)$/i.test(f));
  res.json(files.map(f => `/files/${reportId}/${f}`));
});

// Delete a photo for a report
app.delete('/api/report/:id/photos/:name', (req, res) => {
  const reportId = req.params.id;
  const name = path.basename(req.params.name);
  const filePath = path.join(filesDir, reportId, name);
  fs.unlink(filePath, err => {
    if (err) {
      if (err.code === 'ENOENT') return res.status(404).json({ error: 'Not found' });
      console.error(err);
      return res.status(500).json({ error: 'Failed to delete photo' });
    }
    res.json({ success: true });
  });
});

function sanitizeVisitAttendees(attendees) {
  if (!Array.isArray(attendees)) return [];
  return attendees
    .map((item, index) => ({
      attendee_name: item && item.attendee_name ? String(item.attendee_name).trim() : '',
      job_title: item && item.job_title ? String(item.job_title).trim() : '',
      attendance_status: item && item.attendance_status ? String(item.attendance_status).trim() : '',
      sort_order: index,
    }))
    .filter(item => item.attendee_name || item.job_title || item.attendance_status);
}

function sanitizeVisitWorkItems(workItems) {
  if (!Array.isArray(workItems)) return [];
  return workItems
    .map((item, index) => ({
      work_description: item && item.work_description ? String(item.work_description).trim() : '',
      work_order_date: item && item.work_order_date ? String(item.work_order_date).trim() : '',
      work_duration: item && item.work_duration ? String(item.work_duration).trim() : '',
      execution_status: item && item.execution_status ? String(item.execution_status).trim() : '',
      quality_status: item && item.quality_status ? String(item.quality_status).trim() : '',
      notes: item && item.notes ? String(item.notes).trim() : '',
      sort_order: index,
    }))
    .filter(item =>
      item.work_description ||
      item.work_order_date ||
      item.work_duration ||
      item.execution_status ||
      item.quality_status ||
      item.notes
    );
}

function saveVisitChildren(reportId, payload, cb) {
  const attendees = sanitizeVisitAttendees(payload.attendees);
  const siteChecks = normalizeVisitSiteChecks(payload.site_checks);
  const workItems = sanitizeVisitWorkItems(payload.work_items);
  db.serialize(() => {
    db.run('DELETE FROM visit_attendees WHERE report_id = ?', [reportId], err => {
      if (err) return cb(err);
      db.run('DELETE FROM visit_site_checks WHERE report_id = ?', [reportId], err2 => {
        if (err2) return cb(err2);
        db.run('DELETE FROM visit_work_items WHERE report_id = ?', [reportId], err3 => {
          if (err3) return cb(err3);
          const attendeeStmt = db.prepare(
            `INSERT INTO visit_attendees (report_id, attendee_name, job_title, attendance_status, sort_order)
             VALUES (?, ?, ?, ?, ?)`
          );
          attendees.forEach(item => {
            attendeeStmt.run(
              reportId,
              item.attendee_name,
              item.job_title,
              item.attendance_status,
              item.sort_order
            );
          });
          attendeeStmt.finalize(err4 => {
            if (err4) return cb(err4);
            const checkStmt = db.prepare(
              `INSERT INTO visit_site_checks (report_id, label, result, notes, sort_order)
               VALUES (?, ?, ?, ?, ?)`
            );
            siteChecks.forEach(item => {
              checkStmt.run(reportId, item.label, item.result, item.notes, item.sort_order);
            });
            checkStmt.finalize(err5 => {
              if (err5) return cb(err5);
              const workStmt = db.prepare(
                `INSERT INTO visit_work_items
                  (report_id, work_description, work_order_date, work_duration, execution_status, quality_status, notes, sort_order)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
              );
              workItems.forEach(item => {
                workStmt.run(
                  reportId,
                  item.work_description,
                  item.work_order_date,
                  item.work_duration,
                  item.execution_status,
                  item.quality_status,
                  item.notes,
                  item.sort_order
                );
              });
              workStmt.finalize(cb);
            });
          });
        });
      });
    });
  });
}

function validateVisitPayload(body) {
  const contractor = body.contractor ? String(body.contractor).trim() : '';
  const projectName = body.project_name ? String(body.project_name).trim() : '';
  const visitDate = body.visit_date ? String(body.visit_date).trim() : '';
  const generalNotes = body.general_notes ? String(body.general_notes).trim() : '';
  const recommendations = body.recommendations ? String(body.recommendations).trim() : '';
  const attendees = sanitizeVisitAttendees(body.attendees);
  const workItems = sanitizeVisitWorkItems(body.work_items);
  const siteChecks = normalizeVisitSiteChecks(body.site_checks);

  if (!projectName) return { error: 'project_name is required' };
  if (!visitDate) return { error: 'visit_date is required' };
  if (attendees.length === 0) return { error: 'At least one attendee is required' };
  if (workItems.length === 0) return { error: 'At least one work item is required' };

  return {
    contractor,
    project_name: projectName,
    visit_date: visitDate,
    general_notes: generalNotes,
    recommendations,
    attendees,
    site_checks: siteChecks,
    work_items: workItems,
  };
}

app.post('/api/visit-report', (req, res) => {
  const payload = validateVisitPayload(req.body || {});
  if (payload.error) {
    return res.status(400).json({ error: payload.error });
  }
  db.run(
    `INSERT INTO visit_reports (contractor, project_name, visit_date, general_notes, recommendations, updated_at)
     VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
    [
      payload.contractor,
      payload.project_name,
      payload.visit_date,
      payload.general_notes,
      payload.recommendations,
    ],
    function (err) {
      if (err) {
        console.error(err);
        return res.status(500).json({ error: 'Failed to create visit report' });
      }
      const reportId = this.lastID;
      saveVisitChildren(reportId, payload, err2 => {
        if (err2) {
          console.error(err2);
          return res.status(500).json({ error: 'Failed to save visit report details' });
        }
        res.json({ reportId });
      });
    }
  );
});

app.get('/api/visit-report', (req, res) => {
  db.all(
    `SELECT id, contractor, project_name, visit_date, created_at, updated_at
     FROM visit_reports
     ORDER BY datetime(COALESCE(visit_date, created_at)) DESC, id DESC`,
    [],
    (err, rows) => {
      if (err) {
        console.error(err);
        return res.status(500).json({ error: 'Failed to retrieve visit reports' });
      }
      res.json(rows);
    }
  );
});

app.get('/api/visit-report/:id', (req, res) => {
  fetchVisitReportById(req.params.id, (err, report) => {
    if (err) {
      console.error(err);
      return res.status(500).json({ error: 'Failed to retrieve visit report' });
    }
    if (!report) {
      return res.status(404).json({ error: 'Visit report not found' });
    }
    res.json(report);
  });
});

app.put('/api/visit-report/:id', (req, res) => {
  const payload = validateVisitPayload(req.body || {});
  if (payload.error) {
    return res.status(400).json({ error: payload.error });
  }
  db.run(
    `UPDATE visit_reports
        SET contractor = ?, project_name = ?, visit_date = ?, general_notes = ?, recommendations = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?`,
    [
      payload.contractor,
      payload.project_name,
      payload.visit_date,
      payload.general_notes,
      payload.recommendations,
      req.params.id,
    ],
    function (err) {
      if (err) {
        console.error(err);
        return res.status(500).json({ error: 'Failed to update visit report' });
      }
      if (this.changes === 0) {
        return res.status(404).json({ error: 'Visit report not found' });
      }
      saveVisitChildren(req.params.id, payload, err2 => {
        if (err2) {
          console.error(err2);
          return res.status(500).json({ error: 'Failed to save visit report details' });
        }
        res.json({ success: true });
      });
    }
  );
});

app.delete('/api/visit-report/:id', (req, res) => {
  const reportId = req.params.id;
  db.run('DELETE FROM visit_reports WHERE id = ?', [reportId], function (err) {
    if (err) {
      console.error(err);
      return res.status(500).json({ error: 'Failed to delete visit report' });
    }
    if (this.changes === 0) {
      return res.status(404).json({ error: 'Visit report not found' });
    }
    const dir = path.join(visitFilesDir, String(reportId));
    fs.rm(dir, { recursive: true, force: true }, () => {
      res.json({ success: true });
    });
  });
});

app.post('/api/visit-report/:id/signatures', upload.single('image'), (req, res) => {
  const reportId = req.params.id;
  const role = req.body.role ? String(req.body.role).trim() : '';
  const signerName = req.body.signer_name ? String(req.body.signer_name).trim() : '';
  const signedAt = req.body.signed_at ? String(req.body.signed_at).trim() : '';
  if (!role) {
    return res.status(400).json({ error: 'role is required' });
  }
  if (!req.file) {
    return res.status(400).json({ error: 'image is required' });
  }
  db.get('SELECT id FROM visit_reports WHERE id = ?', [reportId], (err, row) => {
    if (err) {
      console.error(err);
      return res.status(500).json({ error: 'Failed to validate visit report' });
    }
    if (!row) {
      return res.status(404).json({ error: 'Visit report not found' });
    }
    const reportDir = ensureVisitReportDir(reportId);
    const safeRole = role.replace(/[^\p{L}\p{N}_-]+/gu, '-');
    const fileName = `${safeRole}.png`;
    fs.writeFile(path.join(reportDir, fileName), req.file.buffer, writeErr => {
      if (writeErr) {
        console.error(writeErr);
        return res.status(500).json({ error: 'Failed to save signature image' });
      }
      db.run(
        `INSERT INTO visit_signatures (report_id, role, signer_name, signed_at, image_path, updated_at)
         VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(report_id, role)
         DO UPDATE SET signer_name = excluded.signer_name, signed_at = excluded.signed_at, image_path = excluded.image_path, updated_at = CURRENT_TIMESTAMP`,
        [reportId, role, signerName, signedAt, fileName],
        err2 => {
          if (err2) {
            console.error(err2);
            return res.status(500).json({ error: 'Failed to save signature metadata' });
          }
          res.json({
            success: true,
            signature: {
              role,
              signer_name: signerName,
              signed_at: signedAt,
              image_url: `/visit-files/${reportId}/${fileName}`,
            },
          });
        }
      );
    });
  });
});

// Add a general damage entry
app.post('/api/generic', (req, res) => {
  ensureGenericSchemaThen(err => {
    if (err) return res.status(500).json({ error: 'Failed to prepare database' });
    const { street, damage_date, coordinates, notes, damage_type, damage_details } = req.body;
    if (!street || !damage_date || !damage_type) {
      return res.status(400).json({ error: 'street, damage_date and damage_type are required' });
    }
    const detailsStr = Array.isArray(damage_details) ? JSON.stringify(damage_details) : (damage_details || '');
    const stableId = generateStableId();
    db.run(
      `INSERT INTO generic_reports (street, damage_date, coordinates, notes, damage_type, damage_details, stable_id, status, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'open', CURRENT_TIMESTAMP)`,
      [street, damage_date, coordinates || '', notes || '', damage_type, detailsStr, stableId],
      function (err2) {
        if (err2) {
          console.error(err2);
          return res.status(500).json({ error: 'Failed to save damage entry' });
        }
        queueGenericShare(this.lastID);
        notifyContractorGenericDamage(stableId, 'created');
        res.json({ id: this.lastID, stable_id: stableId });
      }
    );
  });
});

// List all general damage entries
app.get('/api/generic', (req, res) => {
  ensureGenericSchemaThen(err => {
    if (err) return res.status(500).json({ error: 'Failed to prepare database' });
    db.all(
      `SELECT id, stable_id, street, damage_date, coordinates, notes, damage_type, damage_details,
              status, fixed_at, fix_notes, fix_photos, created_at, updated_at
         FROM generic_reports
        ORDER BY created_at DESC`,
      [],
      (err2, rows) => {
        if (err2) {
          console.error(err2);
          return res.status(500).json({ error: 'Failed to retrieve damage entries' });
        }
        res.json(rows.map(r => formatGenericRow(r)));
      }
    );
  });
});

// Export general damages in paged chunks with photo links
app.get('/api/generic/export', (req, res) => {
  ensureGenericSchemaThen(err => {
    if (err) return res.status(500).json({ error: 'Failed to prepare database' });
    const limit = Math.min(parseInt(req.query.limit, 10) || 50, 500);
    const offset = parseInt(req.query.offset, 10) || 0;
    db.all(
      `SELECT id, stable_id, street, damage_date, coordinates, notes, damage_type, damage_details,
              status, fixed_at, fix_notes, fix_photos, created_at, updated_at
         FROM generic_reports
        ORDER BY created_at DESC
        LIMIT ? OFFSET ?`,
      [limit, offset],
      (err2, rows) => {
        if (err2) {
          console.error(err2);
          return res.status(500).json({ error: 'Failed to export damage entries' });
        }
        const items = rows.map(r => {
          const mapped = formatGenericRow(r, true);
          return {
            ...mapped,
            photos: mapped.photos || [],
            fix_photos_urls: mapped.fix_photos_urls || [],
          };
        });
        res.json({
          items,
          nextOffset: rows.length === limit ? offset + limit : null,
        });
      }
    );
  });
});

// Retrieve a single general damage entry by stable/external id
app.get('/api/generic/by-external/:external_id', (req, res) => {
  ensureGenericSchemaThen(err => {
    if (err) return res.status(500).json({ error: 'Failed to prepare database' });
    getGenericByExternalId(req.params.external_id, null, (err2, row) => {
      if (err2) {
        console.error(err2);
        return res.status(500).json({ error: 'Failed to retrieve damage entry' });
      }
      if (!row) return res.status(404).json({ error: 'External id not found' });
      res.json(formatGenericRow(row, true));
    });
  });
});

// Retrieve a single general damage entry
app.get('/api/generic/:id', (req, res) => {
  ensureGenericSchemaThen(err => {
    if (err) return res.status(500).json({ error: 'Failed to prepare database' });
    db.get(
      `SELECT id, stable_id, street, damage_date, coordinates, notes, damage_type, damage_details,
              status, fixed_at, fix_notes, fix_photos, created_at, updated_at
         FROM generic_reports
        WHERE id = ?`,
      [req.params.id],
      (err2, row) => {
        if (err2) {
          console.error(err2);
          return res.status(500).json({ error: 'Failed to retrieve damage entry' });
        }
        if (!row) return res.status(404).json({ error: 'Not found' });
        res.json(formatGenericRow(row, true));
      }
    );
  });
});

// Update a general damage entry
app.put('/api/generic/:id', (req, res) => {
  ensureGenericSchemaThen(err => {
    if (err) return res.status(500).json({ error: 'Failed to prepare database' });
    const { street, damage_date, coordinates, notes, damage_type, damage_details } = req.body;
    if (!street || !damage_date || !damage_type) {
      return res.status(400).json({ error: 'street, damage_date and damage_type are required' });
    }
    const detailsStr = Array.isArray(damage_details) ? JSON.stringify(damage_details) : (damage_details || '');
    db.get('SELECT stable_id FROM generic_reports WHERE id = ?', [req.params.id], (err2, existing) => {
      if (err2) {
        console.error(err2);
        return res.status(500).json({ error: 'Failed to update entry' });
      }
      if (!existing) return res.status(404).json({ error: 'Not found' });
      const stableId = existing.stable_id;
      db.run(
        `UPDATE generic_reports
            SET street = ?, damage_date = ?, coordinates = ?, notes = ?, damage_type = ?, damage_details = ?,
                updated_at = CURRENT_TIMESTAMP
          WHERE id = ?`,
        [street, damage_date, coordinates || '', notes || '', damage_type, detailsStr, req.params.id],
        function (err3) {
          if (err3) {
            console.error(err3);
            return res.status(500).json({ error: 'Failed to update entry' });
          }
          if (this.changes === 0) return res.status(404).json({ error: 'Not found' });
          queueGenericShare(req.params.id);
          notifyContractorGenericDamage(stableId, 'updated');
          res.json({ success: true });
        }
      );
    });
  });
});

// Delete a general damage entry and its photos
app.delete('/api/generic/:id', (req, res) => {
  ensureGenericSchemaThen(err => {
    if (err) return res.status(500).json({ error: 'Failed to prepare database' });
    const entryId = req.params.id;
    db.get('SELECT stable_id FROM generic_reports WHERE id = ?', [entryId], async (lookupErr, row) => {
      if (lookupErr) {
        console.error(lookupErr);
        return res.status(500).json({ error: 'Failed to delete entry' });
      }
      if (!row) return res.status(404).json({ error: 'Not found' });
      const stableId = row.stable_id;

      if (CONTRACTOR_BASE_URL && CONTRACTOR_NOTIFICATIONS_ENABLED && stableId) {
        const contractorResult = await deleteContractorDamage(stableId);
        if (!contractorResult.ok) {
          return res
            .status(502)
            .json({ error: contractorResult.error || 'Failed to delete contractor record' });
        }
      }

      db.run('DELETE FROM generic_reports WHERE id = ?', [entryId], function (err2) {
        if (err2) {
          console.error(err2);
          return res.status(500).json({ error: 'Failed to delete entry' });
        }
        if (this.changes === 0) return res.status(404).json({ error: 'Not found' });
        const dir = path.join(genericFilesDir, String(entryId));
        fs.rm(dir, { recursive: true, force: true }, () => {
          res.json({ success: true });
        });
      });
    });
  });
});

// Upload photos for a general damage entry (single photo)
app.post('/api/generic/:id/photos', upload.array('images', 1), (req, res) => {
  ensureGenericSchemaThen(err => {
    if (err) return res.status(500).json({ error: 'Failed to prepare database' });
    const entryId = req.params.id;
    if (!req.files || req.files.length === 0) {
      return res.json({ success: true });
    }
    const destDir = path.join(genericFilesDir, String(entryId));
    fs.mkdirSync(destDir, { recursive: true });
    req.files.forEach((file, idx) => {
      const name = file.originalname || `photo${idx + 1}.jpg`;
      fs.writeFileSync(path.join(destDir, name), file.buffer);
    });

    // Re-share to contractor so newly added photos are pulled across.
    db.get('SELECT stable_id FROM generic_reports WHERE id = ?', [entryId], (err2, row) => {
      if (err2) {
        console.error('Failed to lookup generic entry for photo share', err2);
      } else {
        queueGenericShare(entryId);
        if (row && row.stable_id) {
          notifyContractorGenericDamage(row.stable_id, 'updated');
        }
      }
    });

    res.json({ success: true });
  });
});

// List photos for a general damage entry
app.get('/api/generic/:id/photos', (req, res) => {
  const entryId = req.params.id;
  const { mainPhotos, fixPhotos } = listGenericPhotos(entryId);
  if (req.query.includeFix === 'true') {
    return res.json({ photos: mainPhotos, fix_photos: fixPhotos });
  }
  res.json(mainPhotos);
});

// List photos for a general damage entry by stable/external id
app.get('/api/generic/by-external/:external_id/photos', (req, res) => {
  ensureGenericSchemaThen(err => {
    if (err) return res.status(500).json({ error: 'Failed to prepare database' });
    getGenericByExternalId(req.params.external_id, 'id, stable_id', (err2, row) => {
      if (err2) {
        console.error(err2);
        return res.status(500).json({ error: 'Failed to retrieve damage entry' });
      }
      if (!row) return res.status(404).json({ error: 'External id not found' });
      const { mainPhotos, fixPhotos } = listGenericPhotos(row.id);
      if (req.query.includeFix === 'true') {
        return res.json({ photos: mainPhotos, fix_photos: fixPhotos });
      }
      res.json(mainPhotos);
    });
  });
});

// Delete a photo for a general damage entry
app.delete('/api/generic/:id/photos/:name', (req, res) => {
  const entryId = req.params.id;
  const name = path.basename(req.params.name);
  const filePath = path.join(genericFilesDir, String(entryId), name);
  fs.unlink(filePath, err => {
    if (err) {
      if (err.code === 'ENOENT') return res.status(404).json({ error: 'Not found' });
      console.error(err);
      return res.status(500).json({ error: 'Failed to delete photo' });
    }
    res.json({ success: true });
  });
});

// Mark a general damage entry as fixed and optionally attach fix photos
app.post('/api/generic/:id/fix', upload.array('fix_images', 2), (req, res) => {
  ensureGenericSchemaThen(err => {
    if (err) return res.status(500).json({ error: 'Failed to prepare database' });
    const entryId = req.params.id;
    const { fix_notes, fixed_at } = req.body;
    db.get(
      'SELECT id, stable_id, fix_photos, fix_notes FROM generic_reports WHERE id = ?',
      [entryId],
      (err2, row) => {
        if (err2) {
          console.error(err2);
          return res.status(500).json({ error: 'Failed to mark entry as fixed' });
        }
        if (!row) return res.status(404).json({ error: 'Not found' });

        const existingPhotos = row.fix_photos ? safeParseArray(row.fix_photos) : [];
        const destDir = path.join(genericFilesDir, String(entryId), 'fix');
        const savedNames = [];
        if (req.files && req.files.length) {
          fs.mkdirSync(destDir, { recursive: true });
          req.files.forEach((file, idx) => {
            const name = file.originalname || `fix-${Date.now()}-${idx + 1}.jpg`;
            fs.writeFileSync(path.join(destDir, name), file.buffer);
            savedNames.push(name);
          });
        }
        const combinedPhotos = [...existingPhotos, ...savedNames];
        const finalNotes = typeof fix_notes === 'undefined' ? row.fix_notes : fix_notes;
        const fixedAt = fixed_at || new Date().toISOString();
        db.run(
          `UPDATE generic_reports
              SET status = 'fixed',
                  fixed_at = ?,
                  fix_notes = ?,
                  fix_photos = ?,
                  updated_at = CURRENT_TIMESTAMP
            WHERE id = ?`,
          [fixedAt, finalNotes || '', JSON.stringify(combinedPhotos), entryId],
          function (err3) {
            if (err3) {
              console.error(err3);
              return res.status(500).json({ error: 'Failed to update entry' });
            }
            if (this.changes === 0) return res.status(404).json({ error: 'Not found' });
            queueGenericShare(entryId);
            notifyContractorGenericDamage(row.stable_id, 'fixed');
            res.json({ success: true, fixed_at: fixedAt, fix_photos: combinedPhotos });
          }
        );
      }
    );
  });
});

// Mark a general damage entry as fixed by stable/external id
app.post('/api/generic/by-external/:external_id/fix', upload.array('fix_images', 2), (req, res) => {
  ensureGenericSchemaThen(err => {
    if (err) return res.status(500).json({ error: 'Failed to prepare database' });
    getGenericByExternalId(req.params.external_id, 'id, stable_id, fix_photos, fix_notes', (err2, row) => {
      if (err2) {
        console.error(err2);
        return res.status(500).json({ error: 'Failed to mark entry as fixed' });
      }
      if (!row) return res.status(404).json({ error: 'External id not found' });
      const entryId = row.id;
      const { fix_notes, fixed_at } = req.body;
      const existingPhotos = row.fix_photos ? safeParseArray(row.fix_photos) : [];
      const destDir = path.join(genericFilesDir, String(entryId), 'fix');
      const savedNames = [];
      if (req.files && req.files.length) {
        fs.mkdirSync(destDir, { recursive: true });
        req.files.forEach((file, idx) => {
          const name = file.originalname || `fix-${Date.now()}-${idx + 1}.jpg`;
          fs.writeFileSync(path.join(destDir, name), file.buffer);
          savedNames.push(name);
        });
      }
      const combinedPhotos = [...existingPhotos, ...savedNames];
      const finalNotes = typeof fix_notes === 'undefined' ? row.fix_notes : fix_notes;
      const fixedAt = fixed_at || new Date().toISOString();
      db.run(
        `UPDATE generic_reports
            SET status = 'fixed',
                fixed_at = ?,
                fix_notes = ?,
                fix_photos = ?,
                updated_at = CURRENT_TIMESTAMP
          WHERE id = ?`,
        [fixedAt, finalNotes || '', JSON.stringify(combinedPhotos), entryId],
        function (err3) {
          if (err3) {
            console.error(err3);
            return res.status(500).json({ error: 'Failed to update entry' });
          }
          if (this.changes === 0) return res.status(404).json({ error: 'Not found' });
          queueGenericShare(entryId);
          notifyContractorGenericDamage(row.stable_id, 'fixed');
          res.json({ success: true, fixed_at: fixedAt, fix_photos: combinedPhotos });
        }
      );
    });
  });
});

// List fix photos for a general damage entry
app.get('/api/generic/:id/fix/photos', (req, res) => {
  const entryId = req.params.id;
  const dir = path.join(genericFilesDir, String(entryId), 'fix');
  if (!fs.existsSync(dir)) return res.json([]);
  const files = fs.readdirSync(dir).filter(f => /\.(jpe?g|png)$/i.test(f));
  res.json(files.map(f => `/generic-files/${entryId}/fix/${f}`));
});

// Reopen a general damage entry by stable/external id (remove fix photos and mark open)
app.post('/api/generic/by-external/:external_id/reopen', (req, res) => {
  ensureGenericSchemaThen(err => {
    if (err) return res.status(500).json({ error: 'Failed to prepare database' });
    getGenericByExternalId(req.params.external_id, 'id, stable_id, status', (err2, row) => {
      if (err2) {
        console.error(err2);
        return res.status(500).json({ error: 'Failed to reopen damage entry' });
      }
      if (!row) return res.status(404).json({ error: 'External id not found' });
      const entryId = row.id;
      const fixDir = path.join(genericFilesDir, String(entryId), 'fix');
      fs.rm(fixDir, { recursive: true, force: true }, () => {});
      db.run(
        `UPDATE generic_reports
            SET status = 'open',
                fixed_at = NULL,
                fix_notes = '',
                fix_photos = '[]',
                updated_at = CURRENT_TIMESTAMP
          WHERE id = ?`,
        [entryId],
        function (err3) {
          if (err3) {
            console.error(err3);
            return res.status(500).json({ error: 'Failed to update entry' });
          }
          if (this.changes === 0) return res.status(404).json({ error: 'Not found' });
          queueGenericShare(entryId);
          res.json({ success: true, status: 'open' });
        }
      );
    });
  });
});

app.post('/api/generic/resync-contractor', (req, res) => {
  ensureGenericSchemaThen(async err => {
    if (err) return res.status(500).json({ error: 'Failed to prepare database' });
    if (!CONTRACTOR_BASE_URL || !CONTRACTOR_NOTIFICATIONS_ENABLED) {
      return res
        .status(400)
        .json({ error: 'Contractor sync is not configured or is disabled.' });
    }
    try {
      const summary = await resyncContractorDamages();
      res.json(summary);
    } catch (err2) {
      console.error('Contractor resync failed', err2);
      res.status(500).json({ error: err2.message || 'Failed to resync damages' });
    }
  });
});

// Share queue endpoints for general damages
app.get('/api/generic/share-queue', async (req, res) => {
  ensureGenericSchemaThen(async err => {
    if (err) return res.status(500).json({ error: 'Failed to prepare database' });
    const limit = Math.min(parseInt(req.query.limit, 10) || 50, 200);
    const offset = parseInt(req.query.offset, 10) || 0;
    try {
      const rows = await getShareQueue(req.query.status || 'pending', limit, offset);
      res.json(rows);
    } catch (err2) {
      console.error(err2);
      res.status(500).json({ error: 'Failed to load share queue' });
    }
  });
});

app.post('/api/generic/share-queue/:id/attempt', async (req, res) => {
  ensureGenericSchemaThen(async err => {
    if (err) return res.status(500).json({ error: 'Failed to prepare database' });
    const genericId = req.params.id;
    if (typeof req.body.success === 'undefined') {
      return res.status(400).json({ error: 'success flag is required' });
    }
    const success = String(req.body.success).toLowerCase() === 'true' || req.body.success === true;
    const errorMessage = req.body.error || null;
    try {
      await markGenericShareAttempt(genericId, { success, errorMessage });
      res.json({ success: true });
    } catch (err2) {
      console.error(err2);
      res.status(500).json({ error: 'Failed to record attempt' });
    }
  });
});

app.post('/api/generic/share/process-pending', async (req, res) => {
  ensureGenericSchemaThen(async err => {
    if (err) return res.status(500).json({ error: 'Failed to prepare database' });
    const limit = Math.min(parseInt(req.body?.limit, 10) || 20, 200);
    const autoComplete =
      req.body &&
      (req.body.autoComplete === true || String(req.body.autoComplete).toLowerCase() === 'true');
    try {
      if (!autoComplete) {
        const pending = await processPendingGenericShares(null, limit);
        return res.json({ pending });
      }
      const processed = await processPendingGenericShares(async () => {}, limit);
      res.json({ processed });
    } catch (err2) {
      console.error(err2);
      res.status(500).json({ error: 'Failed to process pending shares' });
    }
  });
});

// Dump the entire database in JSON format
app.get('/api/dump', (req, res) => {
  if (!API_KEY || req.get('X-API-Key') !== API_KEY) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  const roDb = new sqlite3.Database(dbPath, sqlite3.OPEN_READONLY, err => {
    if (err) {
      console.error(err);
      return res.status(500).json({ error: 'Failed to open database' });
    }
  });
  roDb.configure('busyTimeout', 5000);

  roDb.all(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
    (err, tables) => {
      if (err) {
        console.error(err);
        roDb.close();
        return res.status(500).json({ error: 'Failed to list tables' });
      }
      const data = {};
      let pending = tables.length;
      if (pending === 0) {
        roDb.close();
        return res.json(data);
      }
      tables.forEach(t => {
        roDb.all(`SELECT * FROM ${t.name}`, (err2, rows) => {
          if (err2) {
            console.error(err2);
            if (!res.headersSent) {
              res.status(500).json({ error: `Failed to read table ${t.name}` });
            }
            roDb.close();
            pending = 0;
            return;
          }
          data[t.name] = rows;
          pending--;
          if (pending === 0 && !res.headersSent) {
            roDb.close();
            res.json(data);
          }
        });
      });
    }
  );
});

app.listen(PORT, () => {
  console.log(`Server listening on port ${PORT}`);
});
