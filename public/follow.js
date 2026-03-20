const listEl = document.getElementById('damageList');
const statusEl = document.getElementById('statusText');
const statTotalEl = document.getElementById('statTotal');
const statFixedEl = document.getElementById('statFixed');
const statOpenEl = document.getElementById('statOpen');

const PAGE_SIZE = 9;
let currentPage = 0;
let hasMoreGlobal = false;

function fmtDate(val) {
  if (!val) return '-';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return val;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

function renderPagination(hasMore) {
  const pagination = document.getElementById('pagination');
  if (!pagination) return;
  const totalPages = hasMore ? currentPage + 2 : currentPage + 1;
  const prevDisabled = currentPage <= 0;
  const nextDisabled = currentPage >= totalPages - 1;
  pagination.innerHTML =
    totalPages > 1
      ? `
    <button class="btn btn-outline-secondary btn-sm" ${prevDisabled ? 'disabled' : ''} data-nav="prev">السابق</button>
    <span class="mx-2">صفحة ${currentPage + 1} / ${totalPages}</span>
    <button class="btn btn-outline-secondary btn-sm" ${nextDisabled ? 'disabled' : ''} data-nav="next">التالي</button>
  `
      : '';
  const prevBtn = pagination.querySelector('[data-nav="prev"]');
  const nextBtn = pagination.querySelector('[data-nav="next"]');
  if (prevBtn && !prevDisabled) {
    prevBtn.onclick = () => {
      currentPage = Math.max(currentPage - 1, 0);
      loadDamages();
    };
  }
  if (nextBtn && !nextDisabled) {
    nextBtn.onclick = () => {
      currentPage = Math.min(currentPage + 1, totalPages - 1);
      loadDamages();
    };
  }
}

function renderCards(items) {
  listEl.innerHTML = '';
  items.forEach((item, idx) => {
    const damagePhoto = (item.photos && item.photos[0]) || null;
    const fixPhoto = (item.fix_photos_urls && item.fix_photos_urls[0]) || null;
    const detailsBadges = Array.isArray(item.damage_details)
      ? item.damage_details.map((d) => `<span class="badge bg-secondary">${d}</span>`).join('')
      : '';

    const detailRows = [
      { label: 'الموقع', value: item.street || item.road || '-' },
      { label: 'الرمز', value: item.coordinates || '-' },
      { label: 'النوع', value: item.damage_type || '-' },
    ];
    if (item.damage_sub_type) {
      detailRows.push({ label: 'التصنيف', value: item.damage_sub_type });
    }
    if (detailsBadges) {
      detailRows.push({ label: 'تفاصيل الضرر', valueHtml: `<div class="badge-list mb-1">${detailsBadges}</div>` });
    }
    detailRows.push(
      { label: 'رقم السجل', value: item.serial_number || item.id || item.external_id || '-' },
      { label: 'أنشئ', value: fmtDate(item.created_at || item.damage_date) },
      { label: 'تحديث', value: fmtDate(item.updated_at) },
    );
    if (item.notes) {
      detailRows.push({ label: 'ملاحظات', value: item.notes });
    }

    const tableHtml = `
      <table class="details-table">
        <tbody>
          ${detailRows
            .map(
              (row) =>
                `<tr><td class="details-label">${row.label}</td><td class="details-value">${row.valueHtml || row.value || '-'}</td></tr>`
            )
            .join('')}
        </tbody>
      </table>
    `;

    const card = document.createElement('div');
    card.className = 'damage-card';
    card.innerHTML = `
      ${damagePhoto ? `<img src="${damagePhoto}" alt="صورة الضرر">` : `<div class="bg-light text-center p-4 text-muted">لا توجد صورة</div>`}
      <div class="p-3">
        <div class="meta-row mb-2">
          <span>#${item.id || ''}</span>
          <span>${item.status === 'fixed' ? 'تم الإصلاح' : 'قيد المتابعة'}</span>
        </div>
        ${tableHtml}
        ${fixPhoto ? `<div class="mt-2"><small class="text-muted d-block">صورة بعد الإصلاح</small><img src="${fixPhoto}" alt="صورة الإصلاح" class="mt-1"></div>` : ''}
      </div>
    `;
    listEl.appendChild(card);
    if ((idx + 1) % 3 === 0 && idx < items.length - 1) {
      const separator = document.createElement('div');
      separator.className = 'row-separator';
      listEl.appendChild(separator);
    }
  });
  renderPagination(hasMoreGlobal);
}

async function loadDamages() {
  if (statusEl) statusEl.textContent = '';
  try {
    const res = await fetch(`/api/generic/export?limit=${PAGE_SIZE}&offset=${currentPage * PAGE_SIZE}`);
    const data = await res.json();
    const items = Array.isArray(data?.items) ? data.items : [];
    hasMoreGlobal = data && data.nextOffset !== null && data.nextOffset !== undefined;
    if (!hasMoreGlobal && items.length === PAGE_SIZE) {
      hasMoreGlobal = true;
    }
    renderCards(items);
  } catch (err) {
    console.error(err);
  }
}

async function loadStats() {
  try {
    let offset = 0;
    const limit = 300;
    let total = 0;
    let fixed = 0;
    while (true) {
      const res = await fetch(`/api/generic/export?limit=${limit}&offset=${offset}`);
      const data = await res.json();
      const items = Array.isArray(data?.items) ? data.items : [];
      total += items.length;
      fixed += items.filter((it) => it.status === 'fixed').length;
      if (!data || data.nextOffset === null || data.nextOffset === undefined) {
        break;
      }
      offset = data.nextOffset;
      if (items.length === 0) break;
    }
    const open = Math.max(total - fixed, 0);
    if (statTotalEl) statTotalEl.textContent = total;
    if (statFixedEl) statFixedEl.textContent = fixed;
    if (statOpenEl) statOpenEl.textContent = open;
  } catch (err) {
    console.error('Failed to load stats', err);
  }
}

window.addEventListener('DOMContentLoaded', () => {
  loadStats();
  loadDamages();
});
