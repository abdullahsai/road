function bufferToBase64(buf) {
    let binary = "";
    const bytes = new Uint8Array(buf);
    for (let i = 0; i < bytes.length; i++) {
        binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
}

const DOC_PAGE_SIZE = 10;
let docReportsState = [];
let docCurrentPage = 1;

function docStatus(message, isError = false) {
    const el = document.getElementById('docStatus');
    el.textContent = message || '';
    el.classList.toggle('text-danger', !!isError);
    el.classList.toggle('text-muted', !isError);
}

function formatDocDate(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: '2-digit' });
}

function formatDocTotal(value) {
    const amount = Number(value);
    if (!Number.isFinite(amount)) return value ? String(value) : '';
    return amount.toFixed(2);
}

function reportActionsMarkup(id) {
    return `
        <button class="btn btn-sm btn-outline-primary download-btn" type="button" data-id="${id}">PDF</button>
        <a class="btn btn-sm btn-outline-secondary" href="/report?id=${id}">تعديل</a>
    `;
}

function bindReportActions(root) {
    root.querySelectorAll('button.download-btn').forEach(btn => {
        btn.addEventListener('click', () => downloadPdf(btn.dataset.id));
    });
}

function getDocPageCount() {
    return Math.max(1, Math.ceil(docReportsState.length / DOC_PAGE_SIZE));
}

function renderDocPagination() {
    const wrapper = document.getElementById('docPagination');
    const summary = document.getElementById('docPaginationSummary');
    const list = document.getElementById('docPaginationList');
    const total = docReportsState.length;
    const pageCount = getDocPageCount();

    if (total === 0 || pageCount === 1) {
        wrapper.hidden = true;
        list.innerHTML = '';
        summary.textContent = '';
        return;
    }

    const start = (docCurrentPage - 1) * DOC_PAGE_SIZE + 1;
    const end = Math.min(start + DOC_PAGE_SIZE - 1, total);
    wrapper.hidden = false;
    summary.textContent = `عرض ${start}-${end} من ${total}`;

    const pages = [];
    pages.push(`
        <li class="page-item${docCurrentPage === 1 ? ' disabled' : ''}">
            <button class="page-link" type="button" data-page="${docCurrentPage - 1}" aria-label="الصفحة السابقة">السابق</button>
        </li>
    `);
    for (let page = 1; page <= pageCount; page++) {
        pages.push(`
            <li class="page-item${page === docCurrentPage ? ' active' : ''}">
                <button class="page-link" type="button" data-page="${page}">${page}</button>
            </li>
        `);
    }
    pages.push(`
        <li class="page-item${docCurrentPage === pageCount ? ' disabled' : ''}">
            <button class="page-link" type="button" data-page="${docCurrentPage + 1}" aria-label="الصفحة التالية">التالي</button>
        </li>
    `);
    list.innerHTML = pages.join('');
    list.querySelectorAll('button[data-page]').forEach(button => {
        button.addEventListener('click', () => {
            const nextPage = Number(button.dataset.page);
            if (!Number.isFinite(nextPage) || nextPage < 1 || nextPage > pageCount || nextPage === docCurrentPage) return;
            docCurrentPage = nextPage;
            renderReportsPage();
        });
    });
}

function renderReportsPage() {
    const tbody = document.querySelector('#reportTable tbody');
    const cards = document.getElementById('reportCards');
    const startIndex = (docCurrentPage - 1) * DOC_PAGE_SIZE;
    const visibleReports = docReportsState.slice(startIndex, startIndex + DOC_PAGE_SIZE);
    tbody.innerHTML = '';
    cards.innerHTML = '';
    visibleReports.forEach(rep => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td>${rep.id}</td>
            <td>${rep.police_report || ''}</td>
            <td>${formatDocTotal(rep.total)}</td>
            <td>${formatDocDate(rep.created_at)}</td>
            <td>
                <div class="d-flex flex-wrap gap-2">
                    ${reportActionsMarkup(rep.id)}
                    <span class="photo-links d-inline-flex flex-wrap gap-2" data-id="${rep.id}"></span>
                </div>
            </td>
        `;
        tbody.appendChild(tr);
        const span = tr.querySelector('span.photo-links');
        loadPhotoLinks(rep.id, span);
    });
    cards.innerHTML = visibleReports.map(rep => `
        <article class="visit-archive-card">
            <div class="visit-archive-card__header">
                <span class="visit-archive-card__label">رقم التقرير</span>
                <span class="visit-archive-card__id">#${rep.id}</span>
            </div>
            <div class="visit-archive-card__meta">
                <span class="visit-archive-card__meta-label">المرجع</span>
                <span class="visit-archive-card__meta-value">${rep.police_report || '-'}</span>
            </div>
            <div class="visit-archive-card__meta">
                <span class="visit-archive-card__meta-label">المجموع الكلي</span>
                <span class="visit-archive-card__meta-value">${formatDocTotal(rep.total)}</span>
            </div>
            <div class="visit-archive-card__meta">
                <span class="visit-archive-card__meta-label">التاريخ</span>
                <span class="visit-archive-card__meta-value">${formatDocDate(rep.created_at) || '-'}</span>
            </div>
            <div class="visit-archive-card__meta">
                <span class="visit-archive-card__meta-label">الملفات</span>
                <span class="visit-archive-card__meta-value photo-links" data-id="${rep.id}"></span>
            </div>
            <div class="visit-archive-card__actions">
                ${reportActionsMarkup(rep.id)}
            </div>
        </article>
    `).join('');
    bindReportActions(tbody);
    bindReportActions(cards);
    cards.querySelectorAll('.photo-links').forEach(span => {
        loadPhotoLinks(span.dataset.id, span);
    });
    renderDocPagination();
    docStatus(docReportsState.length ? '' : 'لا توجد تقارير محفوظة بعد');
}

async function loadReports() {
    docStatus('جارٍ تحميل التقارير...');
    const res = await fetch('/api/report/all');
    if (!res.ok) {
        docStatus('تعذر تحميل التقارير', true);
        return;
    }
    docReportsState = await res.json();
    docCurrentPage = 1;
    renderReportsPage();
}

async function downloadPdf(id) {
    const res = await fetch(`/api/report/${id}`);
    const data = await res.json();
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF();
    const fontRes = await fetch('/amiri.ttf');
    const fontBuf = await fontRes.arrayBuffer();
    const base64 = bufferToBase64(fontBuf);
    doc.addFileToVFS('amiri.ttf', base64);
    doc.addFont('amiri.ttf', 'Amiri', 'normal');
    doc.setFont('Amiri');
    try {
        const logoRes = await fetch('/logo.png');
        const logoBuf = await logoRes.arrayBuffer();
        const logoBase64 = bufferToBase64(logoBuf);
        doc.addImage('data:image/png;base64,' + logoBase64, 'PNG', 160, 10, 30, 30);
    } catch (e) {
        console.warn('logo missing or failed to load');
    }
    doc.setFontSize(16);
    doc.text('إستمارة تقييم أضرار', 105, 20, { align: 'center' });
    doc.setFontSize(12);
    const headerRows = [
        ['رقم التقرير', String(id)],
        ['التاريخ', new Date(data.created_at).toLocaleDateString('en-GB')],
        ['المشرف / المهندس', data.supervisor || ''],
        ['رقم مرجع الشرطة', data.police_report || ''],
        ['اسم الطريق', data.street || ''],
        ['الولاية', data.state || ''],
        ['وصف موقع الحادث', data.location || ''],
        ['الإحداثيات', data.coordinates || ''],
        ['الملاحظات', data.notes || '']
    ];
    const startX = 10;
    const labelW = 60;
    const valueW = 130;
    const verticalPad = 0.5;
    const horizontalPad = 3;
    let y = 45;
    const lineH = 6;
    headerRows.forEach(([label, value]) => {
        const labelLines = doc.splitTextToSize(label, labelW - horizontalPad * 2);
        const valueLines = doc.splitTextToSize(value, valueW - horizontalPad * 2);
        const lines = Math.max(labelLines.length, valueLines.length);
        const rowH = lines * lineH + verticalPad * 2;
        doc.rect(startX, y, valueW, rowH);
        doc.rect(startX + valueW, y, labelW, rowH);
        labelLines.forEach((ln, idx) => {
            const lineY = y + rowH / 2 + (idx - (labelLines.length - 1) / 2) * lineH;
            doc.text(ln, startX + valueW + labelW - horizontalPad, lineY, { align: 'right', baseline: 'middle' });
        });
        valueLines.forEach((ln, idx) => {
            const lineY = y + rowH / 2 + (idx - (valueLines.length - 1) / 2) * lineH;
            doc.text(ln, startX + valueW - horizontalPad, lineY, { align: 'right', baseline: 'middle' });
        });
        y += rowH;
    });
    y += 5;
    doc.setLineWidth(0.8);
    doc.line(10, y, 200, y);
    doc.setLineWidth(0.200025);
    y += 5;

    // Adjust column widths: shrink quantity, cost, unit and total columns
    // each by 5% and add the freed space to the description column.
    const tableW = 200;
    const colWTotal = 28 * 0.95; // 5% smaller
    const colWUnit = 27 * 0.95; // 5% smaller
    const colWCost = 24 * 0.95; // 5% smaller
    const colWQty = 21 * 0.95; // 5% smaller
    const colWDesc = tableW - (colWTotal + colWUnit + colWCost + colWQty);
    const itemStartX = (doc.internal.pageSize.getWidth() - tableW) / 2;

    function drawItemRow(desc, qty, cost, unit, total) {
        // jsPDF calculates line widths before applying Arabic shaping which can
        // cause premature wrapping. Process the text first so the split widths
        // match what will be rendered.
        const processed = doc.processArabic ? doc.processArabic(desc) : desc;
        const descLines = doc.splitTextToSize(processed, colWDesc - horizontalPad * 2);
        const lines = Math.max(descLines.length, 1);
        const rowH = lines * lineH + verticalPad * 2;
        doc.rect(itemStartX, y, colWTotal, rowH);
        doc.rect(itemStartX + colWTotal, y, colWUnit, rowH);
        doc.rect(itemStartX + colWTotal + colWUnit, y, colWCost, rowH);
        doc.rect(itemStartX + colWTotal + colWUnit + colWCost, y, colWQty, rowH);
        doc.rect(itemStartX + colWTotal + colWUnit + colWCost + colWQty, y, colWDesc, rowH);
        const baseY = y + rowH / 2;
        doc.text(total, itemStartX + colWTotal - horizontalPad, baseY, { align: 'right', baseline: 'middle' });
        doc.text(unit, itemStartX + colWTotal + colWUnit - horizontalPad, baseY, { align: 'right', baseline: 'middle' });
        doc.text(cost, itemStartX + colWTotal + colWUnit + colWCost - horizontalPad, baseY, { align: 'right', baseline: 'middle' });
        doc.text(qty, itemStartX + colWTotal + colWUnit + colWCost + colWQty - horizontalPad, baseY, { align: 'right', baseline: 'middle' });
        descLines.forEach((ln, idx) => {
            const lineY = y + rowH / 2 + (idx - (descLines.length - 1) / 2) * lineH;
            // Pass `true` as isInputVisual so jsPDF doesn't reprocess the text
            // and potentially change its width again.
            doc.text(ln, itemStartX + tableW - horizontalPad, lineY, { align: 'right', baseline: 'middle' }, 0, 0, true);
        });
        y += rowH;
    }

    if (data.items.length === 0) {
        doc.text('لا يوجد أضرار', 105, y + 4, { align: 'center' });
        y += 8;
    } else {
        drawItemRow('الوصف', 'الكمية', 'التكلفة', 'الوحدة', 'المجموع');
        data.items.forEach(it => {
            drawItemRow(it.description, String(it.quantity), it.cost.toFixed(2), it.unit, it.line_total.toFixed(2));
            if (y > 270) {
                doc.addPage();
                y = 20;
            }
        });
        y += 8;
        doc.text(`المجموع الكلي: OMR${data.total.toFixed(2)}`, 200 - 10, y, { align: 'right' });
    }

    // Add supervisor title, signing line and signature centered at the bottom
    try {
        const sigRes = await fetch('/sig.png');
        if (sigRes.ok) {
            const sigBuf = await sigRes.arrayBuffer();
            const sigBase64 = bufferToBase64(sigBuf);
            const pageWidth = doc.internal.pageSize.getWidth();
            const pageHeight = doc.internal.pageSize.getHeight();
            const sigW = 30;
            const sigH = 15;
            const centerX = pageWidth / 2;
            const sigX = centerX - sigW / 2;
            const sigY = pageHeight - sigH - 10;

            // Text above the signature
            const textY = sigY - 8;
            doc.text('المشرف / المهندس', centerX, textY, { align: 'center' });

            // Thick signing line
            const lineY = sigY - 3;
            doc.setLineWidth(1);
            doc.line(centerX - sigW / 2, lineY, centerX + sigW / 2, lineY);
            doc.setLineWidth(0.200025);

            // Signature image
            doc.addImage('data:image/png;base64,' + sigBase64, 'PNG', sigX, sigY, sigW, sigH);
        }
    } catch (e) {
        console.warn('signature missing or failed to load');
    }

    doc.save(`report-${id}.pdf`);
}

async function loadPhotoLinks(id, container) {
    try {
        const res = await fetch(`/api/report/${id}/photos`);
        if (!res.ok) return;
        const urls = await res.json();
        container.textContent = '';
        if (!urls.length) {
            container.textContent = '-';
            return;
        }
        urls.forEach((url, idx) => {
            const a = document.createElement('a');
            a.href = url;
            a.className = 'btn btn-sm btn-outline-secondary ms-1';
            a.textContent = `صورة${idx + 1}`;
            a.target = '_blank';
            a.download = '';
            container.appendChild(a);
        });
    } catch (e) {
        console.warn('failed to load photos');
    }
}

window.addEventListener('DOMContentLoaded', loadReports);
