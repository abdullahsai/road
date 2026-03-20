let editingId = null;
let accuracyThreshold = 5;

const MAX_PHOTOS = 1;
const photoFiles = [];
const existingPhotos = [];
let geoWatchId = null;
const defaultDamageTypes = [
    { name: 'حفر الطرق', details: ['حفر سطحية', 'هبوط', 'تشققات'] },
    { name: 'أعمال الإسفلت', details: ['تآكل', 'تموج', 'انفصال طبقات'] },
    { name: 'حواجز وجسور', details: ['كسر حواجز', 'فواصل تمدد', 'إضاءة'] },
    { name: 'أرصفة وممرات', details: ['بلاط مكسور', 'انزلاق', 'هبوط'] },
    { name: 'تصريف مياه', details: ['انسداد مصارف', 'كسر أغطية', 'تسريب'] }
];
let damageTypesConfig = [...defaultDamageTypes];

function renderDetailOptions(selectedName, preselected = []) {
    const container = document.getElementById('damageDetails');
    container.innerHTML = '';
    const match = damageTypesConfig.find(t => t.name === selectedName);
    const details = match && Array.isArray(match.details) ? match.details : [];
    if (details.length === 0) {
        container.innerHTML = '<small class=\"text-muted\">لا توجد تفاصيل لهذا النوع.</small>';
        return;
    }
    details.forEach((d, idx) => {
        const id = `detail-${idx}`;
        const wrapper = document.createElement('div');
        wrapper.className = 'form-check form-check-inline';
        const input = document.createElement('input');
        input.className = 'form-check-input';
        input.type = 'checkbox';
        input.id = id;
        input.value = d;
        if (preselected.includes(d)) input.checked = true;
        const label = document.createElement('label');
        label.className = 'form-check-label';
        label.setAttribute('for', id);
        label.textContent = d;
        wrapper.appendChild(input);
        wrapper.appendChild(label);
        container.appendChild(wrapper);
    });
}

async function loadDamageTypes() {
    const select = document.getElementById('damageType');
    if (!select) return;
    let types = [...defaultDamageTypes];
    try {
        const res = await fetch('/api/settings/damageTypes');
        if (res.ok) {
            const data = await res.json();
            if (data.value) {
                try {
                    const parsed = JSON.parse(data.value);
                    if (Array.isArray(parsed) && parsed.length > 0) {
                        types = parsed.map(t => ({
                            name: String(t.name ?? t),
                            details: Array.isArray(t.details) ? t.details.map(String) : []
                        }));
                    }
                } catch { /* ignore parse errors, fallback to defaults */ }
            }
        }
    } catch (e) {
        console.warn('failed to load damage types');
    }
    damageTypesConfig = types;
    select.innerHTML = '<option value=\"\" disabled selected>اختر نوع الضرر</option>';
    damageTypesConfig.forEach(t => {
        const opt = document.createElement('option');
        opt.value = t.name;
        opt.textContent = t.name;
        select.appendChild(opt);
    });
    select.addEventListener('change', () => {
        renderDetailOptions(select.value);
    });
    renderDetailOptions(select.value || '');
}

async function loadAccuracySetting() {
    try {
        const res = await fetch('/api/settings/accuracyThreshold');
        if (res.ok) {
            const data = await res.json();
            const val = parseFloat(data.value);
            if (!isNaN(val)) accuracyThreshold = val;
        }
    } catch (e) {
        console.warn('failed to load accuracy setting');
    }
}

async function compressImage(file) {
    if (file.size <= 1024 * 1024) {
        return file;
    }
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = async () => {
            let w = img.width;
            let h = img.height;
            const maxDim = 1280;
            const scale = Math.min(1, maxDim / Math.max(w, h));
            w = Math.round(w * scale);
            h = Math.round(h * scale);
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, w, h);
            let quality = 0.8;
            let blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', quality));
            while (blob.size > 1024 * 1024 && quality > 0.5) {
                quality -= 0.1;
                blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', quality));
            }
            resolve(new File([blob], file.name.replace(/\.[^.]+$/, '.jpg'), { type: 'image/jpeg' }));
        };
        img.onerror = () => reject(new Error('img load error'));
        img.src = URL.createObjectURL(file);
    });
}

function renderPhotoPreview() {
    const container = document.getElementById('photoPreview');
    container.innerHTML = '';
    existingPhotos.forEach((p, idx) => {
        const div = document.createElement('div');
        div.className = 'position-relative';
        const img = document.createElement('img');
        img.src = p.url;
        img.className = 'img-thumbnail';
        img.style.width = '100px';
        img.style.height = '100px';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-sm btn-danger position-absolute top-0 end-0';
        btn.innerHTML = '&times;';
        btn.addEventListener('click', async () => {
            if (editingId) {
                await fetch(`/api/generic/${editingId}/photos/${encodeURIComponent(p.name)}`, { method: 'DELETE' });
            }
            existingPhotos.splice(idx, 1);
            renderPhotoPreview();
        });
        div.appendChild(img);
        div.appendChild(btn);
        container.appendChild(div);
    });
    photoFiles.forEach((file, idx) => {
        const url = URL.createObjectURL(file);
        const div = document.createElement('div');
        div.className = 'position-relative';
        const img = document.createElement('img');
        img.src = url;
        img.className = 'img-thumbnail';
        img.style.width = '100px';
        img.style.height = '100px';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-sm btn-danger position-absolute top-0 end-0';
        btn.innerHTML = '&times;';
        btn.addEventListener('click', () => {
            photoFiles.splice(idx, 1);
            renderPhotoPreview();
        });
        div.appendChild(img);
        div.appendChild(btn);
        container.appendChild(div);
    });
    const photoInput = document.getElementById('photoInput');
    if (photoInput) {
        const hasPhoto = (photoFiles.length + existingPhotos.length) > 0;
        photoInput.required = !hasPhoto;
        if (hasPhoto) photoInput.classList.remove('is-invalid');
    }
}

async function handlePhotoInput(e) {
    const files = Array.from(e.target.files).slice(0, MAX_PHOTOS - photoFiles.length - existingPhotos.length);
    for (const file of files) {
        if (!file.type.startsWith('image/')) continue;
        try {
            const compressed = await compressImage(file);
            photoFiles.push(compressed);
        } catch {}
    }
    e.target.value = '';
    renderPhotoPreview();
}

function validateRequiredFields() {
    const required = ['street', 'damageType', 'coordinates'];
    let firstInvalid = null;
    required.forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        if (!el.value.trim()) {
            el.classList.add('is-invalid');
            if (!firstInvalid) firstInvalid = el;
        } else {
            el.classList.remove('is-invalid');
        }
    });
    const photoInput = document.getElementById('photoInput');
    if (photoInput) {
        const hasPhoto = (photoFiles.length + existingPhotos.length) > 0;
        if (!hasPhoto) {
            photoInput.classList.add('is-invalid');
            if (!firstInvalid) firstInvalid = photoInput;
        } else {
            photoInput.classList.remove('is-invalid');
        }
    }
    if (firstInvalid) {
        firstInvalid.focus();
        firstInvalid.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return false;
    }
    return true;
}

function resetForm() {
    const form = document.getElementById('damageForm');
    form.reset();
    editingId = null;
    photoFiles.length = 0;
    existingPhotos.length = 0;
    renderPhotoPreview();
    document.querySelector('button[type="submit"]').textContent = 'حفظ';
    ['street', 'damageType', 'coordinates'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.classList.remove('is-invalid');
    });
    const photoInput = document.getElementById('photoInput');
    if (photoInput) photoInput.classList.remove('is-invalid');
    renderDetailOptions('');
}

async function handleSubmit(e) {
    e.preventDefault();
    if (!validateRequiredFields()) return;

    const street = document.getElementById('street').value.trim();
    const damage_type = document.getElementById('damageType').value.trim();
    const damage_date = new Date().toISOString().split('T')[0];
    const coordinates = document.getElementById('coordinates').value.trim();
    const notes = document.getElementById('notes').value.trim();
    const detailSelections = Array.from(document.querySelectorAll('#damageDetails input[type=\"checkbox\"]'))
        .filter(cb => cb.checked)
        .map(cb => cb.value);

    const method = editingId ? 'PUT' : 'POST';
    const url = editingId ? `/api/generic/${editingId}` : '/api/generic';
    const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ street, damage_type, damage_date, coordinates, notes, damage_details: detailSelections })
    });

    if (!res.ok) {
        alert('تعذر حفظ السجل');
        return;
    }

    const data = await res.json();
    const entryId = editingId || data.id;

    if (entryId && photoFiles.length > 0) {
        const fd = new FormData();
        photoFiles.forEach(f => fd.append('images', f, f.name));
        await fetch(`/api/generic/${entryId}/photos`, { method: 'POST', body: fd });
    }

    resetForm();
    loadEntries();
}

function discardCoordsWatch(accuracyEl) {
    if (geoWatchId !== null) {
        navigator.geolocation.clearWatch(geoWatchId);
        geoWatchId = null;
    }
    if (accuracyEl) accuracyEl.textContent = '';
}

function getCoords() {
    const coordsInput = document.getElementById('coordinates');
    const accuracyEl = document.getElementById('accuracyCounter');
    const olc = new OpenLocationCode();
    if (!navigator.geolocation) {
        alert('المتصفح لا يدعم تحديد الموقع');
        return;
    }
    discardCoordsWatch(accuracyEl);
    accuracyEl.textContent = '...';
    geoWatchId = navigator.geolocation.watchPosition(
        (pos) => {
            const acc = pos.coords.accuracy;
            accuracyEl.textContent = `دقة ${acc.toFixed(1)}م`;
            if (acc <= accuracyThreshold) {
                const code = olc.encode(pos.coords.latitude, pos.coords.longitude);
                coordsInput.value = code;
                discardCoordsWatch(accuracyEl);
            }
        },
        () => {
            alert('تعذر الحصول على الإحداثيات');
            discardCoordsWatch(accuracyEl);
        },
        { enableHighAccuracy: true }
    );
}

async function loadPhotoLinks(id, container) {
    try {
        const res = await fetch(`/api/generic/${id}/photos`);
        if (!res.ok) return;
        const urls = await res.json();
        urls.forEach((url, idx) => {
            const a = document.createElement('a');
            a.href = url;
            a.className = 'btn btn-sm btn-outline-secondary ms-1';
            a.textContent = `صورة ${idx + 1}`;
            a.target = '_blank';
            a.download = '';
            container.appendChild(a);
        });
    } catch (e) {
        console.warn('failed to load photos');
    }
}

async function loadEntries() {
    const res = await fetch('/api/generic');
    const entries = await res.json();
    const tbody = document.querySelector('#genericTable tbody');
    tbody.innerHTML = '';
    const todayIso = new Date().toISOString().split('T')[0];
    const todaysEntries = entries.filter(entry => {
        const damageDate = typeof entry.damage_date === 'string' ? entry.damage_date.slice(0, 10) : null;
        const createdDate = entry.created_at ? new Date(entry.created_at).toISOString().split('T')[0] : null;
        return damageDate === todayIso || createdDate === todayIso;
    });
    todaysEntries.forEach(entry => {
        const created = entry.created_at ? new Date(entry.created_at).toLocaleDateString('en-GB') : '';
        const dateCell = entry.damage_date || created;
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td>${entry.id ?? ''}</td>
            <td>${entry.street || ''}</td>
            <td>${dateCell}</td>
            <td>
                <button class="btn btn-sm btn-outline-primary edit-btn" data-id="${entry.id}">تعديل</button>
                <button class="btn btn-sm btn-outline-danger delete-btn" data-id="${entry.id}">حذف</button>
            </td>
        `;
        tbody.appendChild(tr);
    });
    tbody.querySelectorAll('button.edit-btn').forEach(btn => {
        btn.addEventListener('click', () => startEdit(btn.dataset.id));
    });
    tbody.querySelectorAll('button.delete-btn').forEach(btn => {
        btn.addEventListener('click', () => deleteEntry(btn.dataset.id));
    });
}

async function startEdit(id) {
    const res = await fetch(`/api/generic/${id}`);
    if (!res.ok) return;
    const data = await res.json();
    editingId = id;
    document.getElementById('street').value = data.street || '';
    document.getElementById('damageType').value = data.damage_type || '';
    renderDetailOptions(data.damage_type, Array.isArray(data.damage_details) ? data.damage_details : []);
    document.getElementById('coordinates').value = data.coordinates || '';
    document.getElementById('notes').value = data.notes || '';
    document.querySelector('button[type="submit"]').textContent = 'تحديث';

    // Load photos
    try {
        const pRes = await fetch(`/api/generic/${id}/photos`);
        if (pRes.ok) {
            const urls = await pRes.json();
            existingPhotos.length = 0;
            urls.forEach(u => {
                const name = u.split('/').pop();
                existingPhotos.push({ url: u, name });
            });
            renderPhotoPreview();
        }
    } catch (e) {
        console.warn('failed to load photos');
    }
}

async function deleteEntry(id) {
    if (!confirm('هل تريد حذف السجل؟')) return;
    const res = await fetch(`/api/generic/${id}`, { method: 'DELETE' });
    if (res.ok) {
        if (editingId === id) resetForm();
        loadEntries();
    } else {
        alert('تعذر حذف السجل');
    }
}

window.addEventListener('DOMContentLoaded', async () => {
    await loadAccuracySetting();
    await loadDamageTypes();
    loadEntries();
    document.getElementById('damageForm').addEventListener('submit', handleSubmit);
    document.getElementById('getCoordsBtn').addEventListener('click', getCoords);
    const photoInput = document.getElementById('photoInput');
    if (photoInput) {
        photoInput.addEventListener('change', handlePhotoInput);
    }
});

