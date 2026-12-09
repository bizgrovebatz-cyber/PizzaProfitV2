import express from 'express';
import multer from 'multer';
import { parseKeysFile } from '../reports.js';
import { transaction } from '../db.js';
import { prettyDate } from '../calendar.js';
import { html, layout, csrfField } from '../views.js';

const MAX_FILES = 60;

export function uploadRoutes({ db }) {
  const r = express.Router();
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { files: MAX_FILES, fileSize: 5 * 1024 * 1024, fields: 5 },
  });

  const recentUploads = () =>
    db
      .prepare(
        `SELECT u.*, us.name AS by_name FROM uploads u LEFT JOIN users us ON us.id = u.uploaded_by
         ORDER BY u.id DESC LIMIT 30`,
      )
      .all();

  const rangeText = (start, end) => (start === end ? prettyDate(start) : `${prettyDate(start)} to ${prettyDate(end)}`);

  const page = (req, { results, error } = {}) =>
    layout(req, {
      title: 'Upload reports',
      flash: error && { type: 'error', text: error },
      body: html`<h1>Upload reports</h1>
      ${results &&
      html`<div class="card">
        <h2 style="margin-top:0">Results</h2>
        <ul class="results">
          ${results.map((x) =>
            x.error
              ? html`<li class="bad-text"><strong>${x.filename}</strong>: ${x.error}</li>`
              : html`<li><strong>${x.filename}</strong>: Keys ${x.report === 'summary' ? 'Summary' : 'Costs'},
                  ${rangeText(x.start, x.end)}. Saved ${x.imported} store${x.imported === 1 ? '' : 's'}${x.replaced ? ', replacing the earlier upload' : ''}.</li>`,
          )}
        </ul>
        <a href="/metrics" class="button">See the metrics</a>
      </div>`}
      <form method="post" action="/upload?_csrf=${req.session.csrf}" enctype="multipart/form-data" class="card">
        <p>Drop in the <strong>Keys Summary</strong> and <strong>Keys Costs</strong> reports exactly as Pulse exports them,
        daily or for a range of days. You can pick many files at once. Only the stores on the Stores page are saved; the rest are skipped.</p>
        <input type="file" name="files" accept=".xlsx" multiple required>
        <br><button>Upload</button>
      </form>
      <h2>Recent uploads</h2>
      <table>
        <thead><tr><th>File</th><th>Report</th><th>Dates</th><th>Stores</th><th>By</th></tr></thead>
        <tbody>
        ${recentUploads().map(
          (u) => html`<tr>
            <td>${u.filename}</td>
            <td>${u.report === 'summary' ? 'Summary' : 'Costs'}</td>
            <td>${rangeText(u.start_date, u.end_date)}</td>
            <td>${u.stores_imported}</td>
            <td>${u.by_name || '—'}</td>
          </tr>`,
        )}
        </tbody>
      </table>`,
    });

  r.get('/', (req, res) => res.send(page(req)));

  r.post(
    '/',
    (req, res, next) => {
      upload.array('files', MAX_FILES)(req, res, (err) => {
        if (err) {
          const text = err.code === 'LIMIT_FILE_SIZE' ? 'Each file has to be under 5 MB.' : err.code === 'LIMIT_FILE_COUNT' ? `Upload up to ${MAX_FILES} files at a time.` : 'The upload didn’t work. Try again.';
          return res.status(400).send(page(req, { error: text }));
        }
        next();
      });
    },
    async (req, res) => {
      const files = req.files || [];
      if (!files.length) return res.status(400).send(page(req, { error: 'Pick at least one file.' }));
      const storesByNumber = new Map(db.prepare('SELECT id, number FROM stores WHERE active = 1').all().map((s) => [s.number, s.id]));
      const results = [];
      for (const file of files) {
        const filename = Buffer.from(file.originalname, 'latin1').toString('utf8');
        const parsed = await parseKeysFile(file.buffer, filename);
        if (parsed.error) {
          results.push({ filename, error: parsed.error });
          continue;
        }
        const keep = parsed.stores.filter((s) => storesByNumber.has(s.number));
        if (!keep.length) {
          results.push({ filename, error: 'None of your stores are in this report.' });
          continue;
        }
        const result = transaction(db, () => {
          const exists = db.prepare('SELECT 1 FROM report_rows WHERE report = ? AND start_date = ? AND end_date = ? LIMIT 1');
          const replaced = !!exists.get(parsed.report, parsed.start, parsed.end);
          const { lastInsertRowid } = db
            .prepare(
              `INSERT INTO uploads (filename, report, start_date, end_date, stores_imported, stores_skipped, uploaded_by)
               VALUES (?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(filename, parsed.report, parsed.start, parsed.end, keep.length, parsed.stores.length - keep.length, req.user.id);
          const upsert = db.prepare(
            `INSERT INTO report_rows (store_id, report, start_date, end_date, data, upload_id) VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT (store_id, report, start_date, end_date) DO UPDATE SET data = excluded.data, upload_id = excluded.upload_id`,
          );
          for (const s of keep) {
            upsert.run(storesByNumber.get(s.number), parsed.report, parsed.start, parsed.end, JSON.stringify(s.data), lastInsertRowid);
          }
          return { replaced };
        });
        results.push({ filename, report: parsed.report, start: parsed.start, end: parsed.end, imported: keep.length, ...result });
      }
      results.sort((a, b) => (a.start || '').localeCompare(b.start || '') || a.filename.localeCompare(b.filename));
      res.send(page(req, { results }));
    },
  );

  return r;
}
