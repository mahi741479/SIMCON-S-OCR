import React, { useState, useEffect, useCallback, useRef } from 'react';
import { jsPDF } from 'jspdf';
import './App.css';

function Progress({ processed, total, label }) {
  const pct = total ? Math.round((processed / total) * 100) : 0;
  return (
    <div className="progress-wrap" role="region" aria-label="Progress">
      <div className="progress-head">
        <span className="muted">{label}</span>
        <span className="muted">{pct}%</span>
      </div>
      <div className="progress-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className="progress-fill" style={{ width: `${pct}%` }} />
      </div>
      <div className="progress-foot muted">Pages {processed} / {total}</div>
    </div>
  );
}

export default function App() {
  const [pages, setPages] = useState([]);
  const [contentType, setContentType] = useState('');
  const [processing, setProcessing] = useState(false);
  const [processed, setProcessed] = useState(0);
  const [total, setTotal] = useState(0);
  const [baseName, setBaseName] = useState('output');
  const [fileName, setFileName] = useState('');
  const [status, setStatus] = useState('');
  const [view, setView] = useState('table');
  const cancelRef = useRef(false);

  const validate = (file) => {
    const max = 10 * 1024 * 1024;
    const types = ['application/pdf','image/png','image/jpeg','image/gif','image/bmp'];
    if (!file) return 'No file selected';
    if (file.size > max) return 'File size exceeds 10MB';
    if (!types.includes(file.type)) return 'Unsupported file type';
    return null;
  };

  const onUpload = useCallback(async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;

    const err = validate(f);
    if (err) { setStatus(`❌ ${err}`); return; }

    setFileName(f.name);
    setBaseName(f.name.split('.').slice(0, -1).join('.') || 'output');

    const form = new FormData();
    form.append('file', f);

    setPages([]);
    setContentType('');
    setProcessed(0);
    setTotal(0);
    setStatus('⏳ Uploading & processing...');
    setProcessing(true);
    cancelRef.current = false;

    try {
      const resp = await fetch('http://localhost:5000/ocr', {
        method: 'POST',
        body: form,
      });

      const data = await resp.json().catch(() => null);
      if (!resp.ok) {
        const msg = data?.error || `Request failed (${resp.status})`;
        throw new Error(msg);
      }
      const arr = Array.isArray(data.pages) ? data.pages : [data.pages];
      setTotal(arr.length);
      setContentType(data.content_type);

      for (let i = 0; i < arr.length; i++) {
        if (cancelRef.current) break;
        setPages(prev => [...prev, arr[i]]);
        setProcessed(i + 1);
        await new Promise(r => setTimeout(r, 120));
      }
      if (!cancelRef.current) setStatus('✅ Completed successfully');
    } catch (ex) {
      setStatus(`❌ ${ex.message}`);
    } finally {
      setProcessing(false);
    }
  }, []);

  const onCancel = () => {
    cancelRef.current = true;
    setProcessing(false);
    setStatus('❌ Canceled');
  };

  const onHome = () => {
    setPages([]);
    setContentType('');
    setProcessing(false);
    setProcessed(0);
    setTotal(0);
    setFileName('');
    setStatus('');
    setView('table');
    cancelRef.current = false;
  };

  const downloadPDF = useCallback(() => {
    const doc = new jsPDF();
    let y = 14;
    pages.forEach((pg, i) => {
      if (i > 0) { doc.addPage(); y = 14; }
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(11);
      if (contentType === 'table') {
        if (view === 'json') {
          const s = JSON.stringify(pg, null, 2);
          s.split('\n').forEach(line => {
            doc.text(line, 10, y, { maxWidth: 188 });
            y += 6; if (y > 280) { doc.addPage(); y = 14; }
          });
        } else if (view === 'flat') {
          (pg.flat_records || []).forEach(line => {
            doc.text(line, 10, y, { maxWidth: 188 });
            y += 6; if (y > 280) { doc.addPage(); y = 14; }
          });
        } else {
          const headers = pg.headers || [];
          const rows = (pg.rows || []).map(r => headers.map(h => r[h] ?? ''));
          doc.text(headers.join(' | '), 10, y, { maxWidth: 188 }); y += 6;
          rows.forEach(row => {
            doc.text(row.join(' | '), 10, y, { maxWidth: 188 });
            y += 6; if (y > 280) { doc.addPage(); y = 14; }
          });
        }
      } else {
        const s = String(pg);
        s.split('\n').forEach(line => {
          doc.text(line, 10, y, { maxWidth: 188 });
          y += 6; if (y > 280) { doc.addPage(); y = 14; }
        });
      }
      doc.setFontSize(8);
      doc.text(`Page ${i + 1}`, 200 - 10, 290 - 10, { align: 'right' });
    });
    doc.save(`${baseName}-ocr.pdf`);
  }, [pages, contentType, view, baseName]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', 'dark');
  }, []);

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brandbox">
          <img className="logo" src="/MAHI.LOGO-removebg-preview.png" alt="SIMCON Technologies" />
          <div className="brand">SIMCON OCR</div>
        </div>

        <div className="controls">
          <button className="btn home-btn" onClick={onHome} aria-label="Home">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path>
              <polyline points="9 22 9 12 15 12 15 22"></polyline>
            </svg>
          </button>

          <label className="btn primary upload-btn">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
              <polyline points="17 8 12 3 7 8"></polyline>
              <line x1="12" y1="3" x2="12" y2="15"></line>
            </svg>
            <input
              type="file"
              onChange={onUpload}
              accept="image/png,image/jpeg,image/gif,image/bmp,application/pdf"
              aria-label="Upload document"
            />
          </label>

          {fileName && (
            <div className="file-name muted">
              {fileName}
            </div>
          )}

          <button className="btn" onClick={downloadPDF} disabled={!pages.length || processing}>
            Export PDF
          </button>

          <div className="seg">
            <button className={`seg-btn ${view==='table'?'active':''}`} onClick={() => setView('table')}>Table</button>
            <button className={`seg-btn ${view==='json'?'active':''}`} onClick={() => setView('json')}>JSON</button>
            <button className={`seg-btn ${view==='flat'?'active':''}`} onClick={() => setView('flat')}>Flat</button>
          </div>

          <button className="btn danger" onClick={onCancel} disabled={!processing}>
            Cancel
          </button>
        </div>
      </header>

      <div className="content-wrapper">
        <main className="main">
          <section className="panel status-panel">
            <h2>Status</h2>
            <div className={`status ${status.startsWith('✅') ? 'ok' : status.startsWith('❌') ? 'bad' : ''}`}>
              {status || 'Ready'}
            </div>
            <Progress processed={processed} total={total || 1} label={processing ? 'Processing' : 'Completed'} />
          </section>

          <section className="panel output-panel">
            <h2>Output</h2>
            {contentType === 'table' ? (
              <>
                {view === 'table' && pages.map((p, idx) => (
                  <div key={idx} className="card">
                    <div className="card-head">Page {idx + 1}</div>
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            {(p.headers || []).map((h, i) => <th key={i}>{h}</th>)}
                          </tr>
                        </thead>
                        <tbody>
                          {(p.rows || []).map((r, i) => (
                            <tr key={i}>
                              {(p.headers || []).map((h, j) => <td key={`${i}-${j}`}>{r[h]}</td>)}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ))}
                {view === 'json' && pages.map((p, idx) => (
                  <pre key={idx} className="code">Page {idx + 1}{'\n'}{JSON.stringify(p, null, 2)}</pre>
                ))}
                {view === 'flat' && pages.map((p, idx) => (
                  <pre key={idx} className="code">Page {idx + 1}{'\n'}{(p.flat_records || []).join('\n')}</pre>
                ))}
              </>
            ) : (
              pages.map((t, idx) => (
                <pre key={idx} className="code">Page {idx + 1}{'\n'}{t}</pre>
              ))
            )}
            {!pages.length && !processing && <div className="muted placeholder">No output yet. Upload a file to begin.</div>}
          </section>
        </main>
      </div>

      <footer className="foot">© SIMCON Technologies</footer>
    </div>
  );
}