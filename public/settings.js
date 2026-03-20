const defaultDamageTypes = [
    { name: 'حفر الطرق', details: ['حفر سطحية', 'هبوط', 'تشققات'] },
    { name: 'أعمال الإسفلت', details: ['تآكل', 'تموج', 'انفصال طبقات'] },
    { name: 'حواجز وجسور', details: ['كسر حواجز', 'فواصل تمدد', 'إضاءة'] },
    { name: 'أرصفة وممرات', details: ['بلاط مكسور', 'انزلاق', 'هبوط'] },
    { name: 'تصريف مياه', details: ['انسداد مصارف', 'كسر أغطية', 'تسريب'] }
];

let damageTypes = [...defaultDamageTypes];

function parseTypesFile(text) {
    const blocks = text.replace(/\r\n/g, '\n').split(/\n\s*\n/).map(b => b.trim()).filter(Boolean);
    const parsed = blocks.map(block => {
        const lines = block.split('\n').map(l => l.trim()).filter(Boolean);
        if (lines.length === 0) return null;
        const [first, ...details] = lines;
        const name = (first || '').trim();
        if (!name) return null;
        return { name, details };
    }).filter(Boolean);
    return parsed;
}

function typeRowTemplate(typeObj, idx) {
    const { name = '', details = [] } = typeObj;
    const detailsText = Array.isArray(details) ? details.join('\n') : '';
    return `
        <div class="card" data-idx="${idx}">
            <div class="card-body">
                <div class="d-flex justify-content-between align-items-center mb-3 flex-wrap gap-2">
                    <div class="flex-grow-1 me-2">
                        <label class="form-label">اسم النوع</label>
                        <input type="text" class="form-control type-name" placeholder="مثال: حفر الطرق" value="${name}">
                    </div>
                    <button type="button" class="btn btn-outline-danger remove-type">حذف</button>
                </div>
                <div>
                    <label class="form-label">تفاصيل هذا النوع (سطر لكل تفصيلة)</label>
                    <textarea class="form-control type-details" rows="4" placeholder="مثال:\nحفر سطحية\nهبوط\nتشققات">${detailsText}</textarea>
                </div>
            </div>
        </div>
    `;
}

function renderTypes() {
    const container = document.getElementById('typesContainer');
    container.innerHTML = damageTypes.map((t, idx) => typeRowTemplate(t, idx)).join('');
    container.querySelectorAll('.remove-type').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const card = e.target.closest('.card');
            const index = Array.from(container.children).indexOf(card);
            if (index >= 0) {
                damageTypes.splice(index, 1);
                renderTypes();
            }
        });
    });
}

async function loadTypes() {
    try {
        const res = await fetch('/api/settings/damageTypes');
        if (res.ok) {
            const data = await res.json();
            if (data.value) {
                try {
                    const parsed = JSON.parse(data.value);
                    if (Array.isArray(parsed) && parsed.length > 0) {
                        damageTypes = parsed.map(t => ({
                            name: String(t.name ?? t),
                            details: Array.isArray(t.details) ? t.details.map(String) : []
                        }));
                    }
                } catch (e) {
                    console.warn('failed to parse damage types, using defaults');
                    damageTypes = [...defaultDamageTypes];
                }
            } else {
                damageTypes = [...defaultDamageTypes];
            }
        }
    } catch (e) {
        console.warn('failed to load damage types');
        damageTypes = [...defaultDamageTypes];
    }
    renderTypes();
}

function gatherTypesFromDom() {
    const cards = Array.from(document.querySelectorAll('#typesContainer .card'));
    return cards.map(card => {
        const name = card.querySelector('.type-name').value.trim();
        const details = card.querySelector('.type-details').value
            .split(/\r?\n/)
            .map(s => s.trim())
            .filter(Boolean);
        return { name, details };
    }).filter(t => t.name);
}

async function saveTypes(e) {
    e.preventDefault();
    const list = gatherTypesFromDom();
    if (list.length === 0) {
        alert('لا يمكن حفظ قائمة فارغة، أضف نوعًا واحدًا على الأقل.');
        return;
    }
    const value = JSON.stringify(list);
    const res = await fetch('/api/settings/damageTypes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value })
    });
    if (res.ok) {
        alert('تم الحفظ بنجاح.');
        damageTypes = list;
    } else {
        alert('حدث خطأ أثناء الحفظ.');
    }
}

async function applyTypesFile() {
    const fileInput = document.getElementById('typesFileInput');
    const file = fileInput && fileInput.files && fileInput.files[0];
    if (!file) {
        alert('يرجى اختيار ملف نصي أولاً.');
        return;
    }
    try {
        const text = await file.text();
        const parsed = parseTypesFile(text);
        if (parsed.length === 0) {
            alert('لم يتم العثور على أي أنواع صالحة في الملف.');
            return;
        }
        damageTypes = parsed;
        renderTypes();
        alert('تم تحميل الأنواع من الملف. اضغط حفظ لتثبيت التغييرات.');
    } catch (e) {
        alert('تعذر قراءة الملف.');
    }
}


function setResyncStatus(message, isError = false) {
    const el = document.getElementById('resyncStatus');
    if (!el) return;
    el.textContent = message;
    el.classList.toggle('text-danger', !!isError);
    el.classList.toggle('text-success', !isError);
}

async function triggerResync() {
    const btn = document.getElementById('resyncBtn');
    const originalLabel = btn ? btn.textContent : '';
    if (btn) {
        btn.disabled = true;
        btn.textContent = 'Resyncing...';
    }
    setResyncStatus('Running resync...', false);
    try {
        const res = await fetch('/api/generic/resync-contractor', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' }
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.error) {
            throw new Error(data.error || 'Failed to run resync');
        }
        const failedList = Array.isArray(data.failed) ? data.failed : [];
        const failedCount = typeof data.failedCount === 'number' ? data.failedCount : failedList.length;
        const missingCount = typeof data.missingCount === 'number' ? data.missingCount : (data.missing || 0);
        const totalChecked = typeof data.totalLocal === 'number'
            ? data.totalLocal
            : (typeof data.totalDamagesChecked === 'number' ? data.totalDamagesChecked : (data.total || 0));
        const summaryParts = [
            `Checked ${totalChecked}`,
            `Missing ${missingCount}`,
            `Resent ${data.resent ?? 0}`
        ];
        if (failedCount) summaryParts.push(`Failed ${failedCount}`);
        const sampleFails = failedList.slice(0, 3).map(f => f && (f.stable_id || f.id)).filter(Boolean);
        const message = summaryParts.join(' | ') + (sampleFails.length ? ` (e.g. ${sampleFails.join(', ')})` : '');
        setResyncStatus(message, failedCount > 0);
    } catch (e) {
        setResyncStatus(`Resync failed: ${e.message}`, true);
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.textContent = originalLabel || 'Resync Contractor App';
        }
    }
}

window.addEventListener('DOMContentLoaded', () => {
    loadTypes();
    document.getElementById('addTypeBtn').addEventListener('click', () => {
        damageTypes.push({ name: '', details: [] });
        renderTypes();
    });
    document.getElementById('settingsForm').addEventListener('submit', saveTypes);
    document.getElementById('resetBtn').addEventListener('click', loadTypes);
    const applyFileBtn = document.getElementById('applyFileBtn');
    if (applyFileBtn) {
        applyFileBtn.addEventListener('click', applyTypesFile);
    }
    const resyncBtn = document.getElementById('resyncBtn');
    if (resyncBtn) {
        resyncBtn.addEventListener('click', triggerResync);
    }
});
