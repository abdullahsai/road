const VISIT_SITE_CHECK_LABELS = [
    'اكتمال الطاقم الفني في الموقع',
    'عدد المعدات في الموقع',
    'تنفيذ ملاحظات الزيارة الميدانية السابقة',
    'منهجية تنفيذ الأعمال',
    'اتباع تعليمات الأمن والسلامة',
    'طريقة التخلص من مخلفات البناء',
    'صرف المستحقات المالية للمقاولين من الباطن',
    'الالتزام بتنفيذ أوامر العمل حسب المدة المحددة'
];

let visitEditingId = null;
const attendeesState = [];
const workItemsState = [];

function formatVisitStatusTime(date = new Date()) {
    return new Intl.DateTimeFormat('ar', {
        hour: 'numeric',
        minute: '2-digit'
    }).format(date);
}

function visitStatus(message, kind = 'info', meta = '') {
    const el = document.getElementById('formStatus');
    const messageEl = document.getElementById('formStatusMessage');
    const metaEl = document.getElementById('formStatusMeta');
    if (!message) {
        el.hidden = true;
        el.removeAttribute('data-state');
        el.setAttribute('aria-live', 'polite');
        messageEl.textContent = '';
        metaEl.textContent = '';
        metaEl.hidden = true;
        return;
    }
    el.hidden = false;
    el.dataset.state = kind;
    el.setAttribute('aria-live', kind === 'error' ? 'assertive' : 'polite');
    messageEl.textContent = message;
    metaEl.textContent = meta || '';
    metaEl.hidden = !meta;
}

function createCardFromTemplate(templateId) {
    return document.getElementById(templateId).content.firstElementChild.cloneNode(true);
}

function setFields(root, values) {
    Object.entries(values).forEach(([field, value]) => {
        const input = root.querySelector(`[data-field="${field}"]`);
        if (input) input.value = value || '';
    });
}

function getFields(root, fields) {
    const result = {};
    fields.forEach(field => {
        const input = root.querySelector(`[data-field="${field}"]`);
        result[field] = input ? input.value.trim() : '';
    });
    return result;
}

function renderAttendees() {
    const container = document.getElementById('attendeesList');
    container.innerHTML = '';
    attendeesState.forEach((attendee, index) => {
        const item = createCardFromTemplate('attendeeItemTemplate');
        item.querySelector('[data-field="attendee_name"]').textContent = attendee.attendee_name || '';
        item.querySelector('[data-field="job_title"]').textContent = attendee.job_title || '';
        item.querySelector('[data-action="remove"]').addEventListener('click', () => {
            attendeesState.splice(index, 1);
            renderAttendees();
        });
        container.appendChild(item);
    });
    container.classList.toggle('is-empty', attendeesState.length === 0);
}

function clearAttendeeInputs() {
    document.getElementById('attendeeNameInput').value = '';
    document.getElementById('attendeeJobInput').value = '';
}

function addAttendee() {
    const attendeeName = document.getElementById('attendeeNameInput').value.trim();
    const jobTitle = document.getElementById('attendeeJobInput').value.trim();
    if (!attendeeName && !jobTitle) {
        visitStatus('أدخل اسم الحاضر أو المسمى الوظيفي أولاً', 'error');
        return;
    }
    attendeesState.push({
        attendee_name: attendeeName,
        job_title: jobTitle,
        attendance_status: ''
    });
    clearAttendeeInputs();
    renderAttendees();
    visitStatus('');
}

function addSiteCheckRow(values = {}, index = 0) {
    const card = createCardFromTemplate('siteCheckTemplate');
    const label = values.label || VISIT_SITE_CHECK_LABELS[index] || '';
    card.dataset.label = label;
    card.querySelector('[data-role="label"]').textContent = `${index + 1}. ${label}`;
    card.querySelector('[data-field="notes"]').value = values.notes || '';
    const resultInput = card.querySelector('[data-field="result"]');
    const chipButtons = Array.from(card.querySelectorAll('[data-value]'));

    function applySiteCheckSelection(value) {
        const normalized = value === 'yes' || value === 'no' ? value : '';
        resultInput.value = normalized;
        chipButtons.forEach(button => {
            const isSelected = button.dataset.value === normalized;
            button.classList.toggle('is-selected', isSelected);
            button.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
        });
    }

    chipButtons.forEach(button => {
        button.addEventListener('click', () => {
            const nextValue = resultInput.value === button.dataset.value ? '' : button.dataset.value;
            applySiteCheckSelection(nextValue);
        });
    });

    applySiteCheckSelection(values.result || '');
    document.getElementById('siteChecksList').appendChild(card);
}

function renderWorkItems() {
    const container = document.getElementById('workItemsList');
    container.innerHTML = '';
    workItemsState.forEach((item, index) => {
        const summary = createCardFromTemplate('workItemSummaryTemplate');
        summary.querySelector('[data-field="work_description"]').textContent = item.work_description || 'بدون وصف';
        summary.querySelector('[data-field="work_order_date"]').textContent = item.work_order_date || '';
        summary.querySelector('[data-field="work_duration"]').textContent = item.work_duration || '';
        summary.querySelector('[data-field="execution_status"]').textContent = item.execution_status || '';
        summary.querySelector('[data-field="quality_status"]').textContent = item.quality_status || '';
        summary.querySelector('[data-field="notes"]').textContent = item.notes || '';
        summary.querySelector('[data-action="remove"]').addEventListener('click', () => {
            workItemsState.splice(index, 1);
            renderWorkItems();
        });
        container.appendChild(summary);
    });
}

function clearWorkItemInputs() {
    document.getElementById('workDescriptionInput').value = '';
    document.getElementById('workOrderDateInput').value = '';
    document.getElementById('workDurationInput').value = '';
    document.getElementById('executionStatusInput').value = '';
    document.getElementById('qualityStatusInput').value = '';
    document.getElementById('workNotesInput').value = '';
}

function addWorkItem() {
    const item = {
        work_description: document.getElementById('workDescriptionInput').value.trim(),
        work_order_date: document.getElementById('workOrderDateInput').value,
        work_duration: document.getElementById('workDurationInput').value.trim(),
        execution_status: document.getElementById('executionStatusInput').value,
        quality_status: document.getElementById('qualityStatusInput').value,
        notes: document.getElementById('workNotesInput').value.trim()
    };
    if (!item.work_description && !item.work_order_date && !item.work_duration && !item.execution_status && !item.quality_status && !item.notes) {
        visitStatus('أدخل تفاصيل العمل أولاً', 'error');
        return;
    }
    workItemsState.push(item);
    clearWorkItemInputs();
    renderWorkItems();
    visitStatus('');
}

function clearVisitHeaderInputs() {
    document.getElementById('contractor').value = '';
    document.getElementById('projectName').value = '';
    document.getElementById('visitDate').value = '';
    document.getElementById('generalNotes').value = '';
}

function resetVisitReportForm() {
    clearVisitHeaderInputs();

    attendeesState.length = 0;
    renderAttendees();
    clearAttendeeInputs();

    const siteChecksList = document.getElementById('siteChecksList');
    siteChecksList.innerHTML = '';
    VISIT_SITE_CHECK_LABELS.forEach((label, index) => addSiteCheckRow({ label }, index));

    workItemsState.length = 0;
    renderWorkItems();
    clearWorkItemInputs();

    visitEditingId = null;
    window.history.replaceState({}, '', '/visit-report');
}

function collectPayload() {
    const siteChecks = Array.from(document.querySelectorAll('#siteChecksList .visit-card')).map(card => ({
        label: card.dataset.label || '',
        ...getFields(card, ['result', 'notes'])
    }));
    const combinedNotes = document.getElementById('generalNotes').value.trim();
    return {
        contractor: document.getElementById('contractor').value.trim(),
        project_name: document.getElementById('projectName').value.trim(),
        visit_date: document.getElementById('visitDate').value,
        general_notes: combinedNotes,
        recommendations: '',
        attendees: attendeesState.map(attendee => ({ ...attendee })),
        site_checks: siteChecks,
        work_items: workItemsState.map(item => ({ ...item }))
    };
}

function validateForm() {
    const payload = collectPayload();
    if (!payload.project_name) return 'اسم المشروع مطلوب';
    if (!payload.visit_date) return 'تاريخ الزيارة مطلوب';
    if (!payload.attendees.some(item => item.attendee_name || item.job_title || item.attendance_status)) return 'أضف حاضرًا واحدًا على الأقل';
    if (!payload.work_items.some(item => item.work_description || item.notes || item.work_order_date)) return 'أضف عملاً منفذًا واحدًا على الأقل';
    return '';
}

async function saveCurrentReport(downloadAfter = false) {
    const validationError = validateForm();
    if (validationError) {
        visitStatus(validationError, 'error');
        return;
    }
    const isNewReport = !visitEditingId;
    visitStatus('جارٍ حفظ التقرير...', 'pending', 'يتم تحديث السجل الآن');
    const payload = collectPayload();
    const url = visitEditingId ? `/api/visit-report/${visitEditingId}` : '/api/visit-report';
    const method = visitEditingId ? 'PUT' : 'POST';
    const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        visitStatus(data.error || 'فشل حفظ التقرير', 'error');
        return;
    }
    if (isNewReport && data.reportId) {
        visitEditingId = data.reportId;
        window.history.replaceState({}, '', `/visit-report?id=${visitEditingId}`);
    }

    const savedAtLabel = `تم الحفظ في ${formatVisitStatusTime()}`;
    visitStatus(
        downloadAfter ? 'جارٍ تجهيز ملف PDF...' : 'تم حفظ التقرير',
        downloadAfter ? 'pending' : 'success',
        downloadAfter ? 'سيبدأ التصدير بعد لحظات' : savedAtLabel
    );
    if (downloadAfter) {
        const fullRes = await fetch(`/api/visit-report/${visitEditingId}`);
        const fullData = await fullRes.json();
        await generateVisitReportPdf(fullData, {
            fileName: `visit-report-${visitEditingId}.pdf`
        });
        visitStatus('تم حفظ التقرير وتصدير PDF', 'success', savedAtLabel);
        return;
    }

    if (isNewReport) {
        resetVisitReportForm();
        visitStatus('تم حفظ التقرير', 'success', 'الصفحة جاهزة لإدخال تقرير جديد');
    }
}

async function loadExistingReport() {
    const params = new URLSearchParams(window.location.search);
    const id = params.get('id');
    if (!id) return;
    visitEditingId = id;
    const res = await fetch(`/api/visit-report/${id}`);
    if (!res.ok) {
        visitStatus('تعذر تحميل التقرير المطلوب', 'error');
        return;
    }
    const data = await res.json();
    document.getElementById('contractor').value = data.contractor || '';
    document.getElementById('projectName').value = data.project_name || '';
    document.getElementById('visitDate').value = data.visit_date || '';
    document.getElementById('generalNotes').value = data.general_notes || data.recommendations || '';

    attendeesState.length = 0;
    (data.attendees || []).forEach(item => {
        attendeesState.push({
            attendee_name: item.attendee_name || '',
            job_title: item.job_title || '',
            attendance_status: item.attendance_status || ''
        });
    });
    renderAttendees();
    clearAttendeeInputs();

    document.getElementById('siteChecksList').innerHTML = '';
    normalizeSiteChecks(data.site_checks).forEach((item, index) => addSiteCheckRow(item, index));

    workItemsState.length = 0;
    (data.work_items || []).forEach(item => {
        workItemsState.push({
            work_description: item.work_description || '',
            work_order_date: item.work_order_date || '',
            work_duration: item.work_duration || '',
            execution_status: item.execution_status || '',
            quality_status: item.quality_status || '',
            notes: item.notes || ''
        });
    });
    renderWorkItems();
    clearWorkItemInputs();
}

function normalizeSiteChecks(source) {
    return VISIT_SITE_CHECK_LABELS.map(label => {
        const found = Array.isArray(source) ? source.find(item => item && item.label === label) : null;
        return {
            label,
            result: found ? found.result : '',
            notes: found ? found.notes : ''
        };
    });
}

function initializeStaticSections() {
    renderAttendees();
    VISIT_SITE_CHECK_LABELS.forEach((label, index) => addSiteCheckRow({ label }, index));
    renderWorkItems();
}

function bindEvents() {
    document.getElementById('addAttendeeBtn').addEventListener('click', addAttendee);
    document.getElementById('attendeeNameInput').addEventListener('keydown', event => {
        if (event.key === 'Enter') {
            event.preventDefault();
            addAttendee();
        }
    });
    document.getElementById('attendeeJobInput').addEventListener('keydown', event => {
        if (event.key === 'Enter') {
            event.preventDefault();
            addAttendee();
        }
    });
    document.getElementById('addWorkItemBtn').addEventListener('click', addWorkItem);
    document.getElementById('visitReportForm').addEventListener('submit', async event => {
        event.preventDefault();
        await saveCurrentReport(false);
    });
}

window.addEventListener('DOMContentLoaded', async () => {
    initializeStaticSections();
    bindEvents();
    await loadExistingReport();
});
