import os
import tempfile
import logging
from flask import Flask, request, jsonify
from flask_cors import CORS, cross_origin
from doctr.io import DocumentFile
from doctr.models import ocr_predictor

app = Flask(__name__)

# Allowed dev origins
ALLOWED_ORIGINS = ["http://localhost:3000", "http://127.0.0.1:3000"]

# CORS config
CORS(
    app,
    resources={r"/ocr": {"origins": ALLOWED_ORIGINS}},
    supports_credentials=False
)

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("ocr-api")

# Load OCR model
try:
    model = ocr_predictor(pretrained=True)
    logger.info("docTR model ready")
except Exception:
    logger.exception("Failed to load OCR model")
    raise

# ----------------- Helper Functions -----------------

def collect_word_items(page):
    items = []
    for block in page.blocks:
        for line in block.lines:
            for w in line.words:
                if getattr(w, "value", None) and getattr(w, "geometry", None):
                    (x0, y0), (x1, y1) = w.geometry
                    items.append({
                        "text": w.value.strip(),
                        "x0": x0, "x1": x1,
                        "y0": y0, "y1": y1,
                        "xc": (x0 + x1) / 2,
                        "yc": (y0 + y1) / 2
                    })
    items.sort(key=lambda t: (t["yc"], t["xc"]))
    return items

def group_rows(items, tol_y=0.009):
    rows = []
    for it in items:
        if not rows or abs(rows[-1]["yc"] - it["yc"]) > tol_y:
            rows.append({"yc": it["yc"], "cells": [it]})
        else:
            rows[-1]["cells"].append(it)
            rows[-1]["yc"] = (rows[-1]["yc"] + it["yc"]) / 2
    for r in rows:
        r["cells"].sort(key=lambda c: c["x0"])
    return rows

def choose_header_index(rows):
    if not rows:
        return 0
    end = min(6, len(rows))
    best = 0
    best_count = len(rows[0]["cells"])
    for i in range(1, end):
        if len(rows[i]["cells"]) >= best_count:
            best = i
            best_count = len(rows[i]["cells"])
    return best

def infer_cut_positions(header_cells):
    cuts = [(c["x0"] + c["x1"]) / 2 for c in header_cells]
    cuts.sort()
    return cuts

def assign_words_to_columns(words, cuts):
    cols = [[] for _ in cuts]
    for w in words:
        idx = min(range(len(cuts)), key=lambda j: abs(((w["x0"] + w["x1"]) / 2) - cuts[j]))
        cols[idx].append(w["text"])
    return [" ".join(col).strip() for col in cols]

def normalize_headers(hdrs):
    out = []
    for i, h in enumerate(hdrs):
        t = " ".join((h or "").split())
        if not t:
            t = f"col_{i+1}"
        out.append(t)
    return out

def is_table_like(pages):
    table_threshold = 0.5
    consistent, total_linesets = 0, 0
    for page in pages or []:
        lens = [len(line.words) for block in page.blocks for line in block.lines if len(line.words) > 1]
        if not lens:
            continue
        mode_len = max(set(lens), key=lens.count)
        consistent += sum(1 for L in lens if abs(L - mode_len) <= 1) / len(lens)
        total_linesets += 1
    if total_linesets == 0:
        return False
    return (consistent / total_linesets) > table_threshold

def page_table_to_json_and_flat(page):
    items = collect_word_items(page)
    rows = group_rows(items)
    if not rows:
        return {"headers": [], "rows": [], "flat_records": []}

    h_idx = choose_header_index(rows)
    cuts = infer_cut_positions(rows[h_idx]["cells"])
    raw_headers = assign_words_to_columns(rows[h_idx]["cells"], cuts)
    headers = normalize_headers(raw_headers)

    records = []
    flat_records = []

    for i, r in enumerate(rows):
        if i <= h_idx:
            continue
        vals = assign_words_to_columns(r["cells"], cuts)
        if len(vals) < len(headers):
            vals += [""] * (len(headers) - len(vals))
        vals = vals[:len(headers)]

        obj = {headers[j]: vals[j] for j in range(len(headers))}
        if any(v for v in obj.values()):
            records.append(obj)
            first = vals[0] if vals else ""
            rest = vals[1:]
            flat = f"{first}{{{','.join(rest)}}}"
            flat_records.append(flat)

    return {"headers": headers, "rows": records, "flat_records": flat_records}

# ----------------- Routes -----------------

@app.after_request
def add_cors_headers(response):
    origin = request.headers.get("Origin")
    if origin in ALLOWED_ORIGINS:
        response.headers.setdefault("Access-Control-Allow-Origin", origin)
        response.headers.setdefault("Vary", "Origin")
        response.headers.setdefault("Access-Control-Allow-Methods", "GET,POST,OPTIONS")
        response.headers.setdefault("Access-Control-Allow-Headers", "Content-Type,Authorization")
    return response

@app.route('/ocr', methods=['POST', 'OPTIONS'])
@cross_origin(origins=ALLOWED_ORIGINS,
              methods=['POST', 'OPTIONS'],
              allow_headers=['Content-Type', 'Authorization'])
def ocr_route():
    if request.method == 'OPTIONS':
        return ('', 200)

    if 'file' not in request.files:
        return jsonify({"error": "No file uploaded"}), 400

    file = request.files['file']
    fname = (file.filename or "").lower()

    if not (fname.endswith('.pdf') or fname.endswith(('.png', '.jpg', '.jpeg', '.gif', '.bmp'))):
        return jsonify({"error": "Unsupported file type"}), 400

    try:
        # FIXED: Convert uploaded file to bytes
        file_bytes = file.read()

        if fname.endswith('.pdf'):
            doc = DocumentFile.from_pdf(file_bytes)
        else:
            doc = DocumentFile.from_images(file_bytes)

        result = model(doc)
        exported = result.export()
        pages = result.pages

        if not pages:
            return jsonify({"error": "No pages extracted"}), 400

        # Table detection
        if is_table_like(pages):
            out_pages = [page_table_to_json_and_flat(p) for p in pages]
            return jsonify({"content_type": "table", "pages": out_pages})

        # Text extraction
        texts = []
        for page in exported.get('pages', []):
            lines = []
            for block in page.get('blocks', []):
                for line in block.get('lines', []):
                    words = [w.get('value') for w in line.get('words', []) if w.get('value')]
                    if words:
                        lines.append(' '.join(words))
            texts.append('\n'.join(lines))

        return jsonify({"content_type": "text", "pages": texts})

    except Exception as e:
        logger.exception("OCR processing failed")
        return jsonify({"error": f"OCR processing failed: {str(e)}"}), 500

@app.route('/', methods=['GET'])
def home():
    return '✅ OCR API online'

if __name__ == '__main__':
    app.run(host='0.0.0.0', port=5000, debug=True)
