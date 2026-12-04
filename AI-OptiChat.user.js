// ==UserScript==
// @name         AI OptiChat
// @namespace    https://github.com/Greedeks/AI-OptiChat
// @homepageURL  https://github.com/Greedeks/AI-OptiChat
// @supportURL   https://github.com/Greedeks/AI-OptiChat/issues
// @downloadURL  https://github.com/Greedeks/AI-OptiChat/releases/latest/download/AI-OptiChat.user.js
// @updateURL    https://github.com/Greedeks/AI-OptiChat/releases/latest/download/AI-OptiChat.user.js
// @version      1.2
// @description  Optimization & anti-lag for long AI chats (skip off-screen messages, input batching, light styles)
// @icon         data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><rect width='64' height='64' rx='16' fill='%23121214'/><circle cx='32' cy='32' r='13' fill='%238b9bff'/></svg>
// @author       Greedeks
// @license      BSD-3-Clause
// @match        https://aistudio.google.com/*
// @match        https://*.aistudio.google.com/*
// @match        https://gemini.google.com/*
// @match        https://chatgpt.com/*
// @match        https://claude.ai/*
// @match        https://chat.deepseek.com/*
// @match        https://kimi.com/*
// @match        https://*.kimi.com/*
// @match        https://kimi.ai/*
// @match        https://*.kimi.ai/*
// @match        https://grok.com/*
// @match        https://*.grok.com/*
// @match        https://perplexity.ai/*
// @match        https://*.perplexity.ai/*
// @match        https://chat.qwen.ai/*
// @grant        GM_addStyle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addValueChangeListener
// @grant        GM_registerMenuCommand
// @run-at       document-start
// ==/UserScript==

(() => {
    'use strict';

    // #region Configuration & Site Profiles
    const BUILD_VERSION = '1.2';
    const REPO_URL = 'https://github.com/Greedeks/AI-OptiChat';
    const STORAGE_PREFIX = 'aiOptiChat_';
    const UI_ID = 'ai-optichat';
    const EDGE = 8;
    const DEFAULT_POS = { r: 18, b: 16 };
    const MAX_THRESHOLD = 1000;
    const TYPING_PRESETS = [120, 180, 240, 320, 400];
    const DEFAULT_TYPING_MS = 240;

    const SITE_SCOPED_KEYS = new Set([
        'freezeFarEnabled',
        'prerenderEnabled',
        'blocksOptEnabled',
        'containOptEnabled',
        'typingBoostEnabled',
        'typingFlushMs',
        'spellcheckOffEnabled'
    ]);

    const GLOBAL_SYNC_KEYS = [
        'minTurns',
        'effectsOffEnabled',
        'noAnimEnabled',
        'lightStylesEnabled',
        'compactCodeEnabled',
        'collapseThinkingEnabled',
        'lazyImagesEnabled'
    ];

    const settingStorageKey = name => (
        SITE_SCOPED_KEYS.has(name)
            ? `${STORAGE_PREFIX}${location.hostname}:${name}`
            : `${STORAGE_PREFIX}global:${name}`
    );

    const DISABLED_KEY = `${STORAGE_PREFIX}${location.hostname}:disabled`;
    const POS_KEY = `${STORAGE_PREFIX}ui_pos`;
    const LOCKED_KEY = `${STORAGE_PREFIX}ui_locked`;
    const COLLAPSED_KEY = `${STORAGE_PREFIX}ui_collapsed`;
    const LANGUAGE_KEY = `${STORAGE_PREFIX}global:language`;
    const THEME_KEY = `${STORAGE_PREFIX}global:theme`;

    const HAS_TEXTAREA_INPUT = !/(^|\.)(claude\.ai|chatgpt\.com|perplexity\.ai)$/.test(location.hostname);

    const BASE_DEFAULTS = {
        minTurns: 0,
        freezeFarEnabled: true,
        prerenderEnabled: true,
        blocksOptEnabled: false,
        containOptEnabled: true,
        typingBoostEnabled: HAS_TEXTAREA_INPUT,
        typingFlushMs: DEFAULT_TYPING_MS,
        spellcheckOffEnabled: false,
        effectsOffEnabled: true,
        noAnimEnabled: true,
        lightStylesEnabled: true,
        compactCodeEnabled: false,
        collapseThinkingEnabled: true,
        lazyImagesEnabled: true
    };

    const CONFIG = {
        intrinsicHeight: '600px',
        blockIntrinsicHeight: '240px',
        thinkingIntrinsicHeight: '48px',
        prerenderMarginPx: 800,
        scanMs: 5000,
        scanThrottleMs: 80,
        statusRefreshMs: 1000
    };

    function updateThreadMax(current) {
        const route = location.pathname + location.search;
        if (state.lastPath !== route) {
            state.lastPath = route;
            state.threadMaxCount = current;
        } else {
            state.threadMaxCount = Math.max(state.threadMaxCount, current);
        }
        return state.threadMaxCount;
    }

    const SITE_PROFILES = [
        {
            match: /aistudio\.google\.com$/,
            turns: ['ms-chat-turn'],
            scroller: 'ms-autoscroll-container'
        },
        {
            match: /gemini\.google\.com$/,
            turns: ['.conversation-container'],
            count: () => document.querySelectorAll('user-query, model-response').length,
            scroller: 'infinite-scroller.chat-history'
        },
        {
            match: /claude\.ai$/,
            turns: ['div[data-testid="transcript-row"]'],
            count: () => {
                let max = -1;
                for (const row of document.querySelectorAll('div[data-testid="transcript-row"][data-rs-index]')) {
                    const index = Number(row.getAttribute('data-rs-index'));
                    if (index > max) max = index;
                }
                return max + 1;
            },
            scroller: '[data-autoscroll-container="true"]',
            defaults: { freezeFarEnabled: false, prerenderEnabled: false, lazyImagesEnabled: false }
        },
        {
            match: /chatgpt\.com$/,
            turns: ['div[data-virtualized-turn]', '[data-testid^="conversation-turn"]'],
            count: () => {
                let maxTurn = -1;
                for (const node of document.querySelectorAll('[data-content-search-turn-key]')) {
                    const match = /^fallback-turn-(\d+)$/.exec(node.getAttribute('data-content-search-turn-key') || '');
                    if (match && Number(match[1]) > maxTurn) maxTurn = Number(match[1]);
                }

                let maxUnit = -1;
                for (const node of document.querySelectorAll('[data-chatgpt-search-unit-key], [data-content-search-unit-key]')) {
                    const val = node.getAttribute('data-chatgpt-search-unit-key') || node.getAttribute('data-content-search-unit-key') || '';
                    const match = /^[^:]+:(\d+):/.exec(val);
                    if (match && Number(match[1]) > maxUnit) maxUnit = Number(match[1]);
                }

                const inDom = document.querySelectorAll('div[data-virtualized-turn], [data-testid^="conversation-turn"]').length;
                const roles = document.querySelectorAll('[data-conversation-role], [data-message-author-role]').length;
                const current = Math.max((maxTurn + 1) * 2, maxUnit + 1, inDom * 2, roles);

                return updateThreadMax(current);
            },
            scroller: '.thread-scroll-container',
            defaults: { freezeFarEnabled: false, prerenderEnabled: false, lazyImagesEnabled: false }
        },
        {
            match: /deepseek\.com$/,
            turns: ['.ds-message'],
            count: () => {
                let max = -1;
                for (const node of document.querySelectorAll('[data-virtual-list-item-key]')) {
                    const idx = Number(node.getAttribute('data-virtual-list-item-key'));
                    if (Number.isFinite(idx) && idx > max) max = idx;
                }
                const inDom = document.querySelectorAll('.ds-message').length;
                return updateThreadMax(Math.max(max + 1, inDom));
            },
            scroller: 'div.ds-virtual-list',
            defaults: { freezeFarEnabled: false, prerenderEnabled: false }
        },
        {
            match: /(^|\.)kimi\.(com|ai)$/,
            turns: ['.chat-content-item'],
            scroller: '.chat-detail-main'
        },
        {
            match: /(^|\.)grok\.com$/,
            turns: ['div[role="log"] div[role="article"]'],
            scroller: 'div[data-testid="chat-transcript-scroller"], div[role="log"]',
            defaults: { freezeFarEnabled: false, prerenderEnabled: false }
        },
        {
            match: /(^|\.)perplexity\.ai$/,
            turns: ['div.scrollable-container .flex.flex-col.gap-2 > div.w-full'],
            scroller: 'div.scrollable-container',
            defaults: { freezeFarEnabled: false, prerenderEnabled: false }
        },
        {
            match: /^chat\.qwen\.ai$/,
            turns: ['.qwen-chat-message'],
            scroller: 'div.chat-messages'
        }
    ];

    const SITE = SITE_PROFILES.find(profile => profile.match.test(location.hostname)) ?? {
        turns: ['ms-chat-turn', 'article[data-testid^="conversation-turn"]', '.ds-message']
    };

    const TURN_SELECTORS = SITE.turns;
    const TURN_SELECTOR_ALL = TURN_SELECTORS.join(',');
    const DEFAULTS = { ...BASE_DEFAULTS, ...(SITE.defaults ?? {}) };

    const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock']);
    const PASSTHROUGH_KEYS = new Set(['Enter', 'Escape', 'Tab', 'ArrowUp', 'ArrowDown', '@', '/']);
    const BUFFERED_KEYS = new Set([
        'Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'Home', 'End', ' '
    ]);
    const BUFFERED_INPUT_TYPES = new Set([
        'insertText', 'deleteContentBackward', 'deleteContentForward'
    ]);
    // #endregion

    // #region Storage & Localization
    function gmGet(key, fallback) {
        try {
            if (typeof GM_getValue === 'function') return GM_getValue(key, fallback);
        } catch {}
        return fallback;
    }

    function gmSet(key, value) {
        try {
            if (typeof GM_setValue === 'function') GM_setValue(key, value);
        } catch {}
    }

    const LANGUAGES = {
        ru: {
            name: 'Русский',
            strings: {
                title: 'AI OptiChat',
                buildLabel: `Build ${BUILD_VERSION}`,
                mini: 'Мини-вид',
                miniTitle: 'Свернуть нижнюю кнопку в компактную точку',
                disable: '⏻ Откл.',
                disableTitle: 'Полностью отключить на этом сайте и перезагрузить',
                disabledTrigger: 'AI OptiChat · откл.',
                messages: 'Сообщений в чате',
                thresholdTitle: 'Автозапуск оптимизаций',
                thresholdDesc: 'Включать от N сообщений (0 = всегда)',
                always: 'Всегда',
                reset: 'Сбросить',
                thresholdInputTitle: `Нажмите, чтобы ввести число вручную (0–${MAX_THRESHOLD})`,
                thresholdResetTitle: 'Сбросить порог на Всегда (0)',
                stepHint: 'Клик ±10 · Shift+клик ±50',
                decrease: 'Уменьшить',
                increase: 'Увеличить',
                siteSettings: 'Для сайта',
                globalSettings: 'Для всех сайтов',
                unpinBtn: 'Открепить',
                unpinTitle: 'Разрешить перетаскивание кнопки по экрану',
                pinBtn: 'Закрепить',
                pinTitle: 'Зафиксировать кнопку на месте, чтобы не сдвигать случайно',
                resetPosition: 'Сброс позиции',
                resetPositionTitle: 'Вернуть кнопку в правый нижний угол по умолчанию',
                resetSettings: 'Настройки по умолчанию',
                resetSettingsTitle: 'Вернуть настройки этого сайта к стандартным (по умолчанию)',
                disabledNote: 'Скрипт полностью отключён на этом сайте: оптимизации и перехват ввода не работают.',
                enableReload: 'Включить и перезагрузить',
                triggerLockedTitle: 'Нажмите, чтобы открыть настройки (кнопка закреплена)',
                triggerUnlockedTitle: 'Перетащите в нужное место, затем нажмите «Закрепить» в меню',
                langTitle: 'Сменить язык',
                themeTitle: 'Тема интерфейса',
                themeAuto: 'Адаптивная',
                themeDark: 'Тёмная',
                themeLight: 'Светлая',
                githubTitle: 'Открыть репозиторий на GitHub',
                typingDelayLabel: 'Буфер',
                typingDelayUnit: 'мс',
                typingResetTitle: `Нажмите, чтобы сбросить на ${DEFAULT_TYPING_MS} мс`,
                tmEnable: 'Включить AI OptiChat и перезагрузить',
                tmDisable: 'Отключить AI OptiChat полностью и перезагрузить',
                settings: {
                    freezeFarEnabled: [
                        'Пропуск далёких сообщений',
                        'Не отрисовывает старые сообщения вне экрана для плавного скролла'
                    ],
                    prerenderEnabled: [
                        'Предрендер у экрана',
                        'Заранее готовит соседние сообщения — убирает прыжки и чинит кнопки'
                    ],
                    blocksOptEnabled: [
                        'Облегчить код и таблицы',
                        'Отложенная отрисовка длинных блоков кода и больших таблиц'
                    ],
                    containOptEnabled: [
                        'Изоляция макета сообщений',
                        'Изолирует пересчёт верстки (contain: layout style) при стриминге ответа'
                    ],
                    typingBoostEnabled: [
                        'Плавный ввод текста',
                        HAS_TEXTAREA_INPUT
                            ? 'Пакетирует события ввода и убирает 5 FPS при наборе в длинном чате'
                            : 'На этом сайте rich-поле ввода — пакетный буфер не нужен'
                    ],
                    spellcheckOffEnabled: [
                        'Отключить орфографию',
                        'Убирает проверку правописания для более лёгкого ввода текста'
                    ],
                    effectsOffEnabled: [
                        'Убрать размытие фона',
                        'Отключает тяжёлый blur у панелей и снижает нагрузку на видеокарту'
                    ],
                    noAnimEnabled: [
                        'Отключить лишние анимации',
                        'Убирает анимации и декоративные canvas-аватары без поломки сворачивания'
                    ],
                    lightStylesEnabled: [
                        'Убрать тени сообщений',
                        'Облегчает прорисовку карточек в чате, не ломая кнопки'
                    ],
                    compactCodeEnabled: [
                        'Сворачивать длинный код',
                        'Ограничивает высоту длинных вставок кода полосой прокрутки'
                    ],
                    collapseThinkingEnabled: [
                        'Сворачивать старые Thinking',
                        'Сворачивает и облегчает блоки рассуждений в старых сообщениях'
                    ],
                    lazyImagesEnabled: [
                        'Ленивая загрузка картинок',
                        'Загружает изображения в чате только при приближении к экрану'
                    ]
                }
            }
        },
        en: {
            name: 'English',
            strings: {
                title: 'AI OptiChat',
                buildLabel: `Build ${BUILD_VERSION}`,
                mini: 'Mini mode',
                miniTitle: 'Collapse the floating button into a small dot',
                disable: '⏻ Off',
                disableTitle: 'Disable completely on this site and reload',
                disabledTrigger: 'AI OptiChat · off',
                messages: 'Messages in chat',
                thresholdTitle: 'Auto-activate',
                thresholdDesc: 'Enable from N messages (0 = always)',
                always: 'Always',
                reset: 'Reset',
                thresholdInputTitle: `Click to type a number (0–${MAX_THRESHOLD})`,
                thresholdResetTitle: 'Reset threshold to Always (0)',
                stepHint: 'Click ±10 · Shift+click ±50',
                decrease: 'Decrease',
                increase: 'Increase',
                siteSettings: 'For this site',
                globalSettings: 'For all sites',
                unpinBtn: 'Unlock',
                unpinTitle: 'Allow dragging the floating button freely',
                pinBtn: 'Lock',
                pinTitle: 'Lock the button in place to prevent accidental drags',
                resetPosition: 'Reset position',
                resetPositionTitle: 'Move the button back to bottom-right',
                resetSettings: 'Default settings',
                resetSettingsTitle: 'Restore default settings for this site',
                disabledNote: 'The script is completely disabled on this site. Optimizations and input buffering are off.',
                enableReload: 'Enable and reload',
                triggerLockedTitle: 'Click to open settings (button locked)',
                triggerUnlockedTitle: 'Drag anywhere, then click Lock in the menu',
                langTitle: 'Change language',
                themeTitle: 'Interface theme',
                themeAuto: 'Adaptive',
                themeDark: 'Dark',
                themeLight: 'Light',
                githubTitle: 'Open GitHub repository',
                typingDelayLabel: 'Buffer',
                typingDelayUnit: 'ms',
                typingResetTitle: `Click to reset to ${DEFAULT_TYPING_MS} ms`,
                tmEnable: 'Enable AI OptiChat and reload',
                tmDisable: 'Disable AI OptiChat completely and reload',
                settings: {
                    freezeFarEnabled: [
                        'Skip off-screen messages',
                        'Skips rendering distant messages off-screen for smoother scrolling'
                    ],
                    prerenderEnabled: [
                        'Pre-render nearby turns',
                        'Prepares adjacent messages ahead to prevent jumps and broken buttons'
                    ],
                    blocksOptEnabled: [
                        'Optimize code & tables',
                        'Defers rendering of long code blocks and large markdown tables'
                    ],
                    containOptEnabled: [
                        'Isolate message layout',
                        'Applies contain: layout style so streaming tokens avoid full-page reflows'
                    ],
                    typingBoostEnabled: [
                        'Smooth typing',
                        HAS_TEXTAREA_INPUT
                            ? 'Batches input events to eliminate 5 FPS typing lag in long chats'
                            : 'Rich-text editor on this site — input batching is not needed'
                    ],
                    spellcheckOffEnabled: [
                        'Disable spellcheck',
                        'Turns off browser spellchecking for lighter prompt typing'
                    ],
                    effectsOffEnabled: [
                        'Remove background blur',
                        'Disables heavy backdrop-filter blur on panels to reduce GPU load'
                    ],
                    noAnimEnabled: [
                        'Disable animations',
                        'Removes decorative transitions and heavy avatar canvases without breaking collapse'
                    ],
                    lightStylesEnabled: [
                        'Remove shadows',
                        'Lightens message cards without breaking buttons or layout'
                    ],
                    compactCodeEnabled: [
                        'Compact long code',
                        'Limits tall code blocks to a compact scrollable container'
                    ],
                    collapseThinkingEnabled: [
                        'Collapse old Thinking',
                        'Collapses and defers reasoning blocks inside older messages'
                    ],
                    lazyImagesEnabled: [
                        'Lazy-load images',
                        'Loads chat images only as they approach the viewport'
                    ]
                }
            }
        }
    };

    function detectSystemLanguage() {
        try {
            const list = Array.isArray(navigator.languages) && navigator.languages.length
                ? navigator.languages
                : [navigator.language || ''];
            return list.some(lang => /^ru\b/i.test(String(lang))) ? 'ru' : 'en';
        } catch {
            return 'en';
        }
    }

    function getLanguage() {
        const saved = gmGet(LANGUAGE_KEY, null);
        if (saved && LANGUAGES[saved]) return saved;
        return detectSystemLanguage();
    }

    function tr(key) {
        return LANGUAGES[getLanguage()].strings[key] ?? key;
    }

    function trSetting(key, part) {
        const entry = LANGUAGES[getLanguage()].strings.settings[key];
        return entry ? entry[part === 'title' ? 0 : 1] : key;
    }
    // #endregion

    // #region SVG Icons
    function createFlagSvg(code) {
        const ns = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(ns, 'svg');
        svg.setAttribute('viewBox', '0 0 18 12');
        svg.setAttribute('width', '18');
        svg.setAttribute('height', '12');
        svg.classList.add('al-flag-svg');

        const addRect = (x, y, w, h, fill) => {
            const r = document.createElementNS(ns, 'rect');
            r.setAttribute('x', String(x));
            r.setAttribute('y', String(y));
            r.setAttribute('width', String(w));
            r.setAttribute('height', String(h));
            r.setAttribute('fill', fill);
            svg.appendChild(r);
        };

        if (code === 'ru') {
            addRect(0, 0, 18, 4, '#ffffff');
            addRect(0, 4, 18, 4, '#0039a6');
            addRect(0, 8, 18, 4, '#d52b1e');
        } else {
            addRect(0, 0, 18, 12, '#ffffff');
            for (const y of [0, 2.2, 4.4, 6.6, 8.8, 10.9]) {
                addRect(0, y, 18, 1.1, '#b22234');
            }
            addRect(0, 0, 8.5, 6.6, '#3c3b6e');
            for (let row = 0; row < 3; row++) {
                for (let col = 0; col < 3; col++) {
                    const sx = 1.4 + col * 2.5 + (row % 2 === 1 ? 1.2 : 0);
                    const sy = 1.2 + row * 1.9;
                    if (sx < 7.6) addRect(sx, sy, 0.85, 0.85, '#ffffff');
                }
            }
        }

        return svg;
    }

    function createLockSvg(locked) {
        const ns = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(ns, 'svg');
        svg.setAttribute('viewBox', '0 0 16 16');
        svg.setAttribute('width', '12');
        svg.setAttribute('height', '12');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '1.5');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');

        const rect = document.createElementNS(ns, 'rect');
        rect.setAttribute('x', '3');
        rect.setAttribute('y', '7.5');
        rect.setAttribute('width', '10');
        rect.setAttribute('height', '6.5');
        rect.setAttribute('rx', '1.5');

        const shackle = document.createElementNS(ns, 'path');
        shackle.setAttribute(
            'd',
            locked ? 'M5.2 7.5V5.2a2.8 2.8 0 0 1 5.6 0v2.3' : 'M5.2 7.5V5.2a2.8 2.8 0 0 1 5.3-1.2'
        );

        svg.append(rect, shackle);
        return svg;
    }

    function createGithubSvg() {
        const ns = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(ns, 'svg');
        svg.setAttribute('viewBox', '0 0 16 16');
        svg.setAttribute('width', '14');
        svg.setAttribute('height', '14');
        svg.setAttribute('fill', 'currentColor');
        svg.setAttribute('aria-hidden', 'true');

        const path = document.createElementNS(ns, 'path');
        path.setAttribute(
            'd',
            'M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8Z'
        );

        svg.append(path);
        return svg;
    }

    function createThemeSvg(mode) {
        const ns = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(ns, 'svg');
        svg.setAttribute('viewBox', '0 0 16 16');
        svg.setAttribute('width', '14');
        svg.setAttribute('height', '14');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '1.45');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        svg.setAttribute('aria-hidden', 'true');

        if (mode === 'light') {
            const c = document.createElementNS(ns, 'circle');
            c.setAttribute('cx', '8');
            c.setAttribute('cy', '8');
            c.setAttribute('r', '3');
            svg.append(c);

            const rays = [
                'M8 1.5v1.3', 'M8 13.2v1.3', 'M1.5 8h1.3', 'M13.2 8h1.3',
                'M3.4 3.4l.9.9', 'M11.7 11.7l.9.9', 'M12.6 3.4l-.9.9', 'M4.3 11.7l-.9.9'
            ];
            for (const d of rays) {
                const p = document.createElementNS(ns, 'path');
                p.setAttribute('d', d);
                svg.append(p);
            }
        } else if (mode === 'dark') {
            const p = document.createElementNS(ns, 'path');
            p.setAttribute('d', 'M13.2 9.8A5.4 5.4 0 0 1 6.2 2.8a5.5 5.5 0 1 0 7 7Z');
            svg.append(p);
        } else {
            const c = document.createElementNS(ns, 'circle');
            c.setAttribute('cx', '8');
            c.setAttribute('cy', '8');
            c.setAttribute('r', '5.5');
            const half = document.createElementNS(ns, 'path');
            half.setAttribute('d', 'M8 2.5a5.5 5.5 0 0 1 0 11Z');
            half.setAttribute('fill', 'currentColor');
            half.setAttribute('stroke', 'none');
            svg.append(c, half);
        }

        return svg;
    }
    // #endregion

    // #region State & Theme Detection
    const THEME_MODES = ['auto', 'dark', 'light'];
    const DARK_TOKEN_RE = /(?:^|[\s_-])dark(?:$|[\s_-])/i;
    const LIGHT_TOKEN_RE = /(?:^|[\s_-])light(?:$|[\s_-])/i;
    const THEME_ATTRS = [
        'data-theme', 'data-mode', 'data-color-scheme',
        'data-color-mode', 'data-bs-theme', 'theme', 'color-scheme'
    ];

    function loadThemeMode() {
        const saved = gmGet(THEME_KEY, 'auto');
        return THEME_MODES.includes(saved) ? saved : 'auto';
    }

    function normalizeTypingMs(val) {
        if (!Number.isFinite(val)) return DEFAULT_TYPING_MS;
        let closest = TYPING_PRESETS[0];
        let bestDiff = Math.abs(val - closest);
        for (const preset of TYPING_PRESETS) {
            const diff = Math.abs(val - preset);
            if (diff < bestDiff) {
                bestDiff = diff;
                closest = preset;
            }
        }
        return closest;
    }

    function typingPresetIndex(ms) {
        const idx = TYPING_PRESETS.indexOf(normalizeTypingMs(ms));
        return idx >= 0 ? idx : 2;
    }

    function loadConfig() {
        const result = { ...DEFAULTS };

        for (const key of Object.keys(DEFAULTS)) {
            const value = gmGet(settingStorageKey(key), DEFAULTS[key]);

            if (typeof DEFAULTS[key] === 'boolean') {
                if (typeof value === 'boolean') result[key] = value;
            } else if (key === 'typingFlushMs') {
                if (typeof value === 'number') result[key] = normalizeTypingMs(value);
            } else if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
                result[key] = Math.min(MAX_THRESHOLD, Math.floor(value));
            }
        }

        return result;
    }

    function saveConfig(key) {
        gmSet(settingStorageKey(key), state.config[key]);
    }

    const state = {
        siteDisabled: Boolean(gmGet(DISABLED_KEY, false)),
        config: loadConfig(),
        themeMode: loadThemeMode(),
        locked: Boolean(gmGet(LOCKED_KEY, true)),
        collapsed: Boolean(gmGet(COLLAPSED_KEY, false)),
        active: false,
        turns: [],
        turnCount: 0,
        lastPath: location.pathname + location.search,
        threadMaxCount: 0,

        observer: null,
        turnObserver: null,
        themeObserver: null,
        themeObservedTargets: new WeakSet(),
        themeTargets: [],
        themeSig: '',
        themeIsLight: false,
        themeAt: 0,
        themeRaf: 0,
        themeTimer: null,
        scroller: null,
        observed: new Set(),
        imgDone: new WeakSet(),
        thinkingDone: new WeakSet(),
        scanQueued: false,
        lastScanAt: 0,

        pendingInputTarget: null,
        typingTimer: null,
        bypassEvents: new WeakSet(),

        menuOpen: false,
        statusTimer: null,
        scanTimer: null,
        globalUIEventsBound: false,
        suppressClick: false,

        root: null,
        trigger: null,
        menu: null,
        langMenu: null,
        themeMenu: null,
        themeBtn: null,
        dot: null,
        headDot: null,
        triggerLabel: null,
        collapseBtn: null,
        lockBtn: null,
        statTurns: null,
        stepperValue: null,
        stepperInput: null,
        thresholdResetBtn: null,
        typingRangeWrap: null,
        typingRangeInput: null,
        typingRangeVal: null,
        switches: {}
    };

    function setSiteDisabled(disabled) {
        gmSet(DISABLED_KEY, disabled);
    }

    function parseColor(color) {
        const str = (color || '').trim();
        if (!str) return null;

        const rgb = /rgba?\(\s*(\d+(?:\.\d+)?)[,\s]+(\d+(?:\.\d+)?)[,\s]+(\d+(?:\.\d+)?)(?:\s*[,/]\s*(\d+(?:\.\d+)?))?\s*\)/i.exec(str);
        if (rgb) {
            return {
                r: Number(rgb[1]),
                g: Number(rgb[2]),
                b: Number(rgb[3]),
                a: rgb[4] !== undefined ? Number(rgb[4]) : 1
            };
        }

        const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(str);
        if (hex) {
            const h = hex[1].length === 3
                ? hex[1].split('').map(c => c + c).join('')
                : hex[1];
            return {
                r: parseInt(h.slice(0, 2), 16),
                g: parseInt(h.slice(2, 4), 16),
                b: parseInt(h.slice(4, 6), 16),
                a: 1
            };
        }

        return null;
    }

    function readExplicitTheme(el) {
        if (!el) return null;

        for (const attr of THEME_ATTRS) {
            const val = el.getAttribute?.(attr);
            if (!val) continue;
            if (DARK_TOKEN_RE.test(val)) return false;
            if (LIGHT_TOKEN_RE.test(val)) return true;
        }

        const cls = typeof el.className === 'string' ? el.className : '';
        if (cls) {
            if (DARK_TOKEN_RE.test(cls)) return false;
            if (LIGHT_TOKEN_RE.test(cls)) return true;
        }

        return null;
    }

    function firstOpaqueBg(startEl) {
        let el = startEl;
        while (el && el.nodeType === 1) {
            if (el !== state.root && !state.root?.contains(el)) {
                const bg = parseColor(getComputedStyle(el).backgroundColor);
                if (bg && bg.a >= 0.5) return bg;
            }
            el = el.parentElement;
        }
        return null;
    }

    function detectPageIsLight() {
        try {
            const html = document.documentElement;
            const body = document.body;
            const appRoot = document.querySelector(
                'ms-app, chat-app, mat-sidenav-container, bard-sidenav-container, app-root, main, #root, #app, .theme-wrapper, .ant-layout'
            );
            const scroller = SITE.scroller ? document.querySelector(SITE.scroller) : null;

            // 1. Explicit theme classes/attributes (body first, as Material sites override html on body)
            for (const el of [body, appRoot, body?.firstElementChild, html]) {
                const explicit = readExplicitTheme(el);
                if (explicit !== null) return explicit;
            }

            // 2. Real painted background walking inside-out (scroller -> app containers -> body -> html)
            for (const anchor of [scroller, appRoot, body, html]) {
                if (!anchor) continue;
                const bg = firstOpaqueBg(anchor);
                if (bg) {
                    const lum = (0.299 * bg.r + 0.587 * bg.g + 0.114 * bg.b) / 255;
                    return lum > 0.55;
                }
            }

            // 3. Unambiguous CSS color-scheme (body first, ignore dual "dark light")
            for (const el of [body, appRoot, html]) {
                if (!el) continue;
                const cs = getComputedStyle(el).colorScheme || '';
                const hasDark = /\bdark\b/i.test(cs);
                const hasLight = /\blight\b/i.test(cs);
                if (hasDark && !hasLight) return false;
                if (hasLight && !hasDark) return true;
            }

            // 4. Text luminance fallback
            for (const el of [scroller, appRoot, body, html]) {
                if (!el) continue;
                const fg = parseColor(getComputedStyle(el).color);
                if (fg && fg.a > 0.1) {
                    const fgLum = (0.299 * fg.r + 0.587 * fg.g + 0.114 * fg.b) / 255;
                    if (fgLum < 0.45) return true;
                    if (fgLum > 0.55) return false;
                }
            }

            // 5. OS preference fallback
            return window.matchMedia?.('(prefers-color-scheme: light)').matches ?? false;
        } catch {
            return false;
        }
    }

    function detectPageIsLightCached(force = false) {
        const h = document.documentElement;
        const b = document.body;
        const sig = `${h.className}|${b?.className || ''}|${h.getAttribute('data-theme') || ''}|${b?.getAttribute('data-theme') || ''}|${h.getAttribute('data-color-mode') || ''}`;
        const now = performance.now();

        if (!force && sig === state.themeSig && now - state.themeAt < 1000) {
            return state.themeIsLight;
        }

        state.themeSig = sig;
        state.themeAt = now;
        state.themeIsLight = detectPageIsLight();
        return state.themeIsLight;
    }

    function applyTheme(force = false) {
        if (!state.root) return;
        const isLight = state.themeMode === 'light' || (state.themeMode === 'auto' && detectPageIsLightCached(force));
        state.root.classList.toggle('theme-light', isLight);
    }

    function scheduleThemeCheck(withTransitionCheck = true) {
        if (state.themeMode !== 'auto') return;

        if (!state.themeRaf) {
            state.themeRaf = requestAnimationFrame(() => {
                state.themeRaf = 0;
                applyTheme(true);
            });
        }

        if (withTransitionCheck) {
            clearTimeout(state.themeTimer);
            state.themeTimer = setTimeout(() => applyTheme(true), 320);
        }
    }

    function observeThemeTargets() {
        if (!state.themeObserver) return;

        // MutationObserver has no .unobserve(); reset if any tracked node was detached
        if (state.themeTargets.some(el => !el.isConnected)) {
            state.themeObserver.disconnect();
            state.themeObservedTargets = new WeakSet();
            state.themeTargets = [];
        }

        const attrs = ['class', 'style', ...THEME_ATTRS];
        const targets = [
            document.documentElement,
            document.body,
            document.querySelector('ms-app, chat-app, app-root, #root, #app, main')
        ];

        for (const el of targets) {
            if (!el || el === state.root || state.root?.contains(el) || state.themeObservedTargets.has(el)) continue;
            state.themeObservedTargets.add(el);
            state.themeTargets.push(el);
            state.themeObserver.observe(el, { attributes: true, attributeFilter: attrs });
        }
    }

    function setupThemeWatcher() {
        try {
            const mq = window.matchMedia?.('(prefers-color-scheme: light)');
            mq?.addEventListener?.('change', () => scheduleThemeCheck(true));
        } catch {}

        if (!state.themeObserver) {
            state.themeObserver = new MutationObserver(() => scheduleThemeCheck(true));
        }

        observeThemeTargets();
    }
    // #endregion

    // #region Styles
    const turnSel = (prefix, suffix = '') =>
        TURN_SELECTORS.map(s => `${prefix} ${s}${suffix}`).join(',\n');

    const insideTurns = `:is(${TURN_SELECTORS.map(s => `${s}, ${s} *`).join(', ')})`;
    const A = 'html.ai5-active';
    const SAFE_ANIM_CHILDREN = ' :is(p, pre, code, table, span, a, img, svg, canvas, li, blockquote)';
    const THINKING_SELECTOR = ':is(ms-thought-chunk, model-thoughts, .ds-think-content, [data-testid="conversation-trace"], .toolcall-flow)';

    const OPT_CSS = `
        ${turnSel(`${A}.ai5-freeze.ai5-with-prerender`, ':not(.ai5-near):not(:focus-within)')},
        ${turnSel(`${A}.ai5-freeze:not(.ai5-with-prerender)`, ':not(:focus-within)')} {
            content-visibility: auto;
            contain-intrinsic-size: auto ${CONFIG.intrinsicHeight};
        }

        ${turnSel(`${A}.ai5-blocks.ai5-with-prerender`, ':not(.ai5-near) pre:not(:focus-within)')},
        ${turnSel(`${A}.ai5-blocks.ai5-with-prerender`, ':not(.ai5-near) table:not(:focus-within)')},
        ${turnSel(`${A}.ai5-blocks:not(.ai5-with-prerender)`, ' pre:not(:focus-within)')},
        ${turnSel(`${A}.ai5-blocks:not(.ai5-with-prerender)`, ' table:not(:focus-within)')} {
            content-visibility: auto;
            contain-intrinsic-size: auto ${CONFIG.blockIntrinsicHeight};
        }

        ${turnSel(`${A}.ai5-collapse-thinking`, `.ai5-old-turn ${THINKING_SELECTOR}:not(:focus-within)`)} {
            content-visibility: auto;
            contain-intrinsic-size: auto ${CONFIG.thinkingIntrinsicHeight};
        }

        ${turnSel(`${A}.ai5-contain`)} {
            contain: layout style;
        }

        ${turnSel(`${A}.ai5-freeze`, ':focus-within')},
        ${turnSel(`${A}.ai5-contain`, ':focus-within')},
        ${turnSel(`${A}.ai5-blocks`, ' pre:focus-within')},
        ${turnSel(`${A}.ai5-blocks`, ' table:focus-within')} {
            content-visibility: visible !important;
            contain: none !important;
        }

        ${A}.ai5-effects-off *:not(${insideTurns}) {
            -webkit-backdrop-filter: none !important;
            backdrop-filter: none !important;
        }

        ${turnSel(`${A}.ai5-no-anim`, SAFE_ANIM_CHILDREN)} {
            animation-duration: 0.001ms !important;
            animation-delay: 0s !important;
            animation-iteration-count: 1 !important;
            transition-duration: 0.001ms !important;
            transition-delay: 0s !important;
        }

        ${turnSel(`${A}.ai5-no-anim`, ' :is(canvas.avatar-rive-canvas, .avatar-rive canvas, .segment-avatar canvas)')} {
            display: none !important;
        }

        html.ai5-active.ai5-no-anim {
            scroll-behavior: auto !important;
        }

        ${turnSel(`${A}.ai5-light`)},
        ${turnSel(`${A}.ai5-light`, ' *')} {
            box-shadow: none !important;
            text-shadow: none !important;
        }

        ${A}.ai5-compact-code pre {
            max-height: 460px !important;
            overflow: auto !important;
        }
    `;

    const UI_CSS = `
        #${UI_ID},
        #${UI_ID} * {
            box-sizing: border-box;
            margin: 0;
            font-family: "Segoe UI Variable", "Segoe UI", system-ui, -apple-system, BlinkMacSystemFont, sans-serif;
            -webkit-font-smoothing: antialiased;
        }

        #${UI_ID} {
            --al-bg: #121214;
            --al-surface: #1a1a1e;
            --al-surface-hover: #24242a;
            --al-card-bg: linear-gradient(180deg, rgba(255, 255, 255, 0.035), rgba(255, 255, 255, 0.015));
            --al-badge-bg: rgba(255, 255, 255, 0.04);
            --al-border: rgba(255, 255, 255, 0.07);
            --al-border-strong: rgba(255, 255, 255, 0.14);
            --al-text: #f4f4f5;
            --al-muted: #8d8d96;
            --al-accent: #8b9bff;
            --al-accent-strong: #a3b0ff;
            --al-accent-fg: #0d0e1a;
            --al-switch-off: #34343a;
            --al-knob-off: #b4b4bc;
            --al-scrollbar: rgba(255, 255, 255, 0.18);
            --al-shadow-sm: 0 6px 18px rgba(0, 0, 0, 0.4);
            --al-shadow-md: 0 14px 34px rgba(0, 0, 0, 0.6);
            --al-shadow-lg: 0 24px 56px rgba(0, 0, 0, 0.6);
            --al-ok: #4ade80;
            --al-wait: #fbbf24;
            --al-danger: #ff6b6b;
            --al-power-text: #fca5a5;
            --al-ease: cubic-bezier(0.2, 0.8, 0.2, 1);

            position: fixed;
            right: ${DEFAULT_POS.r}px;
            bottom: ${DEFAULT_POS.b}px;
            z-index: 2147483647;
            user-select: none;
            color: var(--al-text);
        }

        #${UI_ID}.theme-light {
            --al-bg: #ffffff;
            --al-surface: #f4f5f7;
            --al-surface-hover: #eaecf2;
            --al-card-bg: #f4f5f7;
            --al-badge-bg: rgba(115, 103, 240, 0.08);
            --al-border: rgba(15, 23, 42, 0.08);
            --al-border-strong: rgba(15, 23, 42, 0.16);
            --al-text: #111827;
            --al-muted: #6b7280;
            --al-accent: #7367f0;
            --al-accent-strong: #5e52dc;
            --al-accent-fg: #ffffff;
            --al-switch-off: #cbd5e1;
            --al-knob-off: #ffffff;
            --al-scrollbar: rgba(15, 23, 42, 0.2);
            --al-shadow-sm: 0 6px 18px rgba(15, 23, 42, 0.12);
            --al-shadow-md: 0 14px 34px rgba(15, 23, 42, 0.16);
            --al-shadow-lg: 0 22px 52px rgba(15, 23, 42, 0.2);
            --al-ok: #16a34a;
            --al-wait: #d97706;
            --al-danger: #dc2626;
            --al-power-text: #dc2626;
        }

        #${UI_ID} .al-trigger {
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 8px;
            height: 34px;
            padding: 0 14px 0 12px;
            border-radius: 999px;
            border: 1px solid var(--al-border-strong);
            background: var(--al-bg);
            color: var(--al-text);
            font-size: 12.5px;
            font-weight: 500;
            letter-spacing: 0.005em;
            cursor: pointer;
            box-shadow: var(--al-shadow-sm);
            transition: background 0.15s var(--al-ease), border-color 0.15s var(--al-ease),
                        transform 0.12s var(--al-ease), opacity 0.15s ease;
        }

        #${UI_ID} .al-trigger.unlocked {
            cursor: grab;
            touch-action: none;
            border-color: var(--al-accent);
            box-shadow: 0 0 0 2px rgba(139, 155, 255, 0.2), var(--al-shadow-sm);
        }

        #${UI_ID} .al-trigger:hover {
            background: var(--al-surface);
            border-color: var(--al-border-strong);
        }

        #${UI_ID} .al-trigger.unlocked:hover {
            border-color: var(--al-accent-strong);
        }

        #${UI_ID} .al-trigger:active {
            transform: scale(0.97);
        }

        #${UI_ID}.dragging .al-trigger {
            cursor: grabbing;
            transition: none;
            transform: scale(1.03);
        }

        #${UI_ID} .al-trigger.collapsed {
            width: 28px;
            height: 28px;
            padding: 0;
            gap: 0;
            opacity: 0.55;
        }

        #${UI_ID} .al-trigger.collapsed:hover,
        #${UI_ID}.menu-open .al-trigger.collapsed,
        #${UI_ID}.dragging .al-trigger.collapsed {
            opacity: 1;
        }

        #${UI_ID} .al-trigger.collapsed .al-label {
            display: none;
        }

        #${UI_ID} .al-trigger:focus-visible,
        #${UI_ID} .al-switch:focus-visible,
        #${UI_ID} .al-btn:focus-visible,
        #${UI_ID} .al-power-btn:focus-visible,
        #${UI_ID} .al-gh-btn:focus-visible,
        #${UI_ID} .al-lang-btn:focus-visible,
        #${UI_ID} .al-theme-btn:focus-visible,
        #${UI_ID} .al-step-btn:focus-visible,
        #${UI_ID} .al-step-val-btn:focus-visible,
        #${UI_ID} .al-range-val:focus-visible,
        #${UI_ID} .al-link-reset:focus-visible,
        #${UI_ID} .al-foot-btn:focus-visible {
            outline: 2px solid var(--al-accent);
            outline-offset: 2px;
        }

        #${UI_ID} .al-dot {
            width: 7px;
            height: 7px;
            border-radius: 50%;
            flex-shrink: 0;
            background: var(--al-muted);
            transition: background 0.2s ease, box-shadow 0.2s ease;
        }

        #${UI_ID} .al-trigger.collapsed .al-dot {
            width: 9px;
            height: 9px;
        }

        #${UI_ID} .al-dot.on {
            background: var(--al-ok);
            box-shadow: 0 0 0 3px rgba(74, 222, 128, 0.18);
        }

        #${UI_ID} .al-dot.wait {
            background: var(--al-wait);
            box-shadow: 0 0 0 3px rgba(251, 191, 36, 0.16);
        }

        #${UI_ID} .al-panel {
            position: absolute;
            right: 0;
            bottom: 44px;
            width: min(656px, calc(100vw - 16px));
            display: flex;
            flex-direction: column;
            padding: 16px;
            border-radius: 18px;
            border: 1px solid var(--al-border-strong);
            background: var(--al-bg);
            box-shadow: var(--al-shadow-lg);
            transform-origin: bottom right;
            opacity: 0;
            visibility: hidden;
            transform: translateY(6px) scale(0.97);
            pointer-events: none;
            transition:
                opacity 0.16s var(--al-ease),
                transform 0.16s var(--al-ease),
                visibility 0s linear 0.16s;
        }

        #${UI_ID} .al-panel.disabled-mode {
            width: min(360px, calc(100vw - 16px));
        }

        #${UI_ID} .al-panel.below {
            bottom: auto;
            top: 44px;
            transform-origin: top right;
            transform: translateY(-6px) scale(0.97);
        }

        #${UI_ID} .al-panel.open {
            opacity: 1;
            visibility: visible;
            transform: translateY(0) scale(1);
            pointer-events: auto;
            transition:
                opacity 0.16s var(--al-ease),
                transform 0.16s var(--al-ease),
                visibility 0s;
        }

        #${UI_ID} .al-head {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            margin-bottom: 12px;
            flex-shrink: 0;
        }

        #${UI_ID} .al-head-left {
            display: flex;
            align-items: center;
            gap: 8px;
            min-width: 0;
        }

        #${UI_ID} .al-title {
            font-size: 14.5px;
            font-weight: 650;
            letter-spacing: -0.015em;
            white-space: nowrap;
        }

        #${UI_ID} .al-build-badge {
            padding: 2px 8px;
            border-radius: 999px;
            border: 1px solid var(--al-border);
            background: var(--al-badge-bg);
            color: var(--al-muted);
            font-size: 10.5px;
            font-weight: 550;
            letter-spacing: 0.01em;
            white-space: nowrap;
        }

        #${UI_ID} .al-head-actions {
            display: flex;
            align-items: center;
            gap: 8px;
            flex-shrink: 0;
        }

        #${UI_ID} .al-head-group {
            display: inline-flex;
            align-items: center;
            gap: 2px;
            padding: 2px;
            border-radius: 9px;
            border: 1px solid var(--al-border-strong);
            background: var(--al-surface);
        }

        #${UI_ID} .al-gh-btn,
        #${UI_ID} .al-theme-btn {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            width: 26px;
            height: 24px;
            padding: 0;
            border-radius: 6px;
            border: 0;
            background: transparent;
            color: var(--al-muted);
            text-decoration: none;
            cursor: pointer;
            flex-shrink: 0;
            transition: background 0.14s ease, color 0.14s ease, transform 0.1s ease;
        }

        #${UI_ID} .al-gh-btn:hover,
        #${UI_ID} .al-theme-btn:hover {
            background: var(--al-surface-hover);
            color: var(--al-text);
        }

        #${UI_ID} .al-gh-btn:active,
        #${UI_ID} .al-theme-btn:active {
            transform: scale(0.94);
        }

        #${UI_ID} .al-lang,
        #${UI_ID} .al-theme {
            position: relative;
        }

        #${UI_ID} .al-lang-btn {
            width: 30px;
            height: 24px;
            padding: 0;
            display: flex;
            align-items: center;
            justify-content: center;
            border-radius: 6px;
            border: 0;
            background: transparent;
            cursor: pointer;
            transition: background 0.14s ease, transform 0.1s ease;
        }

        #${UI_ID} .al-lang-btn:hover {
            background: var(--al-surface-hover);
        }

        #${UI_ID} .al-lang-btn:active {
            transform: scale(0.94);
        }

        #${UI_ID} .al-flag-svg {
            display: block;
            border-radius: 2px;
            box-shadow: 0 0 0 1px var(--al-border-strong);
            flex-shrink: 0;
        }

        #${UI_ID} .al-dropdown-menu {
            position: absolute;
            top: calc(100% + 8px);
            right: -2px;
            min-width: 144px;
            max-height: 200px;
            overflow-y: auto;
            overscroll-behavior: contain;
            scrollbar-width: thin;
            scrollbar-color: var(--al-scrollbar) transparent;
            padding: 4px;
            border-radius: 11px;
            border: 1px solid var(--al-border-strong);
            background: var(--al-bg);
            box-shadow: var(--al-shadow-md);
            z-index: 20;
            transform-origin: top right;
            opacity: 0;
            visibility: hidden;
            transform: translateY(-6px) scale(0.96);
            pointer-events: none;
            transition:
                opacity 0.16s var(--al-ease),
                transform 0.16s var(--al-ease),
                visibility 0s linear 0.16s;
        }

        #${UI_ID} .al-dropdown-menu.open {
            opacity: 1;
            visibility: visible;
            transform: translateY(0) scale(1);
            pointer-events: auto;
            transition:
                opacity 0.16s var(--al-ease),
                transform 0.16s var(--al-ease),
                visibility 0s;
        }

        #${UI_ID} .al-dropdown-option {
            display: flex;
            align-items: center;
            gap: 9px;
            width: 100%;
            padding: 7px 10px;
            border: 0;
            border-radius: 7px;
            background: transparent;
            color: var(--al-text);
            text-align: left;
            font-size: 12px;
            cursor: pointer;
            transition: background 0.12s ease;
        }

        #${UI_ID} .al-dropdown-option:hover {
            background: var(--al-surface-hover);
        }

        #${UI_ID} .al-dropdown-option.active {
            background: rgba(115, 103, 240, 0.16);
            color: var(--al-accent-strong);
        }

        #${UI_ID} .al-power-btn {
            height: 30px;
            padding: 0 11px;
            border-radius: 9px;
            border: 1px solid rgba(255, 107, 107, 0.28);
            background: rgba(255, 107, 107, 0.08);
            color: var(--al-power-text);
            font-size: 11.5px;
            font-weight: 550;
            cursor: pointer;
            transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease, transform 0.1s ease;
        }

        #${UI_ID} .al-power-btn:hover {
            background: rgba(255, 107, 107, 0.18);
            border-color: rgba(255, 107, 107, 0.5);
            color: var(--al-danger);
        }

        #${UI_ID} .al-power-btn:active {
            transform: scale(0.96);
        }

        #${UI_ID} .al-top-row {
            display: grid;
            grid-template-columns: 1fr 2fr;
            gap: 8px;
            margin-bottom: 14px;
            flex-shrink: 0;
        }

        #${UI_ID} .al-stat {
            display: flex;
            flex-direction: column;
            justify-content: center;
            padding: 11px 14px;
            border-radius: 13px;
            background: var(--al-card-bg);
            border: 1px solid var(--al-border);
            min-height: 60px;
        }

        #${UI_ID} .al-stat-value {
            font-size: 18px;
            font-weight: 650;
            letter-spacing: -0.02em;
            font-variant-numeric: tabular-nums;
            line-height: 1.2;
        }

        #${UI_ID} .al-stat-label {
            margin-top: 3px;
            font-size: 11px;
            color: var(--al-muted);
        }

        #${UI_ID} .al-threshold-card {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 14px;
            padding: 11px 14px;
            border-radius: 13px;
            background: var(--al-card-bg);
            border: 1px solid var(--al-border);
            min-height: 60px;
        }

        #${UI_ID} .al-threshold-info {
            min-width: 0;
        }

        #${UI_ID} .al-threshold-title {
            font-size: 12.5px;
            font-weight: 600;
            color: var(--al-text);
            display: flex;
            align-items: center;
            gap: 8px;
        }

        #${UI_ID} .al-threshold-desc {
            margin-top: 3px;
            font-size: 11px;
            color: var(--al-muted);
            line-height: 1.3;
        }

        #${UI_ID} .al-link-reset {
            border: 0;
            background: transparent;
            padding: 0;
            font-size: 11px;
            font-weight: 500;
            color: var(--al-accent);
            cursor: pointer;
            transition: color 0.12s ease;
        }

        #${UI_ID} .al-link-reset:hover {
            color: var(--al-accent-strong);
            text-decoration: underline;
        }

        #${UI_ID} .al-stepper-inline {
            display: flex;
            align-items: center;
            gap: 6px;
            flex-shrink: 0;
        }

        #${UI_ID} .al-step-btn {
            width: 28px;
            height: 28px;
            padding: 0;
            border-radius: 8px;
            border: 1px solid var(--al-border-strong);
            background: transparent;
            color: var(--al-text);
            font-size: 14px;
            line-height: 1;
            cursor: pointer;
            flex-shrink: 0;
            transition: background 0.12s ease;
        }

        #${UI_ID} .al-step-btn:hover {
            background: var(--al-surface-hover);
        }

        #${UI_ID} .al-step-val-btn {
            min-width: 68px;
            height: 28px;
            padding: 0 10px;
            border-radius: 8px;
            border: 1px solid var(--al-border-strong);
            background: var(--al-bg);
            color: var(--al-text);
            text-align: center;
            font-size: 12.5px;
            font-weight: 600;
            font-variant-numeric: tabular-nums;
            cursor: text;
            transition: background 0.15s ease, border-color 0.15s ease;
        }

        #${UI_ID} .al-step-val-btn:hover {
            background: var(--al-surface-hover);
            border-color: var(--al-accent);
        }

        #${UI_ID} .al-step-input {
            width: 68px;
            height: 28px;
            padding: 0 8px;
            border-radius: 8px;
            border: 1px solid var(--al-accent);
            background: var(--al-surface);
            color: var(--al-text);
            text-align: center;
            font-size: 12.5px;
            font-weight: 600;
            font-variant-numeric: tabular-nums;
            outline: none;
            box-shadow: 0 0 0 3px rgba(115, 103, 240, 0.16);
        }

        #${UI_ID} .al-step-input::-webkit-inner-spin-button,
        #${UI_ID} .al-step-input::-webkit-outer-spin-button {
            -webkit-appearance: none;
            margin: 0;
        }

        #${UI_ID} .al-note {
            margin-bottom: 12px;
            padding: 10px 12px;
            border-radius: 12px;
            background: var(--al-surface);
            border: 1px solid var(--al-border);
            font-size: 12px;
            line-height: 1.45;
            color: var(--al-muted);
        }

        #${UI_ID} .al-scroll {
            flex: 1 1 auto;
            min-height: 0;
            overflow-y: auto;
            margin: 0 -6px;
            padding: 0 6px;
            scrollbar-width: thin;
            scrollbar-color: var(--al-scrollbar) transparent;
        }

        #${UI_ID} .al-grid {
            display: grid;
            grid-template-columns: repeat(2, minmax(0, 1fr));
            gap: 12px;
            align-items: stretch;
        }

        #${UI_ID} .al-col {
            display: flex;
            flex-direction: column;
            min-width: 0;
        }

        #${UI_ID} .al-group-label {
            margin: 0 4px 6px;
            font-size: 10.5px;
            font-weight: 600;
            letter-spacing: 0.08em;
            text-transform: uppercase;
            color: var(--al-muted);
        }

        #${UI_ID} .al-list {
            flex: 1 1 auto;
            display: flex;
            flex-direction: column;
            border-radius: 14px;
            background: var(--al-surface);
            border: 1px solid var(--al-border);
            overflow: hidden;
        }

        #${UI_ID} .al-row {
            flex: 1 0 auto;
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            padding: 9px 12px;
            cursor: pointer;
            transition: background 0.15s ease;
        }

        #${UI_ID} .al-row + .al-row {
            border-top: 1px solid var(--al-border);
        }

        #${UI_ID} .al-row:hover {
            background: var(--al-surface-hover);
        }

        #${UI_ID} .al-row-main {
            min-width: 0;
            flex: 1 1 auto;
        }

        #${UI_ID} .al-row-title {
            font-size: 12.5px;
            font-weight: 550;
            line-height: 1.3;
        }

        #${UI_ID} .al-row-desc {
            margin-top: 3px;
            font-size: 11px;
            line-height: 1.35;
            color: var(--al-muted);
        }

        #${UI_ID} .al-subcontrol {
            display: flex;
            align-items: center;
            gap: 8px;
            margin-top: 7px;
            padding-top: 6px;
            border-top: 1px dashed var(--al-border);
            cursor: default;
            transition: opacity 0.15s ease;
        }

        #${UI_ID} .al-subcontrol.disabled {
            opacity: 0.42;
        }

        #${UI_ID} .al-subcontrol-label {
            font-size: 10.5px;
            color: var(--al-muted);
            white-space: nowrap;
        }

        #${UI_ID} .al-range {
            -webkit-appearance: none;
            appearance: none;
            flex: 1 1 auto;
            min-width: 72px;
            height: 4px;
            border-radius: 999px;
            background: linear-gradient(
                to right,
                var(--al-accent) 0%,
                var(--al-accent) var(--al-pct, 50%),
                var(--al-switch-off) var(--al-pct, 50%),
                var(--al-switch-off) 100%
            );
            outline: none;
            cursor: pointer;
        }

        #${UI_ID} .al-range:disabled {
            cursor: not-allowed;
        }

        #${UI_ID} .al-range::-webkit-slider-thumb {
            -webkit-appearance: none;
            appearance: none;
            width: 12px;
            height: 12px;
            border-radius: 50%;
            background: #ffffff;
            border: 2px solid var(--al-accent);
            box-shadow: 0 1px 3px rgba(0, 0, 0, 0.35);
            transition: transform 0.12s ease;
        }

        #${UI_ID} .al-range:not(:disabled)::-webkit-slider-thumb:hover {
            transform: scale(1.15);
        }

        #${UI_ID} .al-range::-moz-range-thumb {
            width: 12px;
            height: 12px;
            border-radius: 50%;
            background: #ffffff;
            border: 2px solid var(--al-accent);
            box-shadow: 0 1px 3px rgba(0, 0, 0, 0.35);
        }

        #${UI_ID} .al-range-val {
            min-width: 48px;
            padding: 2px 6px;
            border-radius: 6px;
            border: 1px solid var(--al-border);
            background: var(--al-bg);
            text-align: center;
            font-size: 11px;
            font-weight: 600;
            font-variant-numeric: tabular-nums;
            color: var(--al-text);
            white-space: nowrap;
            cursor: pointer;
            transition: border-color 0.12s ease, background 0.12s ease;
        }

        #${UI_ID} .al-range-val:not(:disabled):hover {
            border-color: var(--al-accent);
            background: var(--al-surface-hover);
        }

        #${UI_ID} .al-range-val:disabled {
            cursor: not-allowed;
        }

        #${UI_ID} .al-switch {
            position: relative;
            flex-shrink: 0;
            width: 36px;
            height: 20px;
            padding: 0;
            border: 0;
            border-radius: 999px;
            background: var(--al-switch-off);
            cursor: pointer;
            transition: background 0.18s var(--al-ease);
        }

        #${UI_ID} .al-switch.on {
            background: var(--al-accent);
        }

        #${UI_ID} .al-knob {
            position: absolute;
            top: 3px;
            left: 3px;
            width: 14px;
            height: 14px;
            border-radius: 50%;
            background: var(--al-knob-off);
            box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3);
            transition: transform 0.2s var(--al-ease), background 0.18s ease;
        }

        #${UI_ID} .al-switch.on .al-knob {
            transform: translateX(16px);
            background: #ffffff;
        }

        #${UI_ID} .al-footer-bar {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            flex-wrap: wrap;
            margin-top: 12px;
            padding-top: 10px;
            border-top: 1px solid var(--al-border);
            flex-shrink: 0;
        }

        #${UI_ID} .al-footer-group {
            display: flex;
            align-items: center;
            gap: 6px;
            flex-wrap: wrap;
        }

        #${UI_ID} .al-foot-btn {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            gap: 6px;
            height: 28px;
            padding: 0 11px;
            border-radius: 8px;
            border: 1px solid var(--al-border-strong);
            background: var(--al-surface);
            color: var(--al-muted);
            font-size: 11.5px;
            font-weight: 500;
            cursor: pointer;
            transition:
                background 0.2s var(--al-ease),
                color 0.2s var(--al-ease),
                border-color 0.2s var(--al-ease),
                box-shadow 0.2s var(--al-ease),
                transform 0.12s var(--al-ease);
        }

        #${UI_ID} .al-foot-btn:hover {
            background: var(--al-surface-hover);
            color: var(--al-text);
        }

        #${UI_ID} .al-foot-btn:active {
            transform: scale(0.96);
        }

        #${UI_ID} .al-foot-btn.active,
        #${UI_ID} .al-foot-btn.flashed,
        #${UI_ID} .al-foot-btn.flashed:hover {
            background: rgba(115, 103, 240, 0.16);
            border-color: rgba(115, 103, 240, 0.5);
            color: var(--al-accent-strong);
            box-shadow: 0 0 0 2px rgba(115, 103, 240, 0.14);
        }

        #${UI_ID} .al-reset-glyph {
            display: inline-block;
            line-height: 1;
            transition: transform 0.45s var(--al-ease);
        }

        #${UI_ID} .al-btn {
            width: 100%;
            height: 36px;
            border-radius: 10px;
            border: 1px solid var(--al-border-strong);
            background: transparent;
            color: var(--al-muted);
            font-size: 12.5px;
            font-weight: 500;
            cursor: pointer;
            transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease;
        }

        #${UI_ID} .al-btn.accent {
            background: var(--al-accent);
            border-color: var(--al-accent);
            color: var(--al-accent-fg);
            font-weight: 600;
        }

        #${UI_ID} .al-btn.accent:hover {
            background: var(--al-accent-strong);
            border-color: var(--al-accent-strong);
        }

        @media (max-width: 700px) {
            #${UI_ID} .al-panel {
                width: min(348px, calc(100vw - 16px));
            }
            #${UI_ID} .al-head {
                flex-wrap: wrap;
                gap: 8px;
            }
            #${UI_ID} .al-top-row,
            #${UI_ID} .al-grid {
                grid-template-columns: 1fr;
                gap: 10px;
            }
            #${UI_ID} .al-threshold-card {
                flex-direction: column;
                align-items: stretch;
                gap: 8px;
            }
            #${UI_ID} .al-footer-bar {
                justify-content: stretch;
            }
            #${UI_ID} .al-footer-group {
                width: 100%;
            }
            #${UI_ID} .al-foot-btn {
                flex: 1 1 auto;
            }
        }

        @media (prefers-reduced-motion: reduce) {
            #${UI_ID} *,
            #${UI_ID} {
                transition: none !important;
            }
        }
    `;

    function injectCSS(css) {
        try {
            if (typeof GM_addStyle === 'function') {
                GM_addStyle(css);
                return;
            }
        } catch {}

        const style = document.createElement('style');
        style.textContent = css;
        (document.head || document.documentElement).appendChild(style);
    }
    // #endregion

    // #region Typing Boost
    const isTextarea = target => target instanceof HTMLTextAreaElement;
    const typingEnabled = () => state.active && state.config.typingBoostEnabled;

    function clearPendingInput() {
        if (state.typingTimer) {
            clearTimeout(state.typingTimer);
            state.typingTimer = null;
        }
        state.pendingInputTarget = null;
    }

    function flushPendingInput() {
        const target = state.pendingInputTarget;
        clearPendingInput();

        if (!target || !target.isConnected) return;

        const ev = new InputEvent('input', {
            bubbles: true,
            inputType: 'insertText'
        });
        state.bypassEvents.add(ev);
        target.dispatchEvent(ev);
    }

    function scheduleInputFlush(target) {
        if (state.pendingInputTarget && state.pendingInputTarget !== target) {
            flushPendingInput();
        }

        state.pendingInputTarget = target;

        if (state.typingTimer) clearTimeout(state.typingTimer);
        state.typingTimer = setTimeout(flushPendingInput, state.config.typingFlushMs);
    }

    function shouldBufferKey(event) {
        if (event.ctrlKey || event.metaKey || event.altKey) return false;
        if (PASSTHROUGH_KEYS.has(event.key)) return false;
        return event.key.length === 1 || BUFFERED_KEYS.has(event.key);
    }

    function setupTypingBoost() {
        document.addEventListener('keydown', (event) => {
            if (!typingEnabled() ||
                state.bypassEvents.has(event) ||
                event.isComposing ||
                !isTextarea(event.target) ||
                MODIFIER_KEYS.has(event.key)) {
                return;
            }

            if (shouldBufferKey(event)) {
                event.stopImmediatePropagation();
            } else {
                flushPendingInput();
            }
        }, true);

        document.addEventListener('input', (event) => {
            if (!typingEnabled() ||
                state.bypassEvents.has(event) ||
                event.isComposing ||
                !isTextarea(event.target)) {
                return;
            }

            if (!BUFFERED_INPUT_TYPES.has(event.inputType)) {
                clearPendingInput();
                return;
            }

            event.stopImmediatePropagation();
            scheduleInputFlush(event.target);
        }, true);

        document.addEventListener('pointerdown', (event) => {
            if (state.pendingInputTarget && event.target !== state.pendingInputTarget) {
                flushPendingInput();
            }
        }, true);

        document.addEventListener('focusout', (event) => {
            if (state.pendingInputTarget && event.target === state.pendingInputTarget) {
                flushPendingInput();
            }
        }, true);

        document.addEventListener('focusin', (event) => {
            const target = event.target;
            if (state.active &&
                state.config.spellcheckOffEnabled &&
                (isTextarea(target) || target?.isContentEditable) &&
                target.getAttribute?.('spellcheck') !== 'false') {
                target.setAttribute('spellcheck', 'false');
            }
        }, { passive: true });

        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden') flushPendingInput();
        });

        window.addEventListener('pagehide', flushPendingInput);
    }
    // #endregion

    // #region Prerender, Lazy Images & Old Thinking
    function findScroller(turns) {
        if (SITE.scroller) {
            let hinted = null;
            for (const node of document.querySelectorAll(SITE.scroller)) {
                if (node.clientHeight < 100) continue;
                if (!hinted || node.scrollHeight > hinted.scrollHeight) hinted = node;
            }
            if (hinted) return hinted;
        }

        const last = turns[turns.length - 1];
        let element = last?.parentElement;

        while (element &&
               element !== document.body &&
               element !== document.documentElement) {
            const overflowY = getComputedStyle(element).overflowY;
            if (/(auto|scroll|overlay)/.test(overflowY) &&
                element.clientHeight >= 200 &&
                element.scrollHeight > element.clientHeight + 80) {
                return element;
            }
            element = element.parentElement;
        }

        return null;
    }

    function clearNearClasses() {
        for (const node of document.querySelectorAll('.ai5-near')) {
            node.classList.remove('ai5-near');
        }
    }

    function clearOldTurnClasses() {
        for (const node of document.querySelectorAll('.ai5-old-turn')) {
            node.classList.remove('ai5-old-turn');
        }
    }

    function stopPrerender() {
        if (state.observer) {
            state.observer.disconnect();
            state.observer = null;
        }
        state.scroller = null;
        state.observed.clear();
        clearNearClasses();
    }

    function syncPrerender(turns) {
        const wanted = state.active &&
            (state.config.freezeFarEnabled || state.config.blocksOptEnabled) &&
            state.config.prerenderEnabled &&
            turns.length > 0;

        if (!wanted) {
            if (state.observer) stopPrerender();
            return;
        }

        const scroller = findScroller(turns);
        const needRebuild = !state.observer ||
            (scroller && scroller !== state.scroller) ||
            (state.scroller && !state.scroller.isConnected);

        if (needRebuild) {
            if (state.observer) state.observer.disconnect();

            state.scroller = scroller;
            state.observed.clear();
            state.observer = new IntersectionObserver((entries) => {
                for (const entry of entries) {
                    entry.target.classList.toggle('ai5-near', entry.isIntersecting);
                }
            }, {
                root: scroller,
                rootMargin: `${CONFIG.prerenderMarginPx}px 0px`,
                threshold: 0
            });
        } else {
            for (const el of state.observed) {
                if (!el.isConnected) {
                    state.observer.unobserve(el);
                    state.observed.delete(el);
                }
            }
        }

        for (const turn of turns) {
            if (!state.observed.has(turn)) {
                state.observed.add(turn);
                state.observer.observe(turn);
            }
        }
    }

    function processImages(turns) {
        const limit = turns.length - 2;

        for (let i = 0; i < turns.length; i++) {
            const turn = turns[i];
            if (i < limit && state.imgDone.has(turn)) continue;

            for (const img of turn.querySelectorAll('img')) {
                if (img.loading !== 'lazy') img.loading = 'lazy';
                if (img.decoding !== 'async') img.decoding = 'async';
            }

            if (i < limit) state.imgDone.add(turn);
        }
    }

    function processOldThinking(turns) {
        if (!state.active || !state.config.collapseThinkingEnabled) {
            clearOldTurnClasses();
            return;
        }

        const limit = turns.length - 2;
        for (let i = 0; i < turns.length; i++) {
            const turn = turns[i];
            const isOld = i < limit;
            turn.classList.toggle('ai5-old-turn', isOld);
            if (!isOld || state.thinkingDone.has(turn)) continue;

            state.thinkingDone.add(turn);

            for (const details of turn.querySelectorAll('details[open]')) {
                details.open = false;
            }

            const toggles = turn.querySelectorAll(
                'ms-thought-chunk button[aria-expanded="true"], model-thoughts button[aria-expanded="true"], [data-testid="conversation-trace"] button[aria-expanded="true"]'
            );
            for (const btn of toggles) {
                if (!state.thinkingDone.has(btn)) {
                    state.thinkingDone.add(btn);
                    btn.click();
                }
            }
        }
    }
    // #endregion

    // #region Settings & Cross-Tab Sync
    function queryTurns() {
        try {
            return Array.from(document.querySelectorAll(TURN_SELECTOR_ALL));
        } catch {
            return [];
        }
    }

    function applyClasses() {
        const cl = document.documentElement.classList;
        cl.toggle('ai5-active', state.active);
        cl.toggle('ai5-with-prerender', state.config.prerenderEnabled);
        cl.toggle('ai5-freeze', state.config.freezeFarEnabled);
        cl.toggle('ai5-blocks', state.config.blocksOptEnabled);
        cl.toggle('ai5-contain', state.config.containOptEnabled);
        cl.toggle('ai5-effects-off', state.config.effectsOffEnabled);
        cl.toggle('ai5-no-anim', state.config.noAnimEnabled);
        cl.toggle('ai5-light', state.config.lightStylesEnabled);
        cl.toggle('ai5-compact-code', state.config.compactCodeEnabled);
        cl.toggle('ai5-collapse-thinking', state.config.collapseThinkingEnabled);
    }

    function applySettings() {
        applyClasses();

        if (!typingEnabled()) flushPendingInput();

        if (document.body) {
            if (state.active && state.config.spellcheckOffEnabled) {
                for (const el of document.querySelectorAll('textarea, [contenteditable="true"]')) {
                    el.setAttribute('spellcheck', 'false');
                }
            }

            syncPrerender(state.turns);
            if (state.active && state.config.lazyImagesEnabled) processImages(state.turns);
            processOldThinking(state.turns);
        }

        updateUI();
    }

    function setActive(next) {
        if (next === state.active) return false;
        state.active = next;
        return true;
    }

    function scan() {
        if (!document.body) return;

        observeThemeTargets();
        if (state.themeMode === 'auto') applyTheme();

        if (state.siteDisabled) return;

        state.lastScanAt = performance.now();

        const turns = queryTurns();
        state.turns = turns;

        let count = turns.length;
        try {
            if (SITE.count) count = SITE.count();
        } catch {}
        state.turnCount = count;

        const min = state.config.minTurns;
        const changed = setActive(min === 0 || count >= min);

        if (changed) {
            applySettings();
            return;
        }

        if (state.active) {
            syncPrerender(turns);
            if (state.config.lazyImagesEnabled) processImages(turns);
            processOldThinking(turns);
        }

        if (state.menuOpen) updateStatus();
    }

    function scheduleScan() {
        if (state.siteDisabled || state.scanQueued || !document.body) return;
        state.scanQueued = true;

        const run = () => {
            state.scanQueued = false;
            scan();
        };

        const elapsed = performance.now() - state.lastScanAt;
        if (elapsed >= CONFIG.scanThrottleMs) {
            queueMicrotask(run);
        } else {
            setTimeout(run, CONFIG.scanThrottleMs - elapsed);
        }
    }

    function setupTurnObserver() {
        const target = document.body || document.documentElement;
        if (!target || state.turnObserver) return;

        state.turnObserver = new MutationObserver((mutations) => {
            for (const mutation of mutations) {
                if (!mutation.addedNodes.length && !mutation.removedNodes.length) continue;

                const parent = mutation.target;
                if (parent instanceof Element) {
                    if (state.root && (parent === state.root || state.root.contains(parent))) continue;
                    if (parent.closest(TURN_SELECTOR_ALL)) continue;
                }

                for (const node of mutation.addedNodes) {
                    if (node.nodeType === 1 && node !== state.root) {
                        scheduleScan();
                        return;
                    }
                }
                for (const node of mutation.removedNodes) {
                    if (node.nodeType === 1 && node !== state.root) {
                        scheduleScan();
                        return;
                    }
                }
            }
        });

        state.turnObserver.observe(target, { childList: true, subtree: true });
    }

    function syncGlobalFromStorage() {
        let changed = false;
        for (const key of GLOBAL_SYNC_KEYS) {
            const val = gmGet(settingStorageKey(key), DEFAULTS[key]);
            if (typeof val === typeof DEFAULTS[key]) {
                const normalized = key === 'minTurns' ? Math.min(MAX_THRESHOLD, Math.max(0, Math.floor(val))) : val;
                if (normalized !== state.config[key]) {
                    state.config[key] = normalized;
                    changed = true;
                }
            }
        }

        const nextTheme = loadThemeMode();
        if (nextTheme !== state.themeMode) {
            state.themeMode = nextTheme;
            applyTheme(true);
            renderThemeButton();
        }

        const nextLocked = Boolean(gmGet(LOCKED_KEY, true));
        if (nextLocked !== state.locked) {
            state.locked = nextLocked;
            changed = true;
        }

        const nextCollapsed = Boolean(gmGet(COLLAPSED_KEY, false));
        if (nextCollapsed !== state.collapsed) {
            state.collapsed = nextCollapsed;
            changed = true;
        }

        if (changed) {
            scan();
            applySettings();
        }
    }

    function setupCrossTabSync() {
        if (typeof GM_addValueChangeListener !== 'function') return;

        try {
            for (const key of GLOBAL_SYNC_KEYS) {
                GM_addValueChangeListener(settingStorageKey(key), (_name, _oldVal, newVal) => {
                    if (typeof newVal !== typeof DEFAULTS[key]) return;
                    const normalized = key === 'minTurns'
                        ? Math.min(MAX_THRESHOLD, Math.max(0, Math.floor(newVal)))
                        : newVal;
                    if (normalized === state.config[key]) return;
                    state.config[key] = normalized;
                    scan();
                    applySettings();
                });
            }

            GM_addValueChangeListener(THEME_KEY, (_n, _o, newVal) => {
                if (!THEME_MODES.includes(newVal) || newVal === state.themeMode) return;
                state.themeMode = newVal;
                applyTheme(true);
                renderThemeButton();
            });

            GM_addValueChangeListener(LOCKED_KEY, (_n, _o, newVal) => {
                const next = Boolean(newVal);
                if (next === state.locked) return;
                state.locked = next;
                updateUI();
            });

            GM_addValueChangeListener(COLLAPSED_KEY, (_n, _o, newVal) => {
                const next = Boolean(newVal);
                if (next === state.collapsed) return;
                state.collapsed = next;
                updateUI();
                if (state.root) clampPosition(state.root);
                if (state.menuOpen) placePanel();
            });

            GM_addValueChangeListener(POS_KEY, (_n, _o, newVal, remote) => {
                if (!remote || !newVal || !state.root) return;
                if (Number.isFinite(newVal.r) && Number.isFinite(newVal.b)) {
                    setPosition(state.root, newVal.r, newVal.b);
                    clampPosition(state.root);
                    if (state.menuOpen) placePanel();
                }
            });

            GM_addValueChangeListener(LANGUAGE_KEY, (_n, _o, _newVal, remote) => {
                if (!remote) return;
                rebuildUI();
            });
        } catch {}
    }
    // #endregion

    // #region UI Rendering
    const SITE_KEYS = [
        'freezeFarEnabled',
        'prerenderEnabled',
        'blocksOptEnabled',
        'containOptEnabled',
        'typingBoostEnabled',
        'spellcheckOffEnabled'
    ];

    const GLOBAL_KEYS = [
        'effectsOffEnabled',
        'noAnimEnabled',
        'lightStylesEnabled',
        'compactCodeEnabled',
        'collapseThinkingEnabled',
        'lazyImagesEnabled'
    ];

    const SETTING_KEYS = [...SITE_KEYS, ...GLOBAL_KEYS];

    function updateSwitch(switchBtn, enabled) {
        if (!switchBtn) return;
        switchBtn.classList.toggle('on', enabled);
        switchBtn.setAttribute('aria-checked', String(enabled));
    }

    function updateTypingRangeUI() {
        if (!state.typingRangeInput || !state.typingRangeVal || !state.typingRangeWrap) return;

        const val = normalizeTypingMs(state.config.typingFlushMs);
        state.config.typingFlushMs = val;

        const idx = typingPresetIndex(val);
        const pct = (idx / (TYPING_PRESETS.length - 1)) * 100;

        state.typingRangeInput.value = String(idx);
        state.typingRangeInput.disabled = !state.config.typingBoostEnabled;
        state.typingRangeInput.style.setProperty('--al-pct', `${pct}%`);
        state.typingRangeVal.disabled = !state.config.typingBoostEnabled;
        state.typingRangeVal.textContent = `${val} ${tr('typingDelayUnit')}`;
        state.typingRangeWrap.classList.toggle('disabled', !state.config.typingBoostEnabled);
    }

    function updateStatus() {
        if (state.siteDisabled) return;

        if (state.statTurns) {
            state.statTurns.textContent = (!state.active && state.config.minTurns > 0)
                ? `${state.turnCount} / ${state.config.minTurns}`
                : String(state.turnCount);
        }

        if (state.stepperValue) {
            state.stepperValue.textContent = state.config.minTurns === 0
                ? tr('always')
                : String(state.config.minTurns);
        }

        if (state.thresholdResetBtn) {
            state.thresholdResetBtn.style.display = state.config.minTurns > 0 ? 'inline' : 'none';
        }
    }

    function updateDot(dotEl) {
        if (!dotEl) return;
        dotEl.classList.remove('on', 'wait');
        if (state.siteDisabled) return;

        const anyEnabled = SETTING_KEYS.some(key => state.config[key]);
        if (anyEnabled && state.active) dotEl.classList.add('on');
        else if (anyEnabled) dotEl.classList.add('wait');
    }

    function renderLockButton() {
        const btn = state.lockBtn;
        if (!btn) return;
        btn.textContent = '';
        btn.append(createLockSvg(state.locked));

        const label = document.createElement('span');
        label.textContent = state.locked ? tr('unpinBtn') : tr('pinBtn');
        btn.append(label);

        btn.classList.toggle('active', !state.locked);
        btn.title = state.locked ? tr('unpinTitle') : tr('pinTitle');
    }

    function themeLabel(mode) {
        if (mode === 'light') return tr('themeLight');
        if (mode === 'dark') return tr('themeDark');
        return tr('themeAuto');
    }

    function renderThemeButton() {
        const btn = state.themeBtn;
        if (btn) {
            btn.textContent = '';
            btn.appendChild(createThemeSvg(state.themeMode));
            btn.title = `${tr('themeTitle')}: ${themeLabel(state.themeMode)}`;
        }
        if (state.themeMenu) {
            for (const opt of state.themeMenu.querySelectorAll('.al-dropdown-option')) {
                opt.classList.toggle('active', opt.dataset.theme === state.themeMode);
            }
        }
    }

    function updateUI() {
        if (!state.root) return;

        applyTheme();
        renderThemeButton();
        updateDot(state.dot);
        updateDot(state.headDot);

        if (state.triggerLabel) {
            state.triggerLabel.textContent = state.siteDisabled ? tr('disabledTrigger') : 'AI OptiChat';
        }

        if (state.trigger) {
            state.trigger.classList.toggle('collapsed', state.collapsed);
            state.trigger.classList.toggle('unlocked', !state.locked);
            state.trigger.title = state.locked ? tr('triggerLockedTitle') : tr('triggerUnlockedTitle');
        }

        if (state.collapseBtn) {
            state.collapseBtn.classList.toggle('active', state.collapsed);
        }

        renderLockButton();

        for (const key of SETTING_KEYS) {
            updateSwitch(state.switches[key], state.config[key]);
        }

        updateTypingRangeUI();
        updateStatus();
    }

    function placePanel() {
        if (!state.root || !state.menu) return;

        const rect = state.root.getBoundingClientRect();
        const vw = document.documentElement.clientWidth;
        const vh = document.documentElement.clientHeight;

        const spaceAbove = rect.top;
        const spaceBelow = vh - rect.bottom;
        const below = spaceAbove < 360 && spaceBelow > spaceAbove;

        state.menu.classList.toggle('below', below);
        state.menu.style.maxHeight = `${Math.max(240, (below ? spaceBelow : spaceAbove) - 56)}px`;

        const panelW = state.menu.offsetWidth || 656;
        const targetLeft = clamp(rect.right - panelW, EDGE, vw - panelW - EDGE);
        state.menu.style.left = `${Math.round(targetLeft - rect.left)}px`;
        state.menu.style.right = 'auto';
    }

    function closeDropdowns() {
        state.langMenu?.classList.remove('open');
        state.themeMenu?.classList.remove('open');
    }

    function setMenuOpen(open) {
        state.menuOpen = open;

        if (open) {
            applyTheme();
            placePanel();
        }
        if (state.menu) state.menu.classList.toggle('open', open);
        if (state.root) state.root.classList.toggle('menu-open', open);
        if (!open) closeDropdowns();

        clearInterval(state.statusTimer);
        state.statusTimer = null;

        if (open) {
            state.statusTimer = setInterval(() => {
                syncGlobalFromStorage();
                if (state.themeMode === 'auto') applyTheme();
                if (!state.siteDisabled) updateStatus();
            }, CONFIG.statusRefreshMs);

            if (!state.siteDisabled) {
                syncGlobalFromStorage();
                scan();
                updateStatus();
            }
        }
    }

    function rebuildUI() {
        clearInterval(state.statusTimer);
        state.statusTimer = null;
        state.root?.remove();
        state.root = null;
        createUI();
        if (state.menuOpen) {
            setMenuOpen(true);
        }
    }

    function switchLanguage(code) {
        gmSet(LANGUAGE_KEY, code);
        rebuildUI();
    }

    function switchTheme(mode) {
        state.themeMode = THEME_MODES.includes(mode) ? mode : 'auto';
        gmSet(THEME_KEY, state.themeMode);
        applyTheme(true);
        renderThemeButton();
        closeDropdowns();
    }

    function createGithubLink() {
        const link = document.createElement('a');
        link.className = 'al-gh-btn';
        link.href = REPO_URL;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.title = tr('githubTitle');
        link.setAttribute('aria-label', tr('githubTitle'));
        link.appendChild(createGithubSvg());
        link.addEventListener('click', (e) => {
            e.stopPropagation();
        });
        return link;
    }

    function createThemeSelector() {
        const wrap = document.createElement('div');
        wrap.className = 'al-theme';

        const btn = document.createElement('button');
        btn.className = 'al-theme-btn';
        btn.type = 'button';
        btn.setAttribute('aria-label', tr('themeTitle'));
        state.themeBtn = btn;

        const menu = document.createElement('div');
        menu.className = 'al-dropdown-menu';
        state.themeMenu = menu;

        for (const mode of THEME_MODES) {
            const option = document.createElement('button');
            option.className = 'al-dropdown-option';
            option.type = 'button';
            option.dataset.theme = mode;

            const label = document.createElement('span');
            label.textContent = themeLabel(mode);

            option.append(createThemeSvg(mode), label);
            option.addEventListener('click', (e) => {
                e.stopPropagation();
                switchTheme(mode);
            });
            menu.append(option);
        }

        btn.addEventListener('click', (event) => {
            event.stopPropagation();
            if (event.detail > 0) btn.blur();
            const willOpen = !menu.classList.contains('open');
            closeDropdowns();
            if (willOpen) menu.classList.add('open');
        });

        wrap.append(btn, menu);
        return wrap;
    }

    function createLanguageSelector() {
        const wrap = document.createElement('div');
        wrap.className = 'al-lang';

        const currentCode = getLanguage();
        const current = LANGUAGES[currentCode];

        const btn = document.createElement('button');
        btn.className = 'al-lang-btn';
        btn.type = 'button';
        btn.appendChild(createFlagSvg(currentCode));
        btn.title = `${tr('langTitle')}: ${current.name}`;
        btn.setAttribute('aria-label', tr('langTitle'));

        const menu = document.createElement('div');
        menu.className = 'al-dropdown-menu';
        state.langMenu = menu;

        for (const [code, language] of Object.entries(LANGUAGES)) {
            const option = document.createElement('button');
            option.className = 'al-dropdown-option';
            option.type = 'button';

            const label = document.createElement('span');
            label.textContent = language.name;

            option.append(createFlagSvg(code), label);
            option.classList.toggle('active', code === currentCode);
            option.addEventListener('click', (e) => {
                e.stopPropagation();
                switchLanguage(code);
            });
            menu.append(option);
        }

        btn.addEventListener('click', (event) => {
            event.stopPropagation();
            if (event.detail > 0) btn.blur();
            const willOpen = !menu.classList.contains('open');
            closeDropdowns();
            if (willOpen) menu.classList.add('open');
        });

        wrap.append(btn, menu);
        return wrap;
    }

    function toggleCollapsed(event) {
        if (event?.detail > 0) event.currentTarget.blur();
        state.collapsed = !state.collapsed;
        gmSet(COLLAPSED_KEY, state.collapsed);
        updateUI();

        if (state.root) clampPosition(state.root);
        if (state.menuOpen) placePanel();
    }

    function toggleLocked(event) {
        if (event?.detail > 0) event.currentTarget.blur();
        state.locked = !state.locked;
        gmSet(LOCKED_KEY, state.locked);
        updateUI();
    }

    function createResetButton(text, title, action) {
        const btn = document.createElement('button');
        btn.className = 'al-foot-btn';
        btn.type = 'button';
        btn.title = title;

        const glyph = document.createElement('span');
        glyph.className = 'al-reset-glyph';
        glyph.textContent = '↺';

        const label = document.createElement('span');
        label.textContent = text;

        btn.append(glyph, label);

        let spinDeg = 0;
        btn.addEventListener('click', (e) => {
            action(e);

            spinDeg -= 360;
            glyph.style.transform = `rotate(${spinDeg}deg)`;

            btn.classList.add('flashed');
            clearTimeout(btn._flashTimer);
            btn._flashTimer = setTimeout(() => {
                btn.classList.remove('flashed');
            }, 900);
        });

        return btn;
    }

    function resetPosition(event) {
        if (event?.detail > 0) event.currentTarget.blur();
        gmSet(POS_KEY, DEFAULT_POS);
        if (state.root) {
            setPosition(state.root, DEFAULT_POS.r, DEFAULT_POS.b);
            clampPosition(state.root);
        }
        if (state.menuOpen) placePanel();
    }

    function resetSiteDefaults(event) {
        if (event?.detail > 0) event.currentTarget.blur();

        for (const key of SITE_SCOPED_KEYS) {
            state.config[key] = DEFAULTS[key];
            saveConfig(key);
        }

        scan();
        applySettings();
    }

    function setThresholdValue(val) {
        const clamped = Math.min(MAX_THRESHOLD, Math.max(0, Math.floor(val)));
        if (clamped === state.config.minTurns) return;
        state.config.minTurns = clamped;
        saveConfig('minTurns');
        scan();
        updateUI();
    }

    function createStat(label) {
        const tile = document.createElement('div');
        tile.className = 'al-stat';

        const value = document.createElement('div');
        value.className = 'al-stat-value';
        value.textContent = '–';

        const caption = document.createElement('div');
        caption.className = 'al-stat-label';
        caption.textContent = label;

        tile.append(value, caption);
        return { tile, value };
    }

    function createThresholdCard() {
        const card = document.createElement('div');
        card.className = 'al-threshold-card';

        const info = document.createElement('div');
        info.className = 'al-threshold-info';

        const titleRow = document.createElement('div');
        titleRow.className = 'al-threshold-title';

        const titleSpan = document.createElement('span');
        titleSpan.textContent = tr('thresholdTitle');

        const resetBtn = document.createElement('button');
        resetBtn.className = 'al-link-reset';
        resetBtn.type = 'button';
        resetBtn.textContent = tr('reset');
        resetBtn.title = tr('thresholdResetTitle');
        resetBtn.addEventListener('click', (e) => {
            if (e.detail > 0) resetBtn.blur();
            setThresholdValue(0);
        });
        state.thresholdResetBtn = resetBtn;

        titleRow.append(titleSpan, resetBtn);

        const desc = document.createElement('div');
        desc.className = 'al-threshold-desc';
        desc.textContent = tr('thresholdDesc');

        info.append(titleRow, desc);

        const stepper = document.createElement('div');
        stepper.className = 'al-stepper-inline';

        const makeStepBtn = (label, dir) => {
            const btn = document.createElement('button');
            btn.className = 'al-step-btn';
            btn.type = 'button';
            btn.textContent = label;
            btn.setAttribute('aria-label', tr(dir < 0 ? 'decrease' : 'increase'));
            btn.title = tr('stepHint');
            btn.addEventListener('click', (event) => {
                if (event.detail > 0) btn.blur();
                const step = event.shiftKey ? 50 : 10;
                setThresholdValue(state.config.minTurns + dir * step);
            });
            return btn;
        };

        const valBtn = document.createElement('button');
        valBtn.className = 'al-step-val-btn';
        valBtn.type = 'button';
        valBtn.title = tr('thresholdInputTitle');
        state.stepperValue = valBtn;

        const input = document.createElement('input');
        input.className = 'al-step-input';
        input.type = 'number';
        input.min = '0';
        input.max = String(MAX_THRESHOLD);
        input.style.display = 'none';
        state.stepperInput = input;

        const openEditor = () => {
            valBtn.style.display = 'none';
            input.style.display = 'block';
            input.value = String(state.config.minTurns);
            input.focus();
            input.select();
        };

        const commitEditor = (save) => {
            if (input.style.display === 'none') return;
            if (save) {
                const parsed = Number(input.value);
                if (Number.isFinite(parsed)) setThresholdValue(parsed);
            }
            input.style.display = 'none';
            valBtn.style.display = 'block';
        };

        valBtn.addEventListener('click', openEditor);
        input.addEventListener('blur', () => commitEditor(true));
        input.addEventListener('keydown', (e) => {
            e.stopPropagation();
            if (e.key === 'Enter') commitEditor(true);
            else if (e.key === 'Escape') commitEditor(false);
        });

        stepper.append(
            makeStepBtn('−', -1),
            valBtn,
            input,
            makeStepBtn('+', 1)
        );

        card.append(info, stepper);
        return card;
    }

    function createTypingSlider() {
        const sub = document.createElement('div');
        sub.className = 'al-subcontrol';
        sub.addEventListener('click', (e) => e.stopPropagation());

        const label = document.createElement('span');
        label.className = 'al-subcontrol-label';
        label.textContent = tr('typingDelayLabel');

        const range = document.createElement('input');
        range.className = 'al-range';
        range.type = 'range';
        range.min = '0';
        range.max = String(TYPING_PRESETS.length - 1);
        range.step = '1';
        range.setAttribute('aria-label', tr('typingDelayLabel'));

        const valBtn = document.createElement('button');
        valBtn.className = 'al-range-val';
        valBtn.type = 'button';
        valBtn.title = tr('typingResetTitle');

        range.addEventListener('input', () => {
            const preset = TYPING_PRESETS[Number(range.value)] ?? DEFAULT_TYPING_MS;
            state.config.typingFlushMs = preset;
            updateTypingRangeUI();
        });

        range.addEventListener('change', () => {
            const preset = TYPING_PRESETS[Number(range.value)] ?? DEFAULT_TYPING_MS;
            state.config.typingFlushMs = preset;
            saveConfig('typingFlushMs');
            updateTypingRangeUI();
        });

        valBtn.addEventListener('click', () => {
            if (!state.config.typingBoostEnabled) return;
            state.config.typingFlushMs = DEFAULT_TYPING_MS;
            saveConfig('typingFlushMs');
            updateTypingRangeUI();
        });

        state.typingRangeWrap = sub;
        state.typingRangeInput = range;
        state.typingRangeVal = valBtn;

        sub.append(label, range, valBtn);
        return sub;
    }

    function createSettingRow(key) {
        const row = document.createElement('div');
        row.className = 'al-row';

        const wrap = document.createElement('div');
        wrap.className = 'al-row-main';

        const titleEl = document.createElement('div');
        titleEl.className = 'al-row-title';
        titleEl.textContent = trSetting(key, 'title');

        const descEl = document.createElement('div');
        descEl.className = 'al-row-desc';
        descEl.textContent = trSetting(key, 'desc');

        wrap.append(titleEl, descEl);

        if (key === 'typingBoostEnabled') {
            wrap.append(createTypingSlider());
        }

        const switchBtn = document.createElement('button');
        switchBtn.className = 'al-switch';
        switchBtn.type = 'button';
        switchBtn.setAttribute('role', 'switch');
        switchBtn.setAttribute('aria-label', titleEl.textContent);

        const knob = document.createElement('span');
        knob.className = 'al-knob';
        switchBtn.append(knob);

        const toggle = () => {
            state.config[key] = !state.config[key];
            saveConfig(key);
            applySettings();
        };

        row.addEventListener('click', (event) => {
            if (event.target.closest('.al-switch') || event.target.closest('.al-subcontrol')) return;
            toggle();
        });
        switchBtn.addEventListener('click', toggle);

        row.append(wrap, switchBtn);

        state.switches[key] = switchBtn;
        return row;
    }

    function buildColumn(labelText, keys) {
        const col = document.createElement('div');
        col.className = 'al-col';

        const label = document.createElement('div');
        label.className = 'al-group-label';
        label.textContent = labelText;

        const list = document.createElement('div');
        list.className = 'al-list';
        keys.forEach(key => list.append(createSettingRow(key)));

        col.append(label, list);
        return col;
    }

    function createWidgetControlsGroup(includeResetPos) {
        const group = document.createElement('div');
        group.className = 'al-footer-group';

        const collapseBtn = document.createElement('button');
        collapseBtn.className = 'al-foot-btn';
        collapseBtn.type = 'button';
        collapseBtn.textContent = tr('mini');
        collapseBtn.title = tr('miniTitle');
        collapseBtn.addEventListener('click', toggleCollapsed);
        state.collapseBtn = collapseBtn;

        const lockBtn = document.createElement('button');
        lockBtn.className = 'al-foot-btn';
        lockBtn.type = 'button';
        lockBtn.addEventListener('click', toggleLocked);
        state.lockBtn = lockBtn;

        group.append(collapseBtn, lockBtn);

        if (includeResetPos) {
            const resetPosBtn = createResetButton(
                tr('resetPosition'),
                tr('resetPositionTitle'),
                resetPosition
            );
            group.append(resetPosBtn);
        }

        return group;
    }
    // #endregion

    // #region Drag & Positioning
    const clamp = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max));

    function setPosition(root, right, bottom) {
        root.style.right = `${Math.round(right)}px`;
        root.style.bottom = `${Math.round(bottom)}px`;
    }

    function loadPosition() {
        const pos = gmGet(POS_KEY, null);
        if (pos && Number.isFinite(pos.r) && Number.isFinite(pos.b)) return pos;
        return { ...DEFAULT_POS };
    }

    function savePosition(root) {
        const r = parseFloat(root.style.right);
        const b = parseFloat(root.style.bottom);
        if (Number.isFinite(r) && Number.isFinite(b)) gmSet(POS_KEY, { r, b });
    }

    function clampPosition(root) {
        const rect = root.getBoundingClientRect();
        const vw = document.documentElement.clientWidth;
        const vh = document.documentElement.clientHeight;

        const right = clamp(vw - rect.right, EDGE, vw - rect.width - EDGE);
        const bottom = clamp(vh - rect.bottom, EDGE, vh - rect.height - EDGE);
        setPosition(root, right, bottom);
    }

    function setupDrag(trigger, root) {
        let drag = null;

        trigger.addEventListener('pointerdown', (event) => {
            if (state.locked || event.button !== 0) return;

            drag = {
                id: event.pointerId,
                x: event.clientX,
                y: event.clientY,
                rect: root.getBoundingClientRect(),
                moved: false
            };

            try { trigger.setPointerCapture(event.pointerId); } catch {}
        });

        trigger.addEventListener('pointermove', (event) => {
            if (!drag || event.pointerId !== drag.id) return;

            const dx = event.clientX - drag.x;
            const dy = event.clientY - drag.y;

            if (!drag.moved) {
                if (Math.hypot(dx, dy) < 6) return;
                drag.moved = true;
                if (state.menuOpen) setMenuOpen(false);
                root.classList.add('dragging');
            }

            const vw = document.documentElement.clientWidth;
            const vh = document.documentElement.clientHeight;
            const { width, height } = drag.rect;

            const left = clamp(drag.rect.left + dx, EDGE, vw - width - EDGE);
            const top = clamp(drag.rect.top + dy, EDGE, vh - height - EDGE);

            setPosition(root, vw - (left + width), vh - (top + height));
        });

        const finish = (event) => {
            if (!drag || event.pointerId !== drag.id) return;

            const moved = drag.moved;
            drag = null;

            try { trigger.releasePointerCapture(event.pointerId); } catch {}
            root.classList.remove('dragging');

            if (moved) {
                state.suppressClick = true;
                setTimeout(() => { state.suppressClick = false; }, 0);
                savePosition(root);
            }
        };

        trigger.addEventListener('pointerup', finish);
        trigger.addEventListener('pointercancel', finish);
    }

    function bindGlobalUIEvents() {
        if (state.globalUIEventsBound) return;
        state.globalUIEventsBound = true;

        document.addEventListener('click', () => {
            closeDropdowns();
            if (state.menuOpen) setMenuOpen(false);
            scheduleThemeCheck(true);
        });

        document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape' && state.menuOpen) setMenuOpen(false);
        });

        window.addEventListener('resize', () => {
            if (state.root) clampPosition(state.root);
            if (state.menuOpen) placePanel();
        }, { passive: true });
    }
    // #endregion

    // #region Initialization
    function createUI() {
        if (!document.body || document.getElementById(UI_ID)) return;

        state.switches = {};
        state.langMenu = null;
        state.themeMenu = null;
        state.themeBtn = null;
        state.collapseBtn = null;
        state.lockBtn = null;
        state.typingRangeWrap = null;
        state.typingRangeInput = null;
        state.typingRangeVal = null;

        const root = document.createElement('div');
        root.id = UI_ID;

        const pos = loadPosition();
        setPosition(root, pos.r, pos.b);

        const trigger = document.createElement('button');
        trigger.className = 'al-trigger';
        trigger.type = 'button';
        trigger.setAttribute('aria-haspopup', 'dialog');

        state.dot = document.createElement('span');
        state.dot.className = 'al-dot';

        state.triggerLabel = document.createElement('span');
        state.triggerLabel.className = 'al-label';
        state.triggerLabel.textContent = 'AI OptiChat';

        trigger.append(state.dot, state.triggerLabel);

        const panel = document.createElement('div');
        panel.className = 'al-panel';
        if (state.siteDisabled) panel.classList.add('disabled-mode');
        panel.setAttribute('role', 'dialog');

        const head = document.createElement('div');
        head.className = 'al-head';

        const headLeft = document.createElement('div');
        headLeft.className = 'al-head-left';

        state.headDot = document.createElement('span');
        state.headDot.className = 'al-dot';

        const title = document.createElement('span');
        title.className = 'al-title';
        title.textContent = tr('title');

        const buildBadge = document.createElement('span');
        buildBadge.className = 'al-build-badge';
        buildBadge.textContent = tr('buildLabel');

        headLeft.append(state.headDot, title, buildBadge);

        const headActions = document.createElement('div');
        headActions.className = 'al-head-actions';

        const headGroup = document.createElement('div');
        headGroup.className = 'al-head-group';
        headGroup.append(createGithubLink(), createThemeSelector(), createLanguageSelector());
        headActions.append(headGroup);

        if (!state.siteDisabled) {
            const disableBtn = document.createElement('button');
            disableBtn.className = 'al-power-btn';
            disableBtn.type = 'button';
            disableBtn.textContent = tr('disable');
            disableBtn.title = tr('disableTitle');
            disableBtn.addEventListener('click', () => {
                setSiteDisabled(true);
                location.reload();
            });
            headActions.append(disableBtn);
        }

        head.append(headLeft, headActions);
        panel.append(head);

        if (state.siteDisabled) {
            const note = document.createElement('div');
            note.className = 'al-note';
            note.textContent = tr('disabledNote');

            const enableBtn = document.createElement('button');
            enableBtn.className = 'al-btn accent';
            enableBtn.type = 'button';
            enableBtn.textContent = tr('enableReload');
            enableBtn.addEventListener('click', () => {
                setSiteDisabled(false);
                location.reload();
            });

            const footerBar = document.createElement('div');
            footerBar.className = 'al-footer-bar';
            footerBar.append(createWidgetControlsGroup(false));

            panel.append(note, enableBtn, footerBar);
        } else {
            const topRow = document.createElement('div');
            topRow.className = 'al-top-row';

            const turns = createStat(tr('messages'));
            const thresholdCard = createThresholdCard();

            state.statTurns = turns.value;
            topRow.append(turns.tile, thresholdCard);

            const scroll = document.createElement('div');
            scroll.className = 'al-scroll';

            const grid = document.createElement('div');
            grid.className = 'al-grid';
            grid.append(
                buildColumn(`${tr('siteSettings')} · ${location.hostname}`, SITE_KEYS),
                buildColumn(tr('globalSettings'), GLOBAL_KEYS)
            );

            scroll.append(grid);

            const footerBar = document.createElement('div');
            footerBar.className = 'al-footer-bar';

            const resetSiteBtn = createResetButton(
                tr('resetSettings'),
                `${tr('resetSettingsTitle')} · ${location.hostname}`,
                resetSiteDefaults
            );

            footerBar.append(createWidgetControlsGroup(true), resetSiteBtn);
            panel.append(topRow, scroll, footerBar);
        }

        root.append(trigger, panel);
        state.root = root;
        state.trigger = trigger;
        state.menu = panel;

        trigger.addEventListener('click', (event) => {
            event.stopPropagation();
            if (state.suppressClick) return;
            setMenuOpen(!state.menuOpen);
        });

        panel.addEventListener('click', (event) => {
            event.stopPropagation();
            closeDropdowns();
        });

        setupDrag(trigger, root);
        bindGlobalUIEvents();

        document.body.appendChild(root);
        clampPosition(root);

        if (state.menuOpen) {
            placePanel();
            panel.classList.add('open');
            root.classList.add('menu-open');
        }

        updateUI();
    }

    function watchUIPresence() {
        const observer = new MutationObserver(() => {
            if (document.body && !document.getElementById(UI_ID)) {
                createUI();
                if (!state.siteDisabled) applySettings();
            }
        });

        observer.observe(document.body || document.documentElement, { childList: true });
    }

    function registerTampermonkeyCommand() {
        try {
            if (typeof GM_registerMenuCommand !== 'function') return;
            const text = state.siteDisabled ? tr('tmEnable') : tr('tmDisable');

            GM_registerMenuCommand(text, () => {
                setSiteDisabled(!state.siteDisabled);
                location.reload();
            });
        } catch {}
    }

    function onBodyReady(fn) {
        if (document.body) {
            fn();
            return;
        }

        let done = false;
        let obs = null;
        const finish = () => {
            if (done || !document.body) return;
            done = true;
            obs?.disconnect();
            fn();
        };

        obs = new MutationObserver(finish);
        obs.observe(document.documentElement, { childList: true });
        document.addEventListener('DOMContentLoaded', finish, { once: true });
    }

    function init() {
        registerTampermonkeyCommand();
        setupCrossTabSync();

        if (state.siteDisabled) {
            onBodyReady(() => {
                injectCSS(UI_CSS);
                setupThemeWatcher();
                createUI();
                watchUIPresence();
                console.log(`[AI OptiChat Build ${BUILD_VERSION}] Disabled on ${location.hostname}`);
            });
            return;
        }

        // Phase 1 (document-start): inject lightweight optimization styles and typing buffer immediately
        injectCSS(OPT_CSS);
        if (state.config.minTurns === 0) {
            state.active = true;
            applyClasses();
        }
        setupTypingBoost();

        // Phase 2 (once <body> exists): mount UI, observers, and periodic sync
        onBodyReady(() => {
            injectCSS(UI_CSS);
            setupThemeWatcher();
            createUI();
            scan();
            applySettings();
            watchUIPresence();
            setupTurnObserver();

            if (document.readyState === 'loading') {
                document.addEventListener('DOMContentLoaded', () => {
                    if (state.root) clampPosition(state.root);
                    observeThemeTargets();
                    scheduleThemeCheck(true);
                    scan();
                }, { once: true });
            }

            window.addEventListener('load', () => {
                observeThemeTargets();
                scheduleThemeCheck(true);
            }, { once: true });

            state.scanTimer = setInterval(() => {
                if (document.visibilityState === 'visible') scan();
            }, CONFIG.scanMs);

            let returnTimer = null;
            const onReturn = () => {
                if (document.visibilityState !== 'visible') return;
                syncGlobalFromStorage();
                scheduleThemeCheck(false);
                scheduleScan();
                clearTimeout(returnTimer);
                returnTimer = setTimeout(scheduleScan, 400);
            };

            document.addEventListener('visibilitychange', onReturn);
            window.addEventListener('focus', onReturn);
            window.addEventListener('pageshow', (e) => {
                if (e.persisted) onReturn();
            });

            console.log(`[AI OptiChat Build ${BUILD_VERSION}] Initialized on ${location.hostname}`);
        });
    }

    init();
    // #endregion
})();