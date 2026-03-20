(function () {
    const navItems = [
        { href: '/', label: 'الرئيسية' },
        { href: '/visit-report', label: 'تقرير زيارة' },
        { href: '/visit-reports', label: 'سجل الزيارات' },
        { href: '/report', label: 'تسجيل حادث' },
        { href: '/generic', label: 'تسجيل ضرر' },
        { href: '/doc', label: 'تقارير الحوادث' },
        { href: '/follow', label: 'متابعة الأضرار' },
        { href: '/list', label: 'تقارير الأضرار' },
    ];

    function canonicalize(pathname) {
        const normalized = pathname
            .replace(/index\.html$/i, '/')
            .replace(/\.html$/i, '')
            .replace(/\/+$/, '') || '/';
        return normalized === '/index' ? '/' : normalized;
    }

    function buildNavMarkup(currentPath) {
        return navItems.map(item => {
            const activeClass = currentPath === canonicalize(item.href) ? ' is-active' : '';
            return `
                <a class="road-shell__nav-link${activeClass}" href="${item.href}">
                    <span class="road-shell__nav-link-text">${item.label}</span>
                    <span class="road-shell__nav-link-icon" aria-hidden="true">‹</span>
                </a>
            `;
        }).join('');
    }

    function initShell() {
        if (document.body.dataset.navShellReady === 'true') {
            return;
        }
        document.body.dataset.navShellReady = 'true';

        const currentPath = canonicalize(window.location.pathname);
        const contentNodes = Array.from(document.body.childNodes).filter(node => {
            return !(node.nodeType === Node.ELEMENT_NODE && node.tagName === 'SCRIPT');
        });

        const shell = document.createElement('div');
        shell.className = 'road-shell';
        shell.innerHTML = `
            <aside class="road-shell__sidebar" aria-label="التنقل الرئيسي">
                <nav class="road-shell__nav">${buildNavMarkup(currentPath)}</nav>
            </aside>
            <div class="road-shell__main">
                <header class="road-shell__topbar">
                    <button class="road-shell__menu-button" type="button" data-bs-toggle="offcanvas" data-bs-target="#roadNavDrawer" aria-controls="roadNavDrawer" aria-label="فتح قائمة التنقل">
                        <span></span>
                        <span></span>
                        <span></span>
                    </button>
                </header>
                <main class="road-shell__content">
                    <div class="road-shell__content-inner"></div>
                </main>
            </div>
            <div class="offcanvas offcanvas-start road-shell__offcanvas" tabindex="-1" id="roadNavDrawer" aria-label="قائمة التنقل">
                <div class="offcanvas-header">
                    <button type="button" class="btn-close text-reset ms-0 me-auto" data-bs-dismiss="offcanvas" aria-label="إغلاق"></button>
                </div>
                <div class="offcanvas-body">
                    <nav class="road-shell__nav">${buildNavMarkup(currentPath)}</nav>
                </div>
            </div>
        `;

        const contentHost = shell.querySelector('.road-shell__content-inner');

        document.body.classList.add('road-shell-body');
        document.body.prepend(shell);
        contentNodes.forEach(node => contentHost.appendChild(node));

        const drawerEl = shell.querySelector('#roadNavDrawer');
        const drawerInstance = window.bootstrap ? window.bootstrap.Offcanvas.getOrCreateInstance(drawerEl) : null;
        shell.querySelectorAll('.road-shell__offcanvas .road-shell__nav-link').forEach(link => {
            link.addEventListener('click', () => {
                if (drawerInstance) {
                    drawerInstance.hide();
                }
            });
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initShell, { once: true });
    } else {
        initShell();
    }
})();
