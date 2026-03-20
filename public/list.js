function bufferToBase64(buf) {
    let binary = "";
    const bytes = new Uint8Array(buf);
    for (let i = 0; i < bytes.length; i++) {
        binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
}

function groupByDate(entries) {
    const map = new Map();
    entries.forEach(e => { map.set(e.damage_date, map.get(e.damage_date) || []); map.get(e.damage_date).push(e); });
    return map;
}

async function loadEntries() {
    const res = await fetch('/api/generic');
    const entries = await res.json();
    const grouped = groupByDate(entries);
    const tbody = document.querySelector('#dateTable tbody');
    tbody.innerHTML = '';
    Array.from(grouped.entries())
        .sort((a, b) => new Date(b[0]) - new Date(a[0]))
        .forEach(([date, list]) => {
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td>${date || ''}</td>
                <td>${list.length}</td>
                <td><button class="btn btn-sm btn-outline-primary" data-date="${date}">تنزيل PDF</button></td>
            `;
            tbody.appendChild(tr);
            tr.querySelector('button').addEventListener('click', () => downloadPdf(date, list));
        });
}

async function ensureFont(doc) {
    try {
        const fontRes = await fetch('/amiri.ttf');
        const fontBuf = await fontRes.arrayBuffer();
        const base64 = bufferToBase64(fontBuf);
        doc.addFileToVFS('amiri.ttf', base64);
        doc.addFont('amiri.ttf', 'Amiri', 'normal');
        doc.setFont('Amiri');
    } catch (e) {
        console.warn('failed to load font');
    }
}

async function fetchFirstPhoto(entryId) {
    try {
        const res = await fetch(`/api/generic/${entryId}/photos`);
        if (!res.ok) return null;
        const urls = await res.json();
        if (!urls || urls.length === 0) return null;
        const imgRes = await fetch(urls[0]);
        const buf = await imgRes.arrayBuffer();
        const b64 = bufferToBase64(buf);
        const ext = urls[0].toLowerCase().endsWith('png') ? 'png' : 'jpeg';
        return { dataUrl: `data:image/${ext};base64,${b64}` };
    } catch {
        return null;
    }
}

async function downloadPdf(date, list) {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF();
    await ensureFont(doc);

    try {
        const logoRes = await fetch('/logo.png');
        const logoBuf = await logoRes.arrayBuffer();
        const logoBase64 = bufferToBase64(logoBuf);
        doc.addImage('data:image/png;base64,' + logoBase64, 'PNG', 160, 10, 30, 30);
    } catch (e) {
        console.warn('logo missing');
    }

    doc.setFontSize(16);
    doc.text('تقرير الأضرار', 105, 20, { align: 'center' });
    doc.setFontSize(12);
    doc.text(`التاريخ: ${date}`, 10, 30, { align: 'left' });

    // Preload first photo for each entry
    const photos = await Promise.all(list.map(e => fetchFirstPhoto(e.id)));

    const margin = 10;
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const contentW = pageW - margin * 2;
    let y = 40;
    const newPageY = 20;
    const lineH = 6;
    const pad = 3;

    list.forEach((entry, idx) => {
        const photo = photos[idx];
        const infoW = contentW * 0.55;
        const photoW = contentW - infoW;
        const labelW = infoW * 0.4;
        const valueW = infoW - labelW;
        // RTL: photo on the left, particulars in the middle, labels on the right
        const photoX = margin;
        const valueX = photoX + photoW;
        const labelX = valueX + valueW;
        const xRight = margin + contentW;
        const detailX = margin;

        const rows = [
            ['الرقم', entry.id ?? ''],
            ['اسم الشارع', entry.street || ''],
            ['نوع الضرر', entry.damage_type || ''],
            ['إحداثيات', entry.coordinates || ''],
            ['تاريخ البلاغ', entry.damage_date || '']
        ];

        const detailsText = Array.isArray(entry.damage_details) ? entry.damage_details.join(' - ') : '';
        const detailLines = doc.splitTextToSize(detailsText, contentW - pad * 2);
        const detailH = detailLines.length * lineH + pad * 2;
        const notesText = entry.notes || '';
        const noteLines = doc.splitTextToSize(notesText, contentW - pad * 2);
        const noteH = Math.max(lineH + pad * 2, noteLines.length * lineH + pad * 2);
        const labelLines = rows.map(([l]) => doc.splitTextToSize(l, labelW - pad * 2));
        const valueLines = rows.map(([, v]) => doc.splitTextToSize(v, valueW - pad * 2));
        const maxLines = Math.max(
            ...rows.map((_, i) => Math.max(labelLines[i].length, valueLines[i].length))
        );
        const infoH = maxLines * lineH + pad * 2;
        const photoH = 50;
        const row1H = Math.max(infoH, photoH);
        const entryHeight = row1H + detailH + noteH + 6;

        if (y + entryHeight > pageH - margin) {
            doc.addPage();
            y = newPageY;
        }

        // First row: info (labels + values) + photo
        doc.rect(labelX, y, labelW, row1H);
        doc.rect(valueX, y, valueW, row1H);
        doc.rect(photoX, y, photoW, row1H);

        rows.forEach((_, i) => {
            const baseY = y + row1H / 2 + (i - (rows.length - 1) / 2) * lineH;
            labelLines[i].forEach((ln, idxLn) => {
                const lineY = baseY + (idxLn - (labelLines[i].length - 1) / 2) * lineH;
                doc.text(ln, labelX + labelW - pad, lineY, { align: 'right', baseline: 'middle' }, 0, 0, true);
            });
            valueLines[i].forEach((ln, idxLn) => {
                const lineY = baseY + (idxLn - (valueLines[i].length - 1) / 2) * lineH;
                doc.text(ln, valueX + valueW - pad, lineY, { align: 'right', baseline: 'middle' }, 0, 0, true);
            });
        });

        if (photo && photo.dataUrl) {
            const aspect = 4 / 3;
            let drawW = photoW - pad * 2;
            let drawH = drawW / aspect;
            if (drawH > row1H - pad * 2) {
                drawH = row1H - pad * 2;
                drawW = drawH * aspect;
            }
            const imgX = photoX + (photoW - drawW) / 2;
            const imgY = y + (row1H - drawH) / 2;
            doc.addImage(photo.dataUrl, 'JPEG', imgX, imgY, drawW, drawH);
        } else {
            doc.text('لا توجد صورة', photoX + photoW / 2, y + row1H / 2, { align: 'center', baseline: 'middle' });
        }

        y += row1H;

        // Second row: details
        doc.rect(detailX, y, contentW, detailH);
        detailLines.forEach((ln, i) => {
            const lineY = y + detailH / 2 + (i - (detailLines.length - 1) / 2) * lineH;
            doc.text(ln, detailX + contentW - pad, lineY, { align: 'right', baseline: 'middle' }, 0, 0, true);
        });

        y += detailH;

        // Third row: notes
        doc.rect(detailX, y, contentW, noteH);
        noteLines.forEach((ln, i) => {
            const lineY = y + noteH / 2 + (i - (noteLines.length - 1) / 2) * lineH;
            doc.text(ln, detailX + contentW - pad, lineY, { align: 'right', baseline: 'middle' }, 0, 0, true);
        });

        y += noteH + 6;
    });

    doc.save(`damages-${date || 'unknown'}.pdf`);
}

window.addEventListener('DOMContentLoaded', loadEntries);
