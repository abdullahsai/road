function archiveStatus(message, isError = false) {
    const el = document.getElementById('archiveStatus');
    el.textContent = message || '';
    el.classList.toggle('text-danger', !!isError);
    el.classList.toggle('text-muted', !isError);
}

const VISIT_REPORTS_PAGE_SIZE = 10;
let visitReportsState = [];
let visitReportsCurrentPage = 1;

function formatArchiveDate(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleDateString('en-GB');
}

function archiveActionsMarkup(id) {
    return `
        <a class="btn btn-sm btn-outline-secondary" href="/visit-report?id=${id}">تعديل</a>
        <button class="btn btn-sm btn-outline-primary" type="button" data-action="pdf" data-id="${id}">PDF</button>
        <button class="btn btn-sm btn-outline-danger" type="button" data-action="delete" data-id="${id}">حذف</button>
    `;
}

function bindArchiveActions(root) {
    root.querySelectorAll('[data-action="pdf"]').forEach(button => {
        button.addEventListener('click', () => downloadVisitPdf(button.dataset.id));
    });
    root.querySelectorAll('[data-action="delete"]').forEach(button => {
        button.addEventListener('click', () => deleteVisitReport(button.dataset.id));
    });
}

async function downloadVisitPdf(id) {
    archiveStatus('جارٍ تجهيز ملف PDF...');
    const res = await fetch(`/api/visit-report/${id}`);
    const data = await res.json();
    await generateVisitReportPdf(data, {
        fileName: `visit-report-${id}.pdf`
    });
    archiveStatus('تم تنزيل PDF');
}

async function deleteVisitReport(id) {
    const confirmed = window.confirm('سيتم حذف التقرير نهائيًا. هل تريد المتابعة؟');
    if (!confirmed) return;
    const res = await fetch(`/api/visit-report/${id}`, { method: 'DELETE' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        archiveStatus(data.error || 'فشل حذف التقرير', true);
        return;
    }
    await loadVisitReports(false);
    archiveStatus('تم حذف التقرير');
}

function getVisitReportsPageCount() {
    return Math.max(1, Math.ceil(visitReportsState.length / VISIT_REPORTS_PAGE_SIZE));
}

function renderVisitReportsPagination() {
    const wrapper = document.getElementById('visitReportsPagination');
    const summary = document.getElementById('visitReportsPaginationSummary');
    const list = document.getElementById('visitReportsPaginationList');
    const total = visitReportsState.length;
    const pageCount = getVisitReportsPageCount();

    if (total === 0 || pageCount === 1) {
        wrapper.hidden = true;
        list.innerHTML = '';
        summary.textContent = '';
        return;
    }

    const start = (visitReportsCurrentPage - 1) * VISIT_REPORTS_PAGE_SIZE + 1;
    const end = Math.min(start + VISIT_REPORTS_PAGE_SIZE - 1, total);
    wrapper.hidden = false;
    summary.textContent = `عرض ${start}-${end} من ${total}`;

    const pages = [];
    pages.push(`
        <li class="page-item${visitReportsCurrentPage === 1 ? ' disabled' : ''}">
            <button class="page-link" type="button" data-page="${visitReportsCurrentPage - 1}" aria-label="الصفحة السابقة">السابق</button>
        </li>
    `);
    for (let page = 1; page <= pageCount; page++) {
        pages.push(`
            <li class="page-item${page === visitReportsCurrentPage ? ' active' : ''}">
                <button class="page-link" type="button" data-page="${page}">${page}</button>
            </li>
        `);
    }
    pages.push(`
        <li class="page-item${visitReportsCurrentPage === pageCount ? ' disabled' : ''}">
            <button class="page-link" type="button" data-page="${visitReportsCurrentPage + 1}" aria-label="الصفحة التالية">التالي</button>
        </li>
    `);
    list.innerHTML = pages.join('');
    list.querySelectorAll('button[data-page]').forEach(button => {
        button.addEventListener('click', () => {
            const nextPage = Number(button.dataset.page);
            if (!Number.isFinite(nextPage) || nextPage < 1 || nextPage > pageCount || nextPage === visitReportsCurrentPage) return;
            visitReportsCurrentPage = nextPage;
            renderVisitReportsPage();
        });
    });
}

function renderVisitReportsPage() {
    const tbody = document.querySelector('#visitReportsTable tbody');
    const cards = document.getElementById('visitReportsCards');
    const startIndex = (visitReportsCurrentPage - 1) * VISIT_REPORTS_PAGE_SIZE;
    const visibleRows = visitReportsState.slice(startIndex, startIndex + VISIT_REPORTS_PAGE_SIZE);
    tbody.innerHTML = '';
    visibleRows.forEach(row => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td>${row.id}</td>
            <td>${row.project_name || ''}</td>
            <td>${row.contractor || ''}</td>
            <td>${formatArchiveDate(row.visit_date)}</td>
            <td>${formatArchiveDate(row.updated_at)}</td>
            <td>
                <div class="d-flex flex-wrap gap-2">
                    ${archiveActionsMarkup(row.id)}
                </div>
            </td>
        `;
        tbody.appendChild(tr);
    });
    cards.innerHTML = visibleRows.map(row => `
        <article class="visit-archive-card">
            <div class="visit-archive-card__header">
                <span class="visit-archive-card__label">رقم التقرير</span>
                <span class="visit-archive-card__id">#${row.id}</span>
            </div>
            <div class="visit-archive-card__project">${row.project_name || 'بدون اسم مشروع'}</div>
            <div class="visit-archive-card__meta">
                <span class="visit-archive-card__meta-label">المقاول</span>
                <span class="visit-archive-card__meta-value">${row.contractor || '-'}</span>
            </div>
            <div class="visit-archive-card__meta">
                <span class="visit-archive-card__meta-label">تاريخ الزيارة</span>
                <span class="visit-archive-card__meta-value">${formatArchiveDate(row.visit_date) || '-'}</span>
            </div>
            <div class="visit-archive-card__meta">
                <span class="visit-archive-card__meta-label">آخر تحديث</span>
                <span class="visit-archive-card__meta-value">${formatArchiveDate(row.updated_at) || '-'}</span>
            </div>
            <div class="visit-archive-card__actions">
                ${archiveActionsMarkup(row.id)}
            </div>
        </article>
    `).join('');
    bindArchiveActions(tbody);
    bindArchiveActions(cards);
    renderVisitReportsPagination();
    archiveStatus(visitReportsState.length ? '' : 'لا توجد تقارير محفوظة بعد');
}

async function loadVisitReports(resetPage = true) {
    archiveStatus('جارٍ تحميل الأرشيف...');
    const res = await fetch('/api/visit-report');
    if (!res.ok) {
        archiveStatus('تعذر تحميل الأرشيف', true);
        return;
    }
    visitReportsState = await res.json();
    const pageCount = getVisitReportsPageCount();
    visitReportsCurrentPage = resetPage ? 1 : Math.min(visitReportsCurrentPage, pageCount);
    renderVisitReportsPage();
}

window.addEventListener('DOMContentLoaded', loadVisitReports);
