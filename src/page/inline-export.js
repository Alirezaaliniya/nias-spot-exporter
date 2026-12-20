// ──────────────────────────────────────────────
// Content script for https://panel.spotplayer.ir/*
// Adds an export column with the extension icon into x-grid#courses,
// opens a hover menu with Word / TXT / JSON / PDF / Copy options,
// and runs extraction via NiasExtractor + render.js helpers.
// ──────────────────────────────────────────────
(() => {
    if (globalThis.__niasInlineExportInit) return;
    globalThis.__niasInlineExportInit = true;

    const MENU_ID = "nias-hover-menu";
    const TOAST_ID = "nias-export-toast";
    const COL_CLASS = "nias-export-col";
    const HEADER_ID = "nias-export-h";

    const FORMATS = [
        {
            id: "doc",
            label: "خروجی Word",
            cls: "nias-opt-doc",
            icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>`,
        },
        {
            id: "txt",
            label: "خروجی TXT",
            cls: "nias-opt-txt",
            icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="8" y1="13" x2="16" y2="13"></line><line x1="8" y1="17" x2="16" y2="17"></line></svg>`,
        },
        {
            id: "json",
            label: "خروجی JSON",
            cls: "nias-opt-json",
            icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><path d="M10 13s-1 0-1 1 1 2 1 3-1 1-1 1"></path><path d="M14 13s1 0 1 1-1 2-1 3 1 1 1 1"></path></svg>`,
        },
        {
            id: "pdf",
            label: "خروجی PDF",
            cls: "nias-opt-pdf",
            icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><path d="M9 15h1.5a1.5 1.5 0 0 0 0-3H9v6"></path><path d="M14 18v-6h1a2 2 0 0 1 0 6z"></path></svg>`,
        },
        {
            id: "copy",
            label: "کپی در کلیپ‌بورد",
            cls: "nias-opt-copy",
            icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>`,
        },
    ];

    const iconUrl = chrome.runtime.getURL("icons/icon48.png");

    let activeCourseEl = null;
    let activeTriggerEl = null;
    let closeTimer = null;
    let toastTimer = null;
    let menuEl = null;

    function toAsciiDigits(str) {
        return String(str ?? "")
            .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
            .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
    }

    function isCourseEmpty(courseEl) {
        const expBtn = courseEl.querySelector(':scope > x-gr > [id="exp"]');
        if (!courseEl.classList.contains("exp") && expBtn?.classList.contains("disabled")) {
            return true;
        }
        const itemsText = courseEl.querySelector(':scope > x-gr > [id="items"]')?.textContent.trim() || "";
        const parsed = parseInt(toAsciiDigits(itemsText).replace(/[^\d]/g, ""), 10);
        return parsed === 0;
    }

    function showToast(message, kind = "ok") {
        let toast = document.getElementById(TOAST_ID);
        if (!toast) {
            toast = document.createElement("div");
            toast.id = TOAST_ID;
            document.body.appendChild(toast);
        }
        toast.textContent = message;
        toast.className = `show ${kind}`;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => toast.classList.remove("show"), 3000);
    }

    function ensureMenu() {
        if (menuEl && document.body.contains(menuEl)) return menuEl;

        menuEl = document.createElement("div");
        menuEl.id = MENU_ID;
        menuEl.setAttribute("dir", "rtl");

        FORMATS.forEach((fmt) => {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = `nias-menu-btn ${fmt.cls}`;
            btn.dataset.format = fmt.id;
            btn.innerHTML = `${fmt.icon}<span>${fmt.label}</span>`;
            btn.addEventListener("click", (e) => {
                e.stopPropagation();
                if (!activeCourseEl) return;
                const courseEl = activeCourseEl;
                const triggerEl = activeTriggerEl;
                hideMenuImmediate();
                handleExport(courseEl, triggerEl, fmt.id);
            });
            menuEl.appendChild(btn);
        });

        menuEl.addEventListener("mouseenter", cancelClose);
        menuEl.addEventListener("mouseleave", scheduleClose);
        document.body.appendChild(menuEl);
        return menuEl;
    }

    function positionMenu(triggerEl) {
        const menu = ensureMenu();
        menu.classList.add("open");

        const rect = triggerEl.getBoundingClientRect();
        const menuRect = menu.getBoundingClientRect();
        const pad = 8;

        let top = rect.bottom + 6;
        if (top + menuRect.height > window.innerHeight - pad) {
            top = Math.max(pad, rect.top - menuRect.height - 6);
        }

        let left = rect.left + rect.width / 2 - menuRect.width / 2;
        left = Math.max(pad, Math.min(left, window.innerWidth - menuRect.width - pad));

        menu.style.top = `${Math.round(top)}px`;
        menu.style.left = `${Math.round(left)}px`;
    }

    function openMenu(courseEl, triggerEl) {
        if (triggerEl.disabled) return;
        cancelClose();
        activeCourseEl = courseEl;
        activeTriggerEl = triggerEl;
        positionMenu(triggerEl);
    }

    function cancelClose() {
        clearTimeout(closeTimer);
        closeTimer = null;
    }

    function scheduleClose() {
        cancelClose();
        closeTimer = setTimeout(hideMenuImmediate, 180);
    }

    function hideMenuImmediate() {
        cancelClose();
        if (menuEl) menuEl.classList.remove("open");
        activeCourseEl = null;
        activeTriggerEl = null;
    }

    async function handleExport(courseEl, triggerEl, format) {
        const courseId = (courseEl.id || "").replace(/^i/, "");
        if (!courseId || !globalThis.NiasExtractor) return;

        if (triggerEl) triggerEl.classList.add("is-loading");
        try {
            const res = await globalThis.NiasExtractor.extract(courseId, {
                restore: true,
                silent: true,
            });
            if (!res?.ok) {
                showToast("محتوایی در این دوره پیدا نشد", "err");
                return;
            }

            const doc = makeDoc(res.course);
            const settings = await loadSettings();
            const count = res.stats?.lessons ?? countLessons(doc);
            const title = doc.title || "دوره";

            if (format === "copy") {
                await copyDocText(doc, settings);
                showToast(`✓ ${count} جلسه از «${title}» در کلیپ‌بورد کپی شد`, "ok");
            } else if (format === "pdf") {
                printDocViaIframe(doc, settings);
                showToast(`✓ ${count} جلسه — در پنجره‌ی چاپ «ذخیره به‌صورت PDF» را انتخاب کنید`, "ok");
            } else {
                exportFile(doc, settings, format);
                showToast(`✓ ${count} جلسه از «${title}» استخراج شد`, "ok");
            }
        } catch (err) {
            console.error(err);
            showToast("خطا در استخراج دوره", "err");
        } finally {
            if (triggerEl) triggerEl.classList.remove("is-loading");
        }
    }

    function insertBeforeAction(rowEl, cellEl) {
        const actionCell = rowEl.querySelector(':scope > [id="action"]');
        if (actionCell) {
            rowEl.insertBefore(cellEl, actionCell);
        } else {
            rowEl.appendChild(cellEl);
        }
    }

    function syncTriggerState(courseEl, btn) {
        const empty = isCourseEmpty(courseEl);
        btn.disabled = empty;
        const label = empty ? "این دوره محتوایی ندارد" : "خروجی دوره";
        btn.setAttribute("aria-label", label);
        btn.title = label;
    }

    function injectIntoCoursesGrid() {
        const grids = Array.from(document.querySelectorAll('x-grid[id="courses"]')).filter(
            (g) => !g.parentElement?.closest("x-gi")
        );
        if (!grids.length) return;

        for (const grid of grids) {
            const headerRow = grid.querySelector(":scope > x-gh > x-gr");
            if (headerRow && !headerRow.querySelector(`:scope > .${COL_CLASS}`)) {
                const hCell = document.createElement("x-gd");
                hCell.id = HEADER_ID;
                hCell.className = `small ${COL_CLASS}`;
                hCell.textContent = "خروجی";
                insertBeforeAction(headerRow, hCell);
            }

            const courseItems = grid.querySelectorAll(":scope > x-gl > x-gi");
            courseItems.forEach((courseEl) => {
                const row = courseEl.querySelector(":scope > x-gr");
                if (!row) return;

                const existingBtn = row.querySelector(`:scope > .${COL_CLASS} > .nias-export-trigger`);
                if (existingBtn) {
                    syncTriggerState(courseEl, existingBtn);
                    return;
                }

                const cell = document.createElement("x-gd");
                cell.className = `small ${COL_CLASS}`;

                const btn = document.createElement("button");
                btn.type = "button";
                btn.className = "nias-export-trigger";
                syncTriggerState(courseEl, btn);

                const img = document.createElement("img");
                img.src = iconUrl;
                img.alt = "";
                btn.appendChild(img);

                btn.addEventListener("mouseenter", () => openMenu(courseEl, btn));
                btn.addEventListener("mouseleave", scheduleClose);
                btn.addEventListener("click", (e) => {
                    e.stopPropagation();
                    if (btn.disabled) return;
                    if (activeTriggerEl === btn && menuEl?.classList.contains("open")) {
                        hideMenuImmediate();
                    } else {
                        openMenu(courseEl, btn);
                    }
                });

                cell.appendChild(btn);
                insertBeforeAction(row, cell);
            });
        }
    }

    document.addEventListener("click", (e) => {
        if (!menuEl?.classList.contains("open")) return;
        if (menuEl.contains(e.target) || activeTriggerEl?.contains(e.target)) return;
        hideMenuImmediate();
    });
    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape") hideMenuImmediate();
    });
    window.addEventListener("scroll", hideMenuImmediate, true);

    let scheduled = false;
    function scheduleInject() {
        if (scheduled) return;
        scheduled = true;
        requestAnimationFrame(() => {
            scheduled = false;
            injectIntoCoursesGrid();
        });
    }

    const observer = new MutationObserver(scheduleInject);
    observer.observe(document.body, { childList: true, subtree: true });

    injectIntoCoursesGrid();
})();
