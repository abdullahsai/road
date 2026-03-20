function visitBufferToBase64(buf) {
    let binary = '';
    const bytes = new Uint8Array(buf);
    for (let i = 0; i < bytes.length; i++) {
        binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
}

async function fetchAsDataUrl(url) {
    if (!url) return '';
    const res = await fetch(url);
    if (!res.ok) return '';
    const buf = await res.arrayBuffer();
    const contentType = res.headers.get('content-type') || 'image/png';
    return `data:${contentType};base64,${visitBufferToBase64(buf)}`;
}

function visitText(value) {
    return value ? String(value) : '';
}

function formatVisitPdfDate(value) {
    const text = visitText(value).trim();
    if (!text) return '';
    const date = new Date(text);
    if (Number.isNaN(date.getTime())) return text;
    return date.toLocaleDateString('en-GB').replace(/\//g, '-');
}

function createVisitPdfDoc(jsPDF, fontBase64) {
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    doc.addFileToVFS('amiri.ttf', fontBase64);
    doc.addFont('amiri.ttf', 'Amiri', 'normal');
    doc.setFont('Amiri');
    return doc;
}

function getVisitPdfLayout(name = 'default') {
    const isCompact = name === 'compact';
    const sectionGap = isCompact ? 4 : 6;
    const layout = {
        name,
        margin: isCompact ? 8 : 12,
        bottomMargin: isCompact ? 10 : 12,
        headerGap: isCompact ? 6 : 8,
        logoTop: isCompact ? 6 : 8,
        logoWidth: isCompact ? 34 : 42,
        titleFontSize: isCompact ? 13 : 15,
        titleGap: isCompact ? 5 : 8,
        headerTitleGap: isCompact ? 7 : 10,
        headerFieldFontSize: isCompact ? 11 : 12,
        headerBoxHeight: isCompact ? 8 : 10,
        headerBoxTextOffset: isCompact ? 5.5 : 6.5,
        headerAfterGap: isCompact ? 4 : 6,
        sectionTitleFontSize: isCompact ? 12 : 13,
        sectionTitleBlockHeight: isCompact ? 6 : 8,
        sectionTitleBaselineOffset: isCompact ? 4 : 5,
        sectionGap,
        sectionGapAfterTitle: sectionGap,
        bodyFontSize: isCompact ? 10 : 11,
        lineStep: isCompact ? 4.5 : 5,
        rowPadding: isCompact ? 3 : 4,
        tableStartGap: isCompact ? 4 : 6,
        tableRowGap: 2,
        notesMinHeight: isCompact ? 12 : 18,
        footerPreSpacing: isCompact ? 4 : 8,
        footerGap: isCompact ? 4 : 6,
        footerTitleFontSize: isCompact ? 10 : 11,
        footerValueFontSize: isCompact ? 9 : 10,
        footerTitleHeight: isCompact ? 7 : 8,
        footerContentOffset: isCompact ? 5 : 6,
        footerDateOffset: isCompact ? 7 : 8,
        footerSignatureHeight: isCompact ? 12 : 14,
        footerSignatureInset: isCompact ? 10 : 12,
        footerBlockPadding: isCompact ? 3 : 4,
        pageNumberFontSize: isCompact ? 9 : 10,
        pageNumberY: isCompact ? 5 : 6,
    };
    layout.sectionStartReserve = layout.sectionGap + layout.sectionTitleBlockHeight + layout.sectionGapAfterTitle;
    return layout;
}

function buildVisitPdfContent(data) {
    return {
        attendeesRows: (Array.isArray(data.attendees) ? data.attendees : []).map((item, index) => [
            String(index + 1),
            visitText(item.attendee_name),
            visitText(item.job_title),
        ]),
        siteCheckRows: (Array.isArray(data.site_checks) ? data.site_checks : []).map((item, index) => [
            String(index + 1),
            visitText(item.label),
            item.result === 'yes' ? 'نعم' : item.result === 'no' ? 'لا' : item.result === 'partial' ? 'جزئية' : '',
            visitText(item.notes),
        ]),
        workRows: (Array.isArray(data.work_items) ? data.work_items : []).map((item, index) => [
            String(index + 1),
            visitText(item.work_description),
            visitText(item.work_order_date),
            visitText(item.work_duration),
            visitText(item.execution_status),
            visitText(item.quality_status),
            visitText(item.notes),
        ]),
        combinedNotes: [visitText(data.general_notes).trim(), visitText(data.recommendations).trim()]
            .filter(Boolean)
            .join('\n\n'),
    };
}

function buildFooterItems(staticSignatures, footerDateText) {
    return [
        { type: 'date', title: 'التاريخ', value: footerDateText },
        staticSignatures.find(signature => signature.role === 'مشرف الصيانة'),
        staticSignatures.find(signature => signature.role === 'رئيس قسم الصيانة'),
        staticSignatures.find(signature => signature.role === 'مدير الدائرة'),
    ].filter(Boolean);
}

function renderVisitReportDoc(doc, data, resources, layout, content) {
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = layout.margin;
    const contentWidth = pageWidth - margin * 2;
    const contentRightEdge = margin + contentWidth;
    const footerItems = buildFooterItems(resources.staticSignatures, resources.footerDateText);
    let y = margin;

    function getFooterHeight() {
        return layout.footerTitleHeight + layout.footerContentOffset + layout.footerSignatureHeight + layout.footerBlockPadding;
    }

    function ensureSpace(requiredHeight, reserveBottom = 0) {
        if (y + requiredHeight <= pageHeight - layout.bottomMargin - reserveBottom) return;
        doc.addPage();
        doc.setFont('Amiri');
        y = margin;
    }

    function ensureSectionStartSpace(requiredHeight, reserveBottom = 0) {
        const availableHeight = pageHeight - layout.bottomMargin - reserveBottom - y;
        if (requiredHeight <= availableHeight) return;
        doc.addPage();
        doc.setFont('Amiri');
        y = margin;
    }

    function normalizeWidths(widths, targetWidth = contentWidth) {
        const totalWidth = widths.reduce((sum, width) => sum + width, 0);
        if (!totalWidth || Math.abs(totalWidth - targetWidth) < 0.001) {
            return widths.slice();
        }
        const scale = targetWidth / totalWidth;
        return widths.map((width, index) => {
            if (index === widths.length - 1) {
                const usedWidth = widths
                    .slice(0, -1)
                    .reduce((sum, currentWidth) => sum + currentWidth * scale, 0);
                return targetWidth - usedWidth;
            }
            return width * scale;
        });
    }

    function drawWrappedCell(text, x, topY, width, rowHeight, align = 'right') {
        const processed = doc.processArabic ? doc.processArabic(visitText(text)) : visitText(text);
        const lines = doc.splitTextToSize(processed, width - 4);
        const baseY = topY + rowHeight / 2;
        lines.forEach((line, index) => {
            const lineY = baseY + (index - (lines.length - 1) / 2) * layout.lineStep;
            doc.text(line, align === 'right' ? x + width - 2 : x + width / 2, lineY, { align, baseline: 'middle' }, 0, 0, true);
        });
        return Math.max(lines.length, 1);
    }

    function computeRowHeight(values, widths) {
        let maxLines = 1;
        values.forEach((value, index) => {
            const processed = doc.processArabic ? doc.processArabic(visitText(value)) : visitText(value);
            const lines = doc.splitTextToSize(processed, widths[index] - 4);
            maxLines = Math.max(maxLines, Math.max(lines.length, 1));
        });
        return maxLines * layout.lineStep + layout.rowPadding;
    }

    function computeTableStartHeight(headers, rows, widths) {
        const normalizedWidths = normalizeWidths(widths);
        const headerHeight = computeRowHeight(headers, normalizedWidths);
        const firstRowHeight = rows.length ? computeRowHeight(rows[0], normalizedWidths) : 0;
        return headerHeight + (firstRowHeight ? firstRowHeight + layout.tableRowGap : layout.tableStartGap);
    }

    function ensureTableStartSpace(headers, rows, widths, reserveBottom = 0) {
        ensureSectionStartSpace(computeTableStartHeight(headers, rows, widths), reserveBottom);
    }

    function drawSectionTitle(title) {
        ensureSpace(layout.sectionTitleBlockHeight + layout.sectionGapAfterTitle);
        doc.setFontSize(layout.sectionTitleFontSize);
        doc.text(title, pageWidth - margin, y + layout.sectionTitleBaselineOffset, { align: 'right' });
        y += layout.sectionTitleBlockHeight + layout.sectionGapAfterTitle;
        doc.setFontSize(layout.bodyFontSize);
    }

    function drawTable(headers, rows, widths, options = {}) {
        const headerFillColor = options.headerFillColor || null;
        const normalizedWidths = normalizeWidths(widths);
        const rightEdge = contentRightEdge;
        const headerHeight = computeRowHeight(headers, normalizedWidths);
        ensureSpace(headerHeight + layout.tableStartGap);
        let cursorRight = rightEdge;
        headers.forEach((header, index) => {
            const cellWidth = normalizedWidths[index];
            const cellX = cursorRight - cellWidth;
            const align = index === 0 ? 'center' : 'right';
            if (headerFillColor) {
                doc.setFillColor(...headerFillColor);
                doc.rect(cellX, y, cellWidth, headerHeight, 'FD');
            } else {
                doc.rect(cellX, y, cellWidth, headerHeight);
            }
            drawWrappedCell(header, cellX, y, cellWidth, headerHeight, align);
            cursorRight -= cellWidth;
        });
        y += headerHeight;
        rows.forEach(row => {
            const rowHeight = computeRowHeight(row, normalizedWidths);
            ensureSpace(rowHeight + layout.tableRowGap);
            let rowRight = rightEdge;
            row.forEach((cell, index) => {
                const cellWidth = normalizedWidths[index];
                const cellX = rowRight - cellWidth;
                const align = index === 0 && /^\d+$/.test(visitText(cell)) ? 'center' : 'right';
                doc.rect(cellX, y, cellWidth, rowHeight);
                drawWrappedCell(cell, cellX, y, cellWidth, rowHeight, align);
                rowRight -= cellWidth;
            });
            y += rowHeight;
        });
    }

    function drawTitledTableSection(title, headers, rows, widths, options = {}) {
        ensureSectionStartSpace(layout.sectionStartReserve + computeTableStartHeight(headers, rows, widths));
        y += layout.sectionGap;
        drawSectionTitle(title);
        drawTable(headers, rows, widths, options);
    }

    function drawNotesBlock(title, text, minHeight) {
        drawSectionTitle(title);
        const blockHeight = Math.max(minHeight, computeRowHeight([text], [contentWidth]));
        ensureSpace(blockHeight + layout.tableStartGap);
        doc.rect(margin, y, contentWidth, blockHeight);
        drawWrappedCell(text, margin, y, contentWidth, blockHeight);
        y += blockHeight;
    }

    function drawTitledNotesSection(title, text, minHeight) {
        const blockHeight = Math.max(minHeight, computeRowHeight([text], [contentWidth]));
        ensureSectionStartSpace(layout.sectionStartReserve + blockHeight + layout.tableStartGap);
        y += layout.sectionGap;
        drawNotesBlock(title, text, minHeight);
    }

    function drawHeader() {
        doc.setDrawColor(80, 80, 80);
        let headerBottom = layout.logoTop;
        if (resources.logoData) {
            const logoHeight = layout.logoWidth * (68 / 237);
            doc.addImage(resources.logoData, 'PNG', pageWidth - margin - layout.logoWidth, layout.logoTop, layout.logoWidth, logoHeight);
            headerBottom = Math.max(headerBottom, layout.logoTop + logoHeight);
        }
        doc.setFontSize(layout.titleFontSize);
        const titleY = headerBottom + layout.titleGap;
        doc.text('تقرير زيارة لمتابعة أعمال صيانة الطرق الإسفلتية في محافظة جنوب الباطنة', pageWidth / 2, titleY, { align: 'center' });

        doc.setFontSize(layout.headerFieldFontSize);
        const headerBoxY = titleY + layout.headerTitleGap;
        const headerBoxWidth = (contentWidth - layout.headerGap) / 2;
        const contractorX = margin;
        const projectX = contractorX + headerBoxWidth + layout.headerGap;

        doc.rect(contractorX, headerBoxY, headerBoxWidth, layout.headerBoxHeight);
        doc.rect(projectX, headerBoxY, headerBoxWidth, layout.headerBoxHeight);
        doc.text(`المقاول: ${visitText(data.contractor) || '........................................'}`, contractorX + headerBoxWidth - 4, headerBoxY + layout.headerBoxTextOffset, { align: 'right' });
        doc.text(`اسم المشروع: ${visitText(data.project_name)}`, projectX + headerBoxWidth - 4, headerBoxY + layout.headerBoxTextOffset, { align: 'right' });

        y = headerBoxY + layout.headerBoxHeight + layout.headerAfterGap;
        doc.setFontSize(layout.bodyFontSize);
    }

    function drawFooter() {
        const footerY = y;
        const itemWidth = (contentWidth - layout.footerGap * (footerItems.length - 1)) / footerItems.length;

        doc.setFontSize(layout.footerTitleFontSize);
        footerItems.forEach((item, index) => {
            const x = margin + index * (itemWidth + layout.footerGap);
            doc.text(item.title || item.role, x + itemWidth / 2, footerY, { align: 'center' });
            if (item.type === 'date') {
                doc.setFontSize(layout.footerValueFontSize);
                doc.text(item.value || '', x + itemWidth / 2, footerY + layout.footerDateOffset, { align: 'center' });
                doc.setFontSize(layout.footerTitleFontSize);
                return;
            }
            if (item.imageData) {
                const imageWidth = itemWidth - layout.footerSignatureInset;
                doc.addImage(
                    item.imageData,
                    'PNG',
                    x + (itemWidth - imageWidth) / 2,
                    footerY + layout.footerContentOffset,
                    imageWidth,
                    layout.footerSignatureHeight
                );
            }
        });
    }

    drawHeader();
    ensureTableStartSpace(
        ['م', 'الحضور', 'المسمى الوظيفي'],
        content.attendeesRows,
        [12, 110, 58]
    );
    drawTable(
        ['م', 'الحضور', 'المسمى الوظيفي'],
        content.attendeesRows,
        [12, 110, 58],
        { headerFillColor: [230, 243, 255] }
    );

    drawTitledTableSection(
        'أولا : وصف الموقع أثناء الزيارة',
        ['م', 'وصف البند', 'مطابقة', 'الملاحظات'],
        content.siteCheckRows,
        [12, 88, 24, 54],
        { headerFillColor: [230, 243, 255] }
    );

    drawTitledTableSection(
        'ثانيا : الأعمال المنفذة',
        ['م', 'وصف أمر العمل', 'تاريخ إصدار أمر العمل', 'مدة تنفيذ أمر العمل', 'حالة التنفيذ', 'جودة الأعمال', 'الملاحظات'],
        content.workRows,
        [10, 52, 26, 24, 22, 24, 32],
        { headerFillColor: [230, 243, 255] }
    );

    if (content.combinedNotes) {
        drawTitledNotesSection('ثالثا : الملاحظات العامة والتوصيات', content.combinedNotes, layout.notesMinHeight);
    }

    ensureSpace(getFooterHeight());
    y += layout.footerPreSpacing;
    drawFooter();

    const totalPages = doc.getNumberOfPages();
    doc.setFontSize(layout.pageNumberFontSize);
    for (let page = 1; page <= totalPages; page++) {
        doc.setPage(page);
        doc.text(`Page ${page} of ${totalPages}`, pageWidth / 2, pageHeight - layout.pageNumberY, { align: 'center' });
    }

    return totalPages;
}

async function generateVisitReportPdf(data, options = {}) {
    const { jsPDF } = window.jspdf;
    const fontRes = await fetch('/amiri.ttf');
    const fontBuf = await fontRes.arrayBuffer();
    const fontBase64 = visitBufferToBase64(fontBuf);

    let logoData = '';
    try {
        logoData = await fetchAsDataUrl('/min_logo.png');
    } catch (e) {
        console.warn('logo failed to load');
    }

    const staticSignatureDefs = [
        { role: 'مشرف الصيانة', path: '/sig_sup.png' },
        { role: 'رئيس قسم الصيانة', path: '/sig_head.png' },
        { role: 'مدير الدائرة', path: '/sig_manager.png' }
    ];
    const staticSignatures = [];
    for (const def of staticSignatureDefs) {
        try {
            staticSignatures.push({
                role: def.role,
                imageData: await fetchAsDataUrl(def.path)
            });
        } catch (e) {
            console.warn('static signature failed to load', def.role);
            staticSignatures.push({
                role: def.role,
                imageData: ''
            });
        }
    }

    const resources = {
        logoData,
        staticSignatures,
        footerDateText: formatVisitPdfDate(data.visit_date),
    };
    const content = buildVisitPdfContent(data);
    const defaultLayout = getVisitPdfLayout('default');
    const defaultDoc = createVisitPdfDoc(jsPDF, fontBase64);
    const defaultPageCount = renderVisitReportDoc(defaultDoc, data, resources, defaultLayout, content);

    let finalDoc = defaultDoc;
    if (defaultPageCount > 1) {
        const compactLayout = getVisitPdfLayout('compact');
        const compactDoc = createVisitPdfDoc(jsPDF, fontBase64);
        renderVisitReportDoc(compactDoc, data, resources, compactLayout, content);
        finalDoc = compactDoc;
    }

    const fileName = options.fileName || `visit-report-${data.id || 'draft'}.pdf`;
    if (options.returnDoc) {
        return { doc: finalDoc, fileName };
    }
    finalDoc.save(fileName);
    return { fileName };
}
