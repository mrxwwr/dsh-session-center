/**
 * Client half of the Session center bundle.
 *
 * Two responsibilities:
 *   1. The sidebar shell. It replaces `ui-sidebar` (disabled by this bundle's
 *      patch) so a "recent sessions" region can sit above the shipped
 *      workspace browser, which `sidebar.workspaces` cannot otherwise receive:
 *      that region is one single-occupant slot.
 *   2. The Session center page (`main` key `session-center`) with the status
 *      partitions and the archived list.
 *
 * The shell reproduces the shipped chrome — brand row, New Session, global
 * panel rows, collapse rail, scroll region, Settings foot — so the column keeps
 * its geometry while ownership moves here.
 */

window.__ModuleLoader__.load({
  id: 'dsh-session-center',

  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } = React

    /** Locale namespace owned by this bundle. */
    const NS = 'sessionCenter'
    /** Panel list id; it also addresses the `main` key that renders the page. */
    const PANEL_KEY = 'session-center'
    /** Rows listed under "recently active" before the list stops growing. */
    const RECENT_LIMIT = 12
    /** Wide-content unmount delay; matches the 150ms wide-content fade-out. */
    const COLLAPSE_SETTLE_MS = 150
    /** How long the column's scrollbars stay drawn after the pointer leaves it. */
    const SCROLLBAR_LINGER_MS = 2000
    /** Panel whose launcher always shows and never enters the customization list. */
    const FIXED_PANEL_ID = 'plugins'

    // ---------------------------------------------------------------- helpers

    /** Join truthy class names. */
    function cx() {
      let out = ''
      for (let index = 0; index < arguments.length; index += 1) {
        const part = arguments[index]
        if (part) out = out === '' ? part : out + ' ' + part
      }
      return out
    }

    /** Minimal observable snapshot store; replaces the client-store dependency. */
    function createStore(initial) {
      let value = initial
      const listeners = new Set()
      return {
        getSnapshot: () => value,
        subscribe: (listener) => {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        set: (next) => {
          if (Object.is(next, value)) return
          value = next
          for (const listener of [...listeners]) {
            try { listener() } catch (error) { console.error('session-center: listener failed', error) }
          }
        },
      }
    }

    /** Resolve a slot registration's label, which may be a thunk. */
    function resolveLabel(label) {
      if (typeof label === 'function') {
        try { return label() } catch { return undefined }
      }
      return typeof label === 'string' ? label : undefined
    }

    /** Analytics category of an official panel; other panels are never reported. */
    function officialEntry(id) {
      if (id === 'plugins') return 'plugin'
      return id === 'schedules' ? 'cron' : undefined
    }

    // ------------------------------------------------ primitives (defensive)
    //
    // The loader lane supplies the client primitives as an implicit external.
    // Every lookup degrades to an inert stand-in, so one renamed export costs a
    // glyph or a tooltip rather than the whole navigation column.

    const primitives = (() => {
      try { return require('@deepseek-ai/dsh-client-ui-primitives') || {} } catch { return {} }
    })()

    /** A component-shaped export, or an inert fallback. */
    function primitive(name, fallback) {
      const value = primitives[name]
      if (value === null || value === undefined) return fallback
      return value
    }

    const IconFallback = () => h('span', { 'aria-hidden': true })
    const Tooltip = primitive('Tooltip', function TooltipFallback(props) {
      return h(React.Fragment, null, props.children)
    })
    const Menu = primitive('Menu', function MenuFallback(props) {
      return h('div', { className: props.className }, props.anchor, props.open ? props.children : null)
    })
    const Toast = primitive('Toast', function ToastFallback(props) {
      return props.text === undefined ? null : h('div', { role: 'status' }, props.text)
    })
    const FishLogo = primitive('FishLogo', IconFallback)
    const ShortcutKeys = primitive('ShortcutKeys', () => null)
    const IconPanelLeft = primitive('IconPanelLeftOutlineRegular', IconFallback)
    const IconNewChatRegular = primitive('IconNewChatOutlineRegular', IconFallback)
    const IconNewChatMedium = primitive('IconNewChatOutlineMedium', IconFallback)
    const IconAppsAdd = primitive('IconAppsAddOutlineRegular', IconFallback)
    const IconPinFill = primitive('IconPinFillRegular', IconFallback)

    const focusWithoutRing = primitive('focusWithoutRing', (element) => { element?.focus?.() })
    const isBehindModal = primitive('isBehindModal', () => false)
    const isDarwinDesktop = primitive('isDarwinDesktop', () => false)
    const useModalLayer = primitive('useModalLayer', () => {})
    const writeClipboard = primitive('writeClipboard', () => Promise.resolve(false))

    // A hover card must escape the sidebar's scroll clip, so it renders through
    // a portal. `react-dom` is resolved defensively: when this loader build does
    // not expose it, rows keep the plain `title` text instead of losing the card
    // and leaving no affordance at all.
    const createPortal = (() => {
      try {
        const reactDom = require('react-dom')
        return reactDom !== null && typeof reactDom.createPortal === 'function'
          ? reactDom.createPortal
          : null
      } catch {
        return null
      }
    })()

    // ------------------------------------------------------------- dictionaries

    const zh = {
      // Shell chrome.
      'shell.toggle.open': '打开侧边栏',
      'shell.toggle.collapse': '收起侧边栏',
      'shell.session.new': '新会话',
      'shell.session.new.label': '新建会话',
      'shell.panels.label': '全局面板',
      'shell.navigation.label': '导航',
      'shell.panels.more': '更多',
      'shell.panels.unpin': '从侧边栏取消固定{name}',
      'shell.panels.unpinTooltip': '从左侧栏取消固定',
      'shell.brand.localBuild': '本地构建',
      'shell.version.copied': '版本号复制成功',
      // Panel.
      'panel.label': '会话中心',
      'page.title': '会话中心',
      'section.favorites': '收藏',
      'section.running': '运行中',
      'section.waiting': '等待你的回应',
      'section.unread': '完成未读',
      'section.recent': '最近活跃',
      'section.recentHead': '最近会话',
      'section.recentCountHint': '运行中 + 等待你的回应 + 完成未读',
      'group.more': '展开其余 {n} 个会话',
      'group.less': '收起',
      'card.running': '运行中',
      'card.waiting': '等待你的回应',
      'card.unread': '已完成（未读）',
      'card.archived': '已归档',
      'card.done': '已完成',
      'section.archived': '已归档',
      'row.untitled': '未命名',
      'row.favorite': '收藏',
      'row.unfavorite': '取消收藏',
      'row.archive': '归档',
      'row.restore': '取消归档',
      'row.hasDraft': '有未发送的草稿',
      'menu.markUnread': '标为未读',
      'menu.markRead': '标为已读',
      'search.placeholder': '搜索标题或内容',
      'search.results': '搜索结果',
      'search.searching': '搜索中…',
      'search.empty': '没有匹配的会话',
      'search.failed': '正文搜索出错，仅按标题匹配',
      'search.disabled': '正文搜索未开启（本部署默认关闭），当前仅按标题匹配',
      'search.hasMore': '正文命中已达上限（20 条），换个更具体的关键词',
      'search.clear': '清除搜索',
      'empty.favorites': '还没有收藏的会话',
      'empty.running': '当前没有运行中的会话',
      'empty.waiting': '没有等待你回应的会话',
      'empty.unread': '没有未读的完成',
      'empty.recent': '暂无最近活跃的会话',
      'empty.archived': '暂无已归档会话',
      'notice.archivedHint': '已归档对话需先取消归档才能打开',
      'notice.sessionActive': '该会话仍有进行中的工作，先在左侧栏停止后再归档',
      'notice.unavailable': '工作区服务尚未就绪，请稍后重试',
      'notice.archiveFailed': '归档失败',
      'notice.restoreFailed': '取消归档失败',
      'notice.favoriteFailed': '收藏失败',
      'notice.unfavoriteFailed': '取消收藏失败',
      'time.justNow': '刚刚',
      'time.minutes': '{n} 分钟前',
      'time.hours': '{n} 小时前',
      'time.days': '{n} 天前',
    }

    const en = {
      'shell.toggle.open': 'Open sidebar',
      'shell.toggle.collapse': 'Collapse sidebar',
      'shell.session.new': 'New Session',
      'shell.session.new.label': 'New session',
      'shell.panels.label': 'Global panels',
      'shell.navigation.label': 'Navigation',
      'shell.panels.more': 'More',
      'shell.panels.unpin': 'Unpin {name} from sidebar',
      'shell.panels.unpinTooltip': 'Unpin from left sidebar',
      'shell.brand.localBuild': 'Local build',
      'shell.version.copied': 'Version copied',
      'panel.label': 'Session center',
      'page.title': 'Session center',
      'section.favorites': 'Favorites',
      'section.running': 'Running',
      'section.waiting': 'Waiting for you',
      'section.unread': 'Unread completions',
      'section.recent': 'Recently active',
      'section.recentHead': 'Recent sessions',
      'section.recentCountHint': 'Running + waiting for you + unread completions',
      'group.more': 'Show the other {n}',
      'group.less': 'Show less',
      'card.running': 'Running',
      'card.waiting': 'Waiting for you',
      'card.unread': 'Finished (unread)',
      'card.archived': 'Archived',
      'card.done': 'Finished',
      'section.archived': 'Archived',
      'row.untitled': 'Untitled',
      'row.favorite': 'Favorite',
      'row.unfavorite': 'Remove favorite',
      'row.archive': 'Archive',
      'row.restore': 'Restore',
      'row.hasDraft': 'Has unsent draft',
      'menu.markUnread': 'Mark unread',
      'menu.markRead': 'Mark read',
      'search.placeholder': 'Search titles or content',
      'search.results': 'Search results',
      'search.searching': 'Searching…',
      'search.empty': 'No matching conversations',
      'search.failed': 'Content search failed; matching titles only',
      'search.disabled': 'Content search is switched off in this deployment; matching titles only',
      'search.hasMore': 'Content hits reached the 20 result limit — try a narrower phrase',
      'search.clear': 'Clear search',
      'empty.favorites': 'No favorites yet',
      'empty.running': 'Nothing is running',
      'empty.waiting': 'Nothing is waiting for you',
      'empty.unread': 'No unread completions',
      'empty.recent': 'No recently active sessions',
      'empty.archived': 'No archived sessions',
      'notice.archivedHint': 'Restore an archived conversation before opening it',
      'notice.sessionActive': 'This conversation still has running work; stop it before archiving',
      'notice.unavailable': 'The workspace service is not ready yet; try again in a moment',
      'notice.archiveFailed': 'Archive failed',
      'notice.restoreFailed': 'Restore failed',
      'notice.favoriteFailed': 'Could not add the favorite',
      'notice.unfavoriteFailed': 'Could not remove the favorite',
      'time.justNow': 'just now',
      'time.minutes': '{n}m ago',
      'time.hours': '{n}h ago',
      'time.days': '{n}d ago',
    }

    // ------------------------------------------------------------------- styles
    //
    // Copied from the shipped shell's CSS module so the column keeps its
    // geometry. Class names are written verbatim: that module's stylesheet is
    // absent while this bundle owns the slot, and other packages' modules hash
    // their names, so nothing else emits these selectors.

    const SHELL_CSS = `
.sc-root {
  --dsh-sidebar-inline-padding: 8px;
  --dsh-sidebar-row-padding: 12px;
  --dsh-sidebar-label-gap: 6px;
  --dsh-sidebar-paint-inset: 3px;
  display: flex;
  flex-direction: column;
  height: 100%;
  padding: 6px var(--dsh-sidebar-inline-padding);
  box-sizing: border-box;
  background: var(--dsw-specific-sidebar-fill);
  color: var(--dsw-alias-label-primary);
  font-size: 14px;
  --dsh-scrollbar-thumb: var(--dsw-alias-scrollbar-bg-l2);
  --dsh-scrollbar-thumb-hover: var(--dsw-alias-scrollbar-hover-l2);
}
[data-animating]:not([data-dragging]) .sc-root {
  transition: width var(--ds-transition-duration-slow) var(--ds-ease-in-out);
}
[data-platform='darwin'] .sc-root { background: transparent; }
.sc-root.sc-collapsed { padding: 18px 10px 6px; }
[data-windows-titlebar] .sc-root .sc-logoRow { height: 40px; margin: 0; padding: 0; }
[data-windows-titlebar] .sc-toggle {
  position: fixed;
  top: calc((var(--dsh-windows-titlebar-height) - 28px) / 2);
  left: 12px;
  z-index: 30;
  -webkit-app-region: no-drag;
}
[data-windows-titlebar] .sc-root.sc-collapsed .sc-logoRow { height: 0; }
[data-windows-titlebar] .sc-root:not(.sc-collapsed) .sc-brand { padding-left: 8px; }
[data-windows-titlebar] .sc-brandIdentity { transform: translateY(1px); }
[data-windows-titlebar] .sc-brandMark { transform: translateX(1px); }
[data-windows-titlebar] .sc-brandName { font-weight: 400; }
[data-windows-titlebar] .sc-root.sc-collapsed { padding: 0; }
[data-windows-titlebar] .sc-root:not(.sc-collapsed) .sc-newSessionRow { margin-top: 6px; }
[data-windows-titlebar] .sc-collapsed .sc-panelList,
[data-windows-titlebar] .sc-collapsed .sc-regionArea,
[data-windows-titlebar] .sc-collapsed .sc-footArea { display: none; }
html[data-windows-titlebar]:has([data-sidebar-collapsed='true']) { --dsh-windows-menu-start: 84px; }
[data-windows-titlebar] .sc-collapsed .sc-newSession {
  position: fixed;
  top: calc((var(--dsh-windows-titlebar-height) - 28px) / 2);
  left: 48px;
  margin: 0;
  padding: 0;
  border: none;
  z-index: 30;
  -webkit-app-region: no-drag;
}
[data-windows-titlebar] .sc-railIn .sc-iconButton,
[data-windows-titlebar] .sc-railIn .sc-newSession { animation: none; }
[data-windows-titlebar] .sc-collapsed .sc-toggle,
[data-windows-titlebar] .sc-collapsed .sc-newSession {
  width: 28px;
  height: 28px;
  border-radius: var(--dsw-radius-sm);
  color: var(--dsw-alias-label-secondary);
}
[data-windows-titlebar] .sc-collapsed .sc-toggle .sc-panelIcon { display: inline; }
.sc-root.sc-quietBars {
  --dsh-scrollbar-thumb: transparent;
  --dsh-scrollbar-thumb-hover: transparent;
}
.sc-fading > * { opacity: 0; transition: opacity 150ms var(--ds-ease-in-out); }
.sc-wide { animation: sc-wide-in 200ms var(--ds-ease-in-out); }
@keyframes sc-wide-in { from { opacity: 0; } }
.sc-railIn .sc-iconButton,
.sc-railIn .sc-newSessionRow > [data-slot='sidebar.session.action'] > *,
.sc-railIn .sc-panelList,
.sc-railIn .sc-regionArea { animation: sc-rail-in 150ms var(--ds-ease-in-out) backwards; }
.sc-railIn .sc-footArea { animation: sc-rail-fade-in 150ms var(--ds-ease-in-out) backwards; }
@keyframes sc-rail-in { from { opacity: 0; transform: translateX(49px); } }
@keyframes sc-rail-fade-in { from { opacity: 0; } }
.sc-topStrip {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  height: 52px;
  box-sizing: border-box;
  margin: -6px calc(-1 * var(--dsh-sidebar-inline-padding)) 0;
  padding: 0 12px 2px;
}
html[data-platform='darwin']:not([data-fullscreen]) .sc-root:not(.sc-collapsed) > .sc-topStrip > .sc-toggle {
  transform: translateX(4px);
}
[data-fullscreen] .sc-topStrip { justify-content: flex-start; }
.sc-topStrip + .sc-logoRow { margin-top: -12px; }
.sc-logoRow {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  height: 60px;
  padding: 8px 0 8px 8px;
  margin-bottom: 0;
  box-sizing: border-box;
  overflow: hidden;
}
.sc-collapsed .sc-logoRow {
  height: 36px;
  padding: 0;
  margin-bottom: 12px;
  justify-content: flex-start;
  overflow: visible;
}
.sc-brand {
  flex: 1;
  min-width: 0;
  display: inline-flex;
  align-items: center;
  overflow: hidden;
  padding: 0;
  border: none;
  background: transparent;
  color: inherit;
  cursor: pointer;
}
[data-platform='darwin'] .sc-brand { cursor: default; }
.sc-brandIdentity { display: inline-flex; align-items: center; gap: 5px; height: 24px; min-width: 0; }
.sc-brandMark { flex: none; display: inline-flex; align-items: center; justify-content: center; }
.sc-brandName {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  height: 24px;
  font-size: 18px;
  font-weight: 600;
  line-height: 24px;
  letter-spacing: 0.04em;
}
.sc-fallbackBrandName { font-size: 17px; letter-spacing: 0px; white-space: nowrap; }
.sc-iconButton {
  position: relative;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: none;
  border-radius: var(--dsw-radius-sm);
  padding: 0;
  background: transparent;
  cursor: pointer;
  color: var(--dsw-alias-label-secondary);
}
@media (hover: hover) {
  .sc-iconButton:hover { background-color: var(--dsw-alias-interactive-bg-hover); }
}
.sc-iconButton.sc-toggle:focus-visible {
  outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: -2px;
}
.sc-collapsed .sc-iconButton { width: 36px; height: 36px; border-radius: var(--dsw-radius-md); }
.sc-collapsed .sc-toggle .sc-panelIcon { display: none; }
@media (hover: hover) {
  .sc-collapsed .sc-toggle:hover .sc-panelIcon { display: inline; }
  .sc-collapsed .sc-toggle:hover .sc-railMark { display: none; }
}
.sc-railMark { display: inline-flex; align-items: center; justify-content: center; }
.sc-collapsed .sc-iconButton { color: var(--dsw-alias-label-primary); }
.sc-newSessionRow {
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 calc(var(--dsh-sidebar-paint-inset) + 1px);
}
.sc-newSession {
  container-type: inline-size;
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0;
  height: 38px;
  padding: 8px 12px;
  margin: 0;
  box-sizing: border-box;
  border: 0.5px solid var(--dsw-alias-border-l3);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-button-elevated-fill);
  color: var(--dsw-alias-label-primary);
  font-size: 14px;
  font-weight: 500;
  line-height: 22px;
  cursor: pointer;
  overflow: hidden;
}
@media (hover: hover) {
  .sc-newSession:hover { background: var(--dsw-alias-button-floating-hover); }
}
[data-platform='darwin'] :where(.sc-root:not([role='dialog'])) .sc-newSession {
  background: var(--dsw-specific-sidebar-glass-fill);
}
@media (hover: hover) {
  [data-platform='darwin'] :where(.sc-root:not([role='dialog'])) .sc-newSession:hover {
    background: var(--dsw-specific-sidebar-glass-hover);
  }
}
.sc-collapsed .sc-newSessionRow { flex-direction: column; align-items: flex-start; gap: 4px; margin: 0 0 12px; }
.sc-collapsed .sc-newSession {
  flex: none;
  width: 36px;
  height: 36px;
  padding: 0;
  margin: 0;
  gap: 0;
  border-color: transparent;
  background: transparent;
}
@media (hover: hover) {
  .sc-collapsed .sc-newSession:hover { background-color: var(--dsw-alias-interactive-bg-hover); }
}
[data-platform='darwin'] :where(.sc-root:not([role='dialog'])).sc-collapsed .sc-newSession {
  background: var(--dsw-specific-sidebar-glass-collapsed-fill);
}
@media (hover: hover) {
  [data-platform='darwin'] :where(.sc-root:not([role='dialog'])).sc-collapsed .sc-newSession:hover {
    background: var(--dsw-specific-sidebar-glass-collapsed-hover);
  }
}
.sc-newSessionLabel { max-width: 200px; overflow: hidden; white-space: nowrap; }
.sc-collapsed .sc-newSessionLabel { max-width: 0; }
.sc-newSessionLabelMask { flex: 1; min-width: 0; }
.sc-newSession:focus-visible .sc-newSessionLabelMask:has(+ .sc-newSessionShortcut) {
  overflow: hidden;
  mask-image: linear-gradient(to right, black calc(100% - 16px), transparent);
}
@media (hover: hover) {
  .sc-newSession:hover .sc-newSessionLabelMask:has(+ .sc-newSessionShortcut) {
    overflow: hidden;
    mask-image: linear-gradient(to right, black calc(100% - 16px), transparent);
  }
}
.sc-newSessionContent { display: flex; width: 100cqw; align-items: center; justify-content: center; gap: 6px; }
.sc-newSessionContent > svg { flex: none; }
.sc-newSessionShortcut { opacity: 0; display: inline-flex; flex: none; pointer-events: none; font-weight: 400; }
.sc-newSession:focus-visible .sc-newSessionShortcut { opacity: 1; }
@media (hover: hover) {
  .sc-newSession:hover .sc-newSessionShortcut { opacity: 1; }
}
.sc-scrollRegion {
  margin-top: 4px;
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.sc-root:not(.sc-collapsed) .sc-scrollRegion { container-type: size; }
.sc-scrollArea {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 4px minmax(0, 1fr) calc(var(--dsh-sidebar-inline-padding) - 2px);
  grid-template-rows: 8px max-content max-content 2px max-content;
  align-content: start;
  margin-left: -4px;
  margin-right: calc(2px - var(--dsh-sidebar-inline-padding));
  overflow-x: hidden;
  overflow-y: auto;
}
.sc-root:not(.sc-collapsed) .sc-scrollArea { container-type: scroll-state; scrollbar-width: none; }
.sc-root:not(.sc-collapsed) .sc-scrollArea::-webkit-scrollbar { display: none; }
.sc-scrollArea::before,
.sc-scrollArea::after { content: ''; grid-column: 2; pointer-events: none; }
.sc-scrollArea::before { grid-row: 1; }
.sc-scrollArea::after { grid-row: 4; }
.sc-scrollFade {
  position: absolute;
  inset-inline: 0;
  bottom: 0;
  height: 24px;
  background: linear-gradient(to bottom, transparent, var(--dsw-specific-sidebar-fill));
  pointer-events: none;
}
[data-platform='darwin'] .sc-scrollFade,
.sc-collapsed .sc-scrollFade,
.sc-collapsed .sc-scrollArea::before,
.sc-collapsed .sc-scrollArea::after { display: none; }
.sc-collapsed .sc-scrollRegion { margin-top: 0; }
.sc-collapsed .sc-scrollArea {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  overflow: visible;
}
.sc-panelEntry {
  position: relative;
  display: flex;
  border-inline: var(--dsh-sidebar-paint-inset) solid transparent;
  border-radius: var(--dsw-radius-md);
  background-clip: padding-box;
}
.sc-panelEntryWide > *:first-child { flex: 1; min-width: 0; }
.sc-panelEntryWide .sc-panelRow {
  width: 100%;
  margin: 0;
  border-inline: 0;
  padding-right: 38px;
  background: transparent;
}
.sc-panelEntryActive,
.sc-panelEntry:has(:focus-visible) { background-color: var(--dsw-alias-interactive-bg-hover); }
.sc-panelUnpin {
  position: absolute;
  right: 0;
  top: 2px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--dsw-alias-label-caption);
  cursor: pointer;
}
.sc-panelUnpin:focus-visible {
  outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: -2px;
}
@media (hover: hover) {
  .sc-panelUnpin { opacity: 0; }
  .sc-panelEntry:hover { background-color: var(--dsw-alias-interactive-bg-hover); }
  .sc-panelEntry .sc-panelRow:hover { background: transparent; }
  .sc-panelUnpin:hover { color: var(--dsw-alias-label-primary); }
  .sc-panelEntry:hover .sc-panelUnpin,
  .sc-panelEntry:has(:focus-visible) .sc-panelUnpin { opacity: 1; }
}
.sc-panelList {
  grid-column: 2;
  grid-row: 2;
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-bottom: 8px;
}
.sc-panelRow {
  display: flex;
  align-items: center;
  gap: var(--dsh-sidebar-label-gap);
  margin: 0;
  min-height: 32px;
  padding: 5px calc(var(--dsh-sidebar-row-padding) - var(--dsh-sidebar-paint-inset));
  box-sizing: border-box;
  border: none;
  border-inline: var(--dsh-sidebar-paint-inset) solid transparent;
  border-radius: var(--dsw-radius-md);
  background: transparent;
  background-clip: padding-box;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  line-height: 22px;
  text-align: left;
  cursor: pointer;
}
@media (hover: hover) {
  .sc-panelRow:hover { background-color: var(--dsw-alias-interactive-bg-hover); }
}
.sc-panelRow:focus-visible {
  outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: -2px;
}
.sc-moreAnchor { display: flex; flex-direction: column; }
.sc-panelRow[aria-expanded='true'] { background-color: var(--dsw-alias-interactive-bg-hover); }
.sc-moreMenu { width: 288px; max-width: calc(100vw - 24px); }
.sc-panelGlyph { flex: none; display: inline-flex; align-items: center; justify-content: center; }
.sc-panelTitle { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sc-collapsed .sc-panelList { gap: 12px; margin-bottom: 12px; }
.sc-collapsed .sc-panelEntry { border-inline: 0; }
.sc-collapsed .sc-panelRow {
  width: 36px;
  height: 36px;
  justify-content: center;
  margin: 0;
  border-inline: 0;
  background-clip: border-box;
  padding: 0;
  color: var(--dsw-alias-label-primary);
}
.sc-regionArea {
  grid-column: 2;
  grid-row: 5;
  min-height: 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.sc-collapsed .sc-regionArea { flex: 1; }
.sc-footArea { flex: none; display: flex; flex-direction: column; }
.sc-settingsArea,
.sc-footerActions { flex: none; min-width: 0; width: 100%; }
.sc-footerActions { display: flex; }
.sc-collapsed .sc-footArea { align-items: center; }
.sc-collapsed .sc-settingsArea,
.sc-collapsed .sc-footerActions { display: flex; justify-content: center; width: auto; }
.sc-recent {
  grid-column: 2;
  grid-row: 3;
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 2px 0 10px;
}
.sc-collapsed .sc-recent { display: none; }
.sc-recentHead {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  padding: 2px 9px 4px;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 14px;
  font-weight: 500;
  line-height: 22px;
  text-align: left;
  cursor: pointer;
  border-radius: var(--dsw-radius-sm);
}
@media (hover: hover) {
  .sc-recentHead:hover { background: var(--dsw-alias-interactive-bg-hover); }
}
.sc-recentHead:focus-visible {
  outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: -2px;
}
.sc-recentChevron { flex: none; display: inline-flex; align-items: center; justify-content: center; }
.sc-recentBody { display: flex; flex-direction: column; gap: 2px; }
.sc-groupHead {
  display: flex;
  align-items: center;
  gap: 4px;
  width: 100%;
  margin: 0;
  padding: 4px 9px 2px;
  border: 0;
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  line-height: 20px;
  text-align: left;
  cursor: pointer;
}
@media (hover: hover) {
  .sc-groupHead:hover { color: var(--dsw-alias-label-primary); }
}
.sc-groupHead:focus-visible {
  outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: -2px;
}
.sc-groupChevron { flex: none; display: inline-flex; align-items: center; justify-content: center; }
.sc-groupCount {
  margin-left: auto;
  font-size: 12px;
  font-weight: 400;
  color: var(--dsw-alias-label-secondary);
  opacity: .8;
}
.sc-groupBody { display: flex; flex-direction: column; gap: 2px; }
.sc-groupMore {
  display: flex;
  align-items: center;
  height: 28px;
  width: 100%;
  margin: 0;
  padding: 0 9px 0 29px;
  border: 0;
  border-radius: var(--dsw-radius-md);
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}
@media (hover: hover) {
  .sc-groupMore:hover {
    background: var(--dsw-alias-interactive-bg-hover);
    color: var(--dsw-alias-label-primary);
  }
}
.sc-groupMore:focus-visible {
  outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: -2px;
}
.sc-recentCount {
  margin-left: auto;
  font-size: 12px;
  font-weight: 400;
  color: var(--dsw-alias-label-secondary);
  opacity: .8;
}
.sc-row {
  display: flex;
  align-items: center;
  gap: 7px;
  height: 30px;
  padding: 0 9px 0 12px;
  border-radius: var(--dsw-radius-md);
  cursor: pointer;
  outline: none;
}
@media (hover: hover) {
  .sc-row:hover { background: var(--dsw-alias-interactive-bg-hover); }
}
.sc-row:focus-visible {
  outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: -2px;
}
.sc-row[data-archived='true'] { opacity: .62; }
/* Selected row: the hover fill plus a brand-coloured leading bar. There is no
   "selected" surface token, so depth comes from the bar rather than a hardcoded
   colour, which keeps both themes correct. */
.sc-row[data-current='true'] {
  background: var(--dsw-alias-interactive-bg-hover);
  box-shadow: inset 2px 0 0 0 var(--dsw-alias-brand-primary);
}
.sc-row[data-current='true'] .sc-rowTitle { color: var(--dsw-alias-label-primary); }
/* Fixed indicator slot: the dot and the running spinner occupy the same box, so
   a run starting or ending never shifts the title sideways. */
.sc-rowIndicator {
  flex: 0 0 auto;
  width: 10px;
  height: 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.sc-rowDot { width: 6px; height: 6px; border-radius: 50%; flex: 0 0 auto; background: transparent; }
.sc-rowDot[data-state='waiting'] { background: var(--dsw-alias-state-warn-primary); }
.sc-rowDot[data-state='unread'] { background: var(--dsw-alias-state-success-primary); }
.sc-spinner {
  width: 10px;
  height: 10px;
  flex: 0 0 auto;
  color: var(--dsw-alias-brand-primary);
  animation: sc-spin 900ms linear infinite;
}
@keyframes sc-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) {
  .sc-spinner { animation: none; opacity: .55; }
}
.sc-rowTitle {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
  line-height: 20px;
}
.sc-rowTitle[data-untitled='true'] { color: var(--dsw-alias-label-secondary); }
.sc-rowTime { flex: 0 0 auto; font-size: 12px; color: var(--dsw-alias-label-secondary); }
.sc-rowDraft {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--dsw-alias-label-caption);
}
.sc-rowStar {
  flex: none;
  width: 20px;
  height: 20px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
  opacity: 0;
}
.sc-row:hover .sc-rowStar,
.sc-row:focus-within .sc-rowStar { opacity: 1; }
@media (hover: hover) {
  .sc-rowStar:hover { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-interactive-bg-hover); }
}
.sc-rowStar[data-on='true'] { color: #f5b301; opacity: 1; }
.sc-row[data-archived='true'] .sc-rowStar { opacity: 1; }
.sc-recentEmpty { padding: 2px 9px 4px; font-size: 12px; color: var(--dsw-alias-label-secondary); }
.sc-searchBar { display: flex; align-items: center; gap: 4px; margin: 2px 0 6px; }
.sc-searchInput {
  flex: 1;
  min-width: 0;
  height: 28px;
  padding: 0 8px;
  box-sizing: border-box;
  border: 0.5px solid var(--dsw-alias-border-l3);
  border-radius: 8px;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 13px;
}
.sc-searchInput::placeholder { color: var(--dsw-alias-label-caption); }
.sc-searchInput:focus { outline: none; border-color: var(--dsw-alias-brand-primary); }
.sc-searchInput::-webkit-search-cancel-button { display: none; }
.sc-searchClear {
  flex: none;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
}
@media (hover: hover) {
  .sc-searchClear:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
}
.sc-searchHead {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 2px 9px 4px;
  font-size: 13px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary);
}
.sc-searchCount { margin-left: auto; font-weight: 400; opacity: .8; }
.sc-searchBusy { font-weight: 400; opacity: .8; }
.sc-searchEmpty { padding: 4px 9px; font-size: 12px; color: var(--dsw-alias-label-secondary); }
.sc-searchItem { display: flex; flex-direction: column; }
.sc-resultSnippet {
  padding: 0 9px 4px 29px;
  font-size: 12px;
  line-height: 16px;
  color: var(--dsw-alias-label-secondary);
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
/* Hover card, portalled to the document so the sidebar's scroll clip cannot cut it. */
.sc-card {
  position: fixed;
  z-index: 60;
  width: 300px;
  padding: 10px 12px;
  box-sizing: border-box;
  border-radius: 10px;
  background: #26282b;
  color: #f2f3f5;
  box-shadow: 0 6px 24px rgba(0, 0, 0, .28);
  font-size: 13px;
  line-height: 18px;
  pointer-events: none;
}
.sc-cardTitle {
  font-size: 14px;
  font-weight: 600;
  line-height: 20px;
  word-break: break-word;
}
.sc-cardPath {
  margin-top: 6px;
  color: #a8b0ba;
  font-size: 12px;
  word-break: break-all;
}
.sc-cardTime {
  margin-top: 4px;
  color: #a8b0ba;
  font-size: 12px;
}
.sc-cardStatus {
  margin-top: 6px;
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: #d5dae0;
}
.sc-cardDot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex: 0 0 auto;
  background: #6b7280;
}
.sc-cardDot[data-state='running'] { background: #4b9fe1; }
.sc-cardDot[data-state='waiting'] { background: #ff9a2e; }
.sc-cardDot[data-state='unread'] { background: #37c25a; }
.sc-leadingControls { display: flex; align-items: center; gap: 4px; }
@media (prefers-reduced-motion: reduce) {
  [data-animating]:not([data-dragging]) .sc-root,
  .sc-wide,
  .sc-fading > *,
  .sc-railIn .sc-iconButton,
  .sc-railIn .sc-newSessionRow > [data-slot='sidebar.session.action'] > *,
  .sc-railIn .sc-panelList,
  .sc-railIn .sc-footArea,
  .sc-railIn .sc-regionArea { transition: none; animation: none; }
}
`

    // ------------------------------------------------------- scroll hand-off
    //
    // The workspace browser needs this through the slot's hookContext: without
    // it one wheel gesture cannot cross from the navigation into the session
    // list.

    const GESTURE_GAP_MS = 100

    function verticalWheelPixels(event, page) {
      if (event.ctrlKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return undefined
      if (event.deltaMode === 1) return event.deltaY * 16
      if (event.deltaMode === 2) return event.deltaY * page
      return event.deltaY
    }

    function scrollClamped(element, delta) {
      const before = element.scrollTop
      element.scrollTop = before + delta
      return element.scrollTop - before
    }

    function atEnd(viewport) {
      return viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop < 1
    }

    /** Create the wheel hand-off for one sidebar render tree. */
    function createScrollHandoff() {
      let scroller = null
      let releaseViewport
      let lastSplit = Number.NEGATIVE_INFINITY
      const handle = (viewport, event) => {
        if (scroller === null || event.defaultPrevented) return
        const delta = verticalWheelPixels(event, viewport.clientHeight)
        if (delta === undefined || delta === 0) return
        const continuing = event.cancelable && event.timeStamp - lastSplit < GESTURE_GAP_MS
        if (!continuing) {
          const native = atEnd(viewport) && scroller.contains(event.target)
          if (native && (delta > 0 || scroller.scrollTop + delta >= 0)) return
          if (!event.cancelable) {
            if (native) scrollClamped(viewport, delta + scroller.scrollTop)
            return
          }
        }
        event.preventDefault()
        lastSplit = event.timeStamp
        if (delta > 0) {
          const rest = delta - scrollClamped(viewport, delta)
          if (rest > 0) scrollClamped(scroller, rest)
          return
        }
        const rest = delta - scrollClamped(scroller, delta)
        if (rest < 0) scrollClamped(viewport, rest)
      }
      const sectionScroller = { bindScrollerRef: (element) => { scroller = element } }
      return {
        bindViewportRef: (element) => {
          if (releaseViewport !== undefined) { releaseViewport(); releaseViewport = undefined }
          if (element === null) return
          const onWheel = (event) => { handle(element, event) }
          element.addEventListener('wheel', onWheel, { passive: false })
          releaseViewport = () => { element.removeEventListener('wheel', onWheel) }
        },
        useSectionScroller: () => sectionScroller,
      }
    }

    // ------------------------------------------------------- shell components

    /** Each panel row subscribes only to its own selection state. */
    function PanelRow(props) {
      const { id, label, wide, unpinLabel, unpinTooltip, canUnpin, usePanelInfo,
        selectPanel, setPinned, trackEntryClick, renderFactorySlot } = props
      const active = usePanelInfo(info => info.activePanelId === id)
      return h('div', { className: cx('sc-panelEntry', wide && 'sc-panelEntryWide', active && 'sc-panelEntryActive') },
        h(Tooltip, { label, delayMs: 500, disabled: wide },
          h('button', {
            type: 'button',
            className: 'sc-panelRow',
            'aria-label': label,
            'aria-current': active ? 'page' : undefined,
            onClick: () => {
              const entry = officialEntry(id)
              if (entry !== undefined) trackEntryClick({ menu_name: entry, position: 'sidebar' })
              selectPanel(id)
            },
          },
          h('span', { className: 'sc-panelGlyph', 'aria-hidden': 'true' },
            renderFactorySlot('sidebar.panel.icon', { id, size: wide ? 16 : 18, active })),
          wide ? h('span', { className: cx('sc-panelTitle', 'sc-wide') }, label) : null)),
        wide && canUnpin
          ? h(Tooltip, { label: unpinTooltip, side: 'bottom', align: 'end', delayMs: 500, portal: true },
            h('button', {
              type: 'button',
              className: 'sc-panelUnpin',
              'aria-label': unpinLabel,
              onClick: (event) => {
                const navigation = event.currentTarget.closest('nav')
                const more = navigation === null ? null : navigation.querySelector('button[aria-haspopup="menu"]')
                if (more !== null) focusWithoutRing(more)
                setPinned(id, false)
              },
            }, h(IconPinFill, { size: 14 })))
          : null)
    }

    /** The panel list's More launcher. */
    function PanelMoreMenu(props) {
      const { wide, label, entries, onOpen, onPinnedChange, trackEntryClick, renderSlot } = props
      const [open, setOpen] = useState(false)
      const onDismiss = () => { setOpen(false) }
      return h(Menu, {
        open,
        onClose: onDismiss,
        portal: true,
        autoFocus: true,
        className: 'sc-moreAnchor',
        listClassName: 'sc-moreMenu',
        anchor: h(Tooltip, { label, delayMs: 500, disabled: wide },
          h('button', {
            type: 'button',
            className: 'sc-panelRow',
            'aria-label': label,
            'aria-haspopup': 'menu',
            'aria-expanded': open,
            onClick: () => {
              trackEntryClick({ menu_name: 'more', position: 'sidebar' })
              setOpen(value => !value)
            },
          },
          h('span', { className: 'sc-panelGlyph', 'aria-hidden': 'true' },
            h(IconAppsAdd, { size: wide ? 16 : 18 })),
          wide ? h('span', { className: cx('sc-panelTitle', 'sc-wide') }, label) : null)),
      }, renderSlot('sidebar.panellist.actions', { entries, onOpen, onPinnedChange, onDismiss }))
    }

    /** Rows a group shows before it offers to reveal the rest. */
    const GROUP_LIMIT = 6
    /** Rows one "show more" click adds, matching the shipped browser's batches. */
    const GROUP_BATCH = 6
    /** The archived group is an inventory, often hundreds deep: page it faster. */
    const ARCHIVED_BATCH = 20
    /** localStorage prefix the conversation store persists a draft under. */
    const DRAFT_KEY_PREFIX = 'dsh.conversation.'
    /** Re-scan cadence for the draft index; typing is a human-speed action. */
    const DRAFT_SCAN_MS = 2000
    /** Quiet period before a content search is sent to the Host index. */
    const SEARCH_DEBOUNCE_MS = 300
    /** Result rows painted at once; the Host itself caps content hits at 20. */
    const SEARCH_RENDER_LIMIT = 30
    /**
     * Dwell time before the hover card appears. Long enough that sweeping the
     * pointer across the list never flashes a card, short enough to feel
     * deliberate when you do stop on a row.
     */
    const HOVER_DELAY_MS = 900

    /** Chevron for the block's one-line collapse. */
    function Chevron({ open }) {
      return h('svg', {
        width: 12, height: 12, viewBox: '0 0 16 16', 'aria-hidden': true, style: { display: 'block' },
      }, h('path', {
        d: open ? 'M4 6.2L8 10.2L12 6.2' : 'M6.2 4L10.2 8L6.2 12',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.6,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }))
    }

    /**
     * Running indicator: a faint full track under a short arc with round caps.
     *
     * A round-capped dash reads far softer than a ring with a notch cut out of
     * it, which is what the previous `border` spinner looked like — a letter C.
     * Dash lengths are in the 12-unit viewBox: the track circumference is
     * 2π × 4.4 ≈ 27.6, so 7 units is about a quarter turn.
     */
    function Spinner({ className }) {
      return h('svg', {
        className,
        width: 10,
        height: 10,
        viewBox: '0 0 12 12',
        'aria-hidden': true,
        style: { display: 'block', transformOrigin: '50% 50%' },
      },
      h('circle', {
        cx: 6, cy: 6, r: 4.4, fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.6, opacity: 0.2,
      }),
      h('circle', {
        cx: 6, cy: 6, r: 4.4, fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.6,
        strokeLinecap: 'round', strokeDasharray: '7 27.6',
      }))
    }

    /**
     * The "recent sessions" region above the shipped workspace browser.
     *
     * It reads the same global standard hooks the panel does, so both surfaces
     * always agree. Groups overlap on purpose: a starred session that is
     * running belongs in both answers. Only Archived is exclusive, because an
     * archived conversation cannot be opened until it is restored.
     */
    function RecentSessionsBlock(props) {
      const { wide, useSessions, useSessionStatus, useWorkspaces } = props
      const t = typeof props.t === 'function' ? props.t : key => key
      const list = useSessions(selectAll)
      const status = useSessionStatus(selectAll)
      const workspaces = useWorkspaces(selectAll)
      const [open, setOpen] = useState(true)
      const [closedGroups, setClosedGroups] = useState({})
      const [groupLimits, setGroupLimits] = useState({})
      const [hover, setHover] = useState(null)
      const hoverTimer = useRef(undefined)
      const draftIds = useDraftSessionIds()
      const manualUnread = useManualUnread()

      const allRows = useMemo(
        () => buildRows(list, status, workspaces, draftIds, manualUnread),
        [list, status, workspaces, draftIds, manualUnread],
      )
      const sections = useMemo(() => buildSections(allRows), [allRows])

      const [query, setQuery] = useState('')
      const [content, setContent] = useState(null)
      const [searching, setSearching] = useState(false)
      const searchDisabled = useRef(false)

      // Title matching is instant and local; the Host index is only asked after
      // the phrase settles, and a superseded phrase aborts its request. Once the
      // deployment reports the index as switched off, further queries are not
      // sent — the answer cannot change until the app restarts.
      useEffect(() => {
        const phrase = query.trim()
        if (phrase === '') {
          setContent(null)
          setSearching(false)
          return undefined
        }
        if (searchDisabled.current) return undefined
        const controller = new AbortController()
        setSearching(true)
        const timer = window.setTimeout(() => {
          void searchSessionContent(phrase, controller.signal).then((result) => {
            if (controller.signal.aborted) return
            if (result.unavailable === 'disabled') searchDisabled.current = true
            setContent(result)
            setSearching(false)
          })
        }, SEARCH_DEBOUNCE_MS)
        return () => {
          controller.abort()
          window.clearTimeout(timer)
        }
      }, [query])

      // Opening a conversation from anywhere — the shipped browser included —
      // clears its bookmark, so the dot never outlives a read. Declared before
      // the rail's early return to keep the hook order stable.
      const currentId = (() => {
        const byId = (list && list.byId) || {}
        const ids = (list && list.ids) || []
        for (const id of ids) {
          const summary = byId[id]
          if (summary === undefined || summary === null) continue
          const kept = summary.retainedBy
          if (kept !== undefined && kept !== null && (kept.mainView ?? 0) > 0) return id
        }
        return null
      })()
      useEffect(() => {
        if (currentId === null) return
        setManualUnread(currentId, false)
      }, [currentId])

      // The rail has no room for rows; the panel page still lists everything.
      if (!wide) return null

      const phrase = query.trim()
      const needle = phrase.toLowerCase()
      // Title hits come from the rows already in hand, so they cover every
      // workspace and every archived conversation without a Host round trip.
      // Content hits are merged in by Session id; a title hit keeps its row even
      // when the Host returned no snippet for it.
      const searchRows = (() => {
        if (needle === '') return null
        const snippets = new Map()
        if (content !== null) {
          for (const item of content.items) {
            if (item === null || typeof item !== 'object') continue
            if (typeof item.sessionId !== 'string') continue
            snippets.set(bareSessionId(item.sessionId), typeof item.snippet === 'string' ? item.snippet : '')
          }
        }
        const found = []
        for (const row of allRows) {
          const snippet = snippets.get(bareSessionId(row.id))
          const titleHit = row.title.toLowerCase().indexOf(needle) >= 0
            || row.cwd.toLowerCase().indexOf(needle) >= 0
          if (!titleHit && snippet === undefined) continue
          found.push({ row, snippet: snippet === undefined ? '' : snippet })
        }
        found.sort((left, right) => right.row.updatedAt - left.row.updatedAt)
        return found
      })()

      const groups = [
        ['favorites', 'section.favorites'],
        ['running', 'section.running'],
        ['waiting', 'section.waiting'],
        ['unread', 'section.unread'],
        ['recent', 'section.recent'],
        ['archived', 'section.archived'],
      ]
      // Attention total: work that is running, waiting on you, or finished
      // unseen. Favorites and recently-active are your own bookkeeping and
      // archived is inventory, so none of them count as "needs attention".
      const total = sections.running.length + sections.waiting.length + sections.unread.length

      // One card at a time; the short delay keeps a pointer travelling across the
      // list from flashing a card for every row it crosses.
      const enterRow = (row, event) => {
        const rect = event.currentTarget.getBoundingClientRect()
        window.clearTimeout(hoverTimer.current)
        hoverTimer.current = window.setTimeout(() => { setHover({ row, rect }) }, HOVER_DELAY_MS)
      }
      const leaveRow = () => {
        window.clearTimeout(hoverTimer.current)
        setHover(null)
      }
      useEffect(() => () => { window.clearTimeout(hoverTimer.current) }, [])

      const openRow = (row) => {
        const service = workspaceService()
        if (service === undefined) return
        // Opening a conversation consumes its unread bookmark, whichever surface
        // the click came from.
        setManualUnread(row.id, false)
        service.openSession(row.id)
      }

      const toggleFavorite = (row) => {
        const service = workspaceService()
        if (service === undefined) return
        const action = row.pinned ? service.unpinSession(row.id) : service.pinSession(row.id)
        void Promise.resolve(action).catch((error) => {
          console.error('session-center: favorite failed', error)
        })
      }

      const unarchive = (row) => {
        const service = workspaceService()
        if (service === undefined) return
        void Promise.resolve(service.unarchiveSession(row.id)).catch((error) => {
          console.error('session-center: unarchive failed', error)
        })
      }

      // A reveal is scoped to one open session of a group: folding the group
      // drops it, so reopening starts from the first six again. This mirrors the
      // shipped browser, where folding a Workspace resets its watermark.
      const resetLimit = (key) => {
        setGroupLimits((previous) => {
          if (previous[key] === undefined) return previous
          const next = { ...previous }
          delete next[key]
          return next
        })
      }
      const resetAllLimits = () => {
        setGroupLimits((previous) => (Object.keys(previous).length === 0 ? previous : {}))
      }

      /** Status fact shown on the card and as the fallback tooltip line. */
      const statusOf = (row) => {
        if (row.archived) return { state: 'archived', label: t('card.archived') }
        if (row.running) return { state: 'running', label: t('card.running') }
        if (row.waiting) return { state: 'waiting', label: t('card.waiting') }
        if (row.unread) return { state: 'unread', label: t('card.unread') }
        return { state: '', label: t('card.done') }
      }

      /** The hover card, computed against the viewport so it never clips. */
      const renderCard = () => {
        if (hover === null || createPortal === null) return null
        const { row, rect } = hover
        const width = 300
        const estimatedHeight = 118
        let left = rect.right + 8
        if (left + width > window.innerWidth - 8) left = Math.max(8, rect.left - width - 8)
        const top = Math.max(8, Math.min(rect.top, window.innerHeight - estimatedHeight - 8))
        const status = statusOf(row)
        return createPortal(h('div', {
          className: 'sc-card',
          role: 'tooltip',
          style: { left: left + 'px', top: top + 'px' },
        },
        h('div', { className: 'sc-cardTitle' }, row.title === '' ? t('row.untitled') : row.title),
        row.cwd === '' ? null : h('div', { className: 'sc-cardPath' }, row.cwd),
        h('div', { className: 'sc-cardTime' }, relativeTime(row.updatedAt, t)),
        h('div', { className: 'sc-cardStatus' },
          h('span', { className: 'sc-cardDot', 'data-state': status.state }),
          h('span', null, status.label))), document.body)
      }

      const renderRow = (row) => {
        const title = row.title === '' ? t('row.untitled') : row.title
        const state = row.running ? 'running' : row.waiting ? 'waiting' : row.unread ? 'unread' : ''
        // Without a portal the card cannot render, so the same facts ride the
        // native tooltip on separate lines.
        const fallbackTitle = createPortal !== null
          ? undefined
          : [title, row.cwd, relativeTime(row.updatedAt, t), statusOf(row).label]
            .filter(part => part !== '' && part !== undefined)
            .join('\n')
        return h('div', {
          key: row.id,
          className: 'sc-row',
          'data-archived': row.archived ? 'true' : 'false',
          'data-current': row.current ? 'true' : 'false',
          role: 'button',
          tabIndex: 0,
          title: fallbackTitle,
          onMouseEnter: (event) => { enterRow(row, event) },
          onMouseLeave: leaveRow,
          onContextMenu: (event) => { openSessionMenu(row.id, title, event) },
          onClick: () => { openRow(row) },
          onKeyDown: (event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return
            event.preventDefault()
            openRow(row)
          },
        },
        h('span', { className: 'sc-rowIndicator', 'aria-hidden': 'true' },
          row.running
            ? h(Spinner, { className: 'sc-spinner' })
            : h('span', { className: 'sc-rowDot', 'data-state': state })),
        h('span', {
          className: 'sc-rowTitle',
          'data-untitled': row.title === '' ? 'true' : 'false',
        }, title),
        h('span', { className: 'sc-rowTime' }, relativeTime(row.updatedAt, t)),
        row.hasDraft
          ? h('span', { className: 'sc-rowDraft', title: t('row.hasDraft'), 'aria-label': t('row.hasDraft') },
            h(DraftIcon))
          : null,
        row.archived
          ? h('button', {
            type: 'button',
            className: 'sc-rowStar',
            title: t('row.restore'),
            'aria-label': t('row.restore'),
            onClick: (event) => { event.stopPropagation(); unarchive(row) },
          }, h(ArchiveIcon, { restore: true }))
          : h('button', {
            type: 'button',
            className: 'sc-rowStar',
            'data-on': row.pinned ? 'true' : 'false',
            title: row.pinned ? t('row.unfavorite') : t('row.favorite'),
            'aria-label': row.pinned ? t('row.unfavorite') : t('row.favorite'),
            onClick: (event) => { event.stopPropagation(); toggleFavorite(row) },
          }, h(StarIcon, { filled: row.pinned })))
      }

      const renderGroup = ([key, labelKey]) => {
        const rows = sections[key]
        if (rows.length === 0) return null
        const collapsed = closedGroups[key] === true
        const limit = groupLimits[key] === undefined ? GROUP_LIMIT : groupLimits[key]
        const shown = rows.slice(0, limit)
        const remaining = rows.length - shown.length
        const raised = limit > GROUP_LIMIT
        return h('div', { key },
          h('button', {
            type: 'button',
            className: 'sc-groupHead',
            'aria-expanded': !collapsed,
            onClick: () => {
              if (!collapsed) resetLimit(key)
              setClosedGroups(previous => ({ ...previous, [key]: !collapsed }))
            },
          },
          h('span', { className: 'sc-groupChevron' }, h(Chevron, { open: !collapsed })),
          h('span', null, t(labelKey)),
          h('span', { className: 'sc-groupCount' }, String(rows.length))),
          collapsed
            ? null
            : h('div', { className: 'sc-groupBody' },
              shown.map(renderRow),
              remaining > 0
                ? h('button', {
                  type: 'button',
                  className: 'sc-groupMore',
                  onClick: () => {
                    const step = key === 'archived' ? ARCHIVED_BATCH : GROUP_BATCH
                    setGroupLimits(previous => ({ ...previous, [key]: limit + step }))
                  },
                }, t('group.more', { n: remaining }))
                : raised
                  ? h('button', {
                    type: 'button',
                    className: 'sc-groupMore',
                    onClick: () => {
                      setGroupLimits(previous => ({ ...previous, [key]: GROUP_LIMIT }))
                    },
                  }, t('group.less'))
                  : null))
      }

      return h('div', { className: 'sc-recent' },
        h('div', { className: 'sc-searchBar' },
          h('input', {
            className: 'sc-searchInput',
            type: 'search',
            value: query,
            placeholder: t('search.placeholder'),
            onChange: (event) => { setQuery(event.target.value) },
            onKeyDown: (event) => {
              if (event.key !== 'Escape') return
              event.preventDefault()
              setQuery('')
            },
          }),
          query === ''
            ? null
            : h('button', {
              type: 'button',
              className: 'sc-searchClear',
              title: t('search.clear'),
              'aria-label': t('search.clear'),
              onClick: () => { setQuery('') },
            }, h('span', { 'aria-hidden': 'true' }, '×'))),
        searchRows === null
          ? h(React.Fragment, null,
            h('button', {
              type: 'button',
              className: 'sc-recentHead',
              'aria-expanded': open,
              onClick: () => {
                // Folding the whole block hides every group, so their reveals go too.
                if (open) resetAllLimits()
                setOpen(value => !value)
              },
            },
            h('span', { className: 'sc-recentChevron' }, h(Chevron, { open })),
            h('span', null, t('section.recentHead')),
            h('span', { className: 'sc-recentCount', title: t('section.recentCountHint') }, String(total))),
            open ? h('div', { className: 'sc-recentBody' }, groups.map(renderGroup)) : null,
            renderCard())
          : h('div', { className: 'sc-searchView' },
            h('div', { className: 'sc-searchHead' },
              h('span', null, t('search.results')),
              h('span', { className: 'sc-searchCount' }, String(searchRows.length)),
              searching ? h('span', { className: 'sc-searchBusy' }, t('search.searching')) : null),
            content !== null && content.unavailable === 'disabled'
              ? h('div', { className: 'sc-searchEmpty' }, t('search.disabled'))
              : null,
            content !== null && content.unavailable === 'error'
              ? h('div', { className: 'sc-searchEmpty' }, t('search.failed'))
              : null,
            searchRows.length === 0 && !searching
              ? h('div', { className: 'sc-searchEmpty' }, t('search.empty'))
              : null,
            searchRows.slice(0, SEARCH_RENDER_LIMIT).map((entry) => h('div', {
              key: entry.row.id,
              className: 'sc-searchItem',
            },
            renderRow(entry.row),
            entry.snippet === ''
              ? null
              : h('div', { className: 'sc-resultSnippet' }, entry.snippet))),
            content !== null && content.hasMore
              ? h('div', { className: 'sc-searchEmpty' }, t('search.hasMore'))
              : null))
    }

    /** The sidebar column shell. */
    function ShellRoot(props) {
      const {
        collapsed, width, drawer, startSession, toggleSidebar, selectPanel, setPinned,
        trackEntryClick, useRemoteAccess, usePanels, useEntryPins, useEntryActions,
        useShortcuts, usePanelInfo, useSessions, useSessionStatus, useWorkspaces,
        renderSlot, renderFactorySlot,
      } = props
      const t = typeof props.t === 'function' ? props.t : key => key

      const panels = usePanels(snapshot => snapshot)
      const unpinned = useEntryPins(ids => ids)
      const activePanelId = usePanelInfo(info => info.activePanelId)
      const hasEntryActions = useEntryActions(registered => registered)
      const shortcut = useShortcuts(rows => rows.find(row => row.id === 'sidebar.left.toggle'))
      const newShortcut = useShortcuts(rows => rows.find(row => row.id === 'session.new'))
      const canStartSession = useRemoteAccess('session/create')
      const toggleLabel = collapsed ? t('shell.toggle.open') : t('shell.toggle.collapse')

      const [settled, setSettled] = useState(collapsed)
      useEffect(() => {
        if (drawer || !collapsed) { setSettled(collapsed); return undefined }
        const timer = window.setTimeout(() => { setSettled(true) }, COLLAPSE_SETTLE_MS)
        return () => { window.clearTimeout(timer) }
      }, [collapsed, drawer])

      const windowsTitlebar = document.documentElement.hasAttribute('data-windows-titlebar')
      const wide = drawer || (windowsTitlebar ? !collapsed : !collapsed || !settled)
      const [scrollHandoff] = useState(createScrollHandoff)
      const sectionHookContext = useMemo(
        () => ({ useSectionScroller: scrollHandoff.useSectionScroller }),
        [scrollHandoff],
      )

      const openNewSession = () => {
        trackEntryClick({
          menu_name: 'new_session',
          position: windowsTitlebar && collapsed ? 'titlebar' : 'sidebar',
        })
        startSession()
      }
      const captionTooltipSide = windowsTitlebar ? 'bottom' : 'right'

      const lastWideWidth = useRef(width)
      if (drawer || !collapsed) lastWideWidth.current = width
      const animateRail = useRef(!collapsed)
      if (drawer || !collapsed) animateRail.current = !collapsed

      const column = useRef(null)
      const sidebarFocus = useRef(null)
      useModalLayer(column, drawer && !collapsed, toggleSidebar)

      useLayoutEffect(() => {
        if (!collapsed) return
        const controlAttribute = sidebarFocus.current === null
          ? null
          : sidebarFocus.current.getAttribute('aria-controls')
        const controlled = controlAttribute === null ? [] : controlAttribute.split(/\s+/)
        const ownsMenuFocus = controlled.some((id) => {
          const element = document.getElementById(id)
          return element !== null && element.contains(document.activeElement)
        })
        if (sidebarFocus.current !== document.activeElement && !ownsMenuFocus) return
        const opener = drawer
          ? column.current?.ownerDocument.querySelector('[data-sidebar-opener]')
          : column.current?.querySelector('[data-sidebar-toggle]')
        if (opener !== null && opener !== undefined && !isBehindModal(opener)) {
          focusWithoutRing(opener, { preventScroll: true })
        }
      }, [drawer, collapsed])

      const [pointerInside, setPointerInside] = useState(false)
      const lingerTimer = useRef(undefined)
      const armLinger = () => {
        if (lingerTimer.current !== undefined) return
        lingerTimer.current = window.setTimeout(() => {
          lingerTimer.current = undefined
          setPointerInside(false)
        }, SCROLLBAR_LINGER_MS)
      }
      const cancelLinger = () => {
        window.clearTimeout(lingerTimer.current)
        lingerTimer.current = undefined
      }
      useEffect(() => {
        if (!pointerInside) return undefined
        const onMove = (event) => {
          const rect = column.current?.getBoundingClientRect()
          if (rect === undefined) return
          const inside = event.clientX >= rect.left && event.clientX < rect.right
            && event.clientY >= rect.top && event.clientY < rect.bottom
          if (inside) cancelLinger()
          else armLinger()
        }
        document.addEventListener('pointermove', onMove)
        return () => {
          document.removeEventListener('pointermove', onMove)
          cancelLinger()
        }
      }, [pointerInside])

      const [copiedToast, setCopiedToast] = useState(null)
      const copyVersion = (version) => () => {
        void Promise.resolve(writeClipboard(version)).then((ok) => {
          if (ok) setCopiedToast(seq => (seq === null ? 0 : seq) + 1)
        })
      }

      const darwinDesktop = isDarwinDesktop()
      const toggle = h(Tooltip, {
        label: toggleLabel,
        shortcutKeys: shortcut === undefined ? undefined : shortcut.keys,
        delayMs: 500,
        side: captionTooltipSide,
        portal: drawer,
      },
      h('button', {
        'data-sidebar-toggle': true,
        'data-modal-autofocus': drawer || undefined,
        type: 'button',
        className: cx('sc-iconButton', 'sc-toggle'),
        'aria-label': toggleLabel,
        'aria-keyshortcuts': shortcut === undefined ? undefined : shortcut.aria,
        onClick: () => { toggleSidebar() },
      },
      !wide && !windowsTitlebar
        ? h('span', { className: 'sc-railMark', 'aria-hidden': 'true' },
          renderSlot('sidebar.brand.mark', { size: 24 },
            { fallback: h(FishLogo, { size: 24 }) }))
        : null,
      h(IconPanelLeft, { className: 'sc-panelIcon', size: wide || windowsTitlebar ? 16 : 18 }),
      !wide ? renderSlot('sidebar.toggle.badge', {}) : null))

      const brandIdentity = h('span', { className: 'sc-brandIdentity', 'aria-hidden': 'true' },
        h('span', { className: 'sc-brandMark' },
          renderSlot('sidebar.brand.mark', { size: 24 }, { fallback: h(FishLogo, { size: 24 }) })),
        h('span', { className: 'sc-brandName' },
          renderSlot('sidebar.brand.name', {}, {
            fallback: h('span', { className: 'sc-fallbackBrandName' }, t('shell.brand.localBuild')),
          })))

      const brand = wide
        ? (darwinDesktop || !canStartSession
          ? h('span', { className: cx('sc-brand', 'sc-wide') }, brandIdentity)
          : h('button', {
            type: 'button',
            className: cx('sc-brand', 'sc-wide'),
            'aria-label': t('shell.session.new.label'),
            'aria-keyshortcuts': newShortcut === undefined ? undefined : newShortcut.aria,
            onClick: (event) => {
              const copyTarget = event.target.closest('[data-copy-version]')
              if (copyTarget !== null) return
              openNewSession()
            },
          }, brandIdentity))
        : null

      const newSessionButton = h(Tooltip, {
        label: t('shell.session.new.label'),
        shortcutKeys: newShortcut === undefined ? undefined : newShortcut.keys,
        delayMs: 500,
        side: captionTooltipSide,
        disabled: wide,
      },
      h('button', {
        type: 'button',
        className: 'sc-newSession',
        'aria-label': t('shell.session.new.label'),
        'aria-keyshortcuts': newShortcut === undefined ? undefined : newShortcut.aria,
        onClick: openNewSession,
      },
      h('span', { className: 'sc-newSessionLabelMask' },
        h('span', { className: 'sc-newSessionContent' },
          wide
            ? h(IconNewChatMedium, { size: 14 })
            : h(IconNewChatRegular, { size: windowsTitlebar ? 16 : 18 }),
          wide ? h('span', { className: cx('sc-newSessionLabel', 'sc-wide') }, t('shell.session.new')) : null)),
      wide && newShortcut !== undefined && newShortcut.keys.length > 0
        ? h('span', { className: 'sc-newSessionShortcut', 'aria-hidden': 'true' },
          h(ShortcutKeys, { keys: newShortcut.keys }))
        : null))

      const visiblePanels = panels.filter(({ id }) => (
        id === FIXED_PANEL_ID || !hasEntryActions || !unpinned.includes(id)
      ))

      return h('div', {
        ref: column,
        onFocusCapture: (event) => { sidebarFocus.current = event.target },
        role: drawer ? 'dialog' : undefined,
        'data-shortcut-modal': drawer ? 'sidebar' : undefined,
        'aria-modal': drawer && !collapsed ? true : undefined,
        'aria-label': drawer ? t('shell.navigation.label') : undefined,
        tabIndex: drawer ? -1 : undefined,
        className: cx(
          'sc-root',
          !wide && 'sc-collapsed',
          !wide && animateRail.current && 'sc-railIn',
          !drawer && collapsed && wide && 'sc-fading',
          !pointerInside && 'sc-quietBars',
        ),
        style: wide
          ? { width: !drawer && collapsed ? lastWideWidth.current : width }
          : undefined,
        onPointerEnter: () => { cancelLinger(); setPointerInside(true) },
        onPointerLeave: () => { armLinger() },
      },
      h('style', null, SHELL_CSS),
      darwinDesktop ? h('div', { className: 'sc-topStrip', 'data-window-drag': true }, toggle) : null,
      h('div', { className: 'sc-logoRow', 'data-window-drag': true }, brand, !darwinDesktop ? toggle : null),
      canStartSession
        ? h('div', { className: 'sc-newSessionRow' },
          renderSlot('sidebar.session.action', { wide }, { children: newSessionButton }))
        : null,
      h('div', { className: 'sc-scrollRegion' },
        h('div', {
          ref: scrollHandoff.bindViewportRef,
          className: 'sc-scrollArea',
          'data-sidebar-scrollport': wide ? '' : undefined,
        },
        panels.length > 0
          ? h('nav', { className: 'sc-panelList', 'aria-label': t('shell.panels.label') },
            visiblePanels.map(({ id, label }) => h(PanelRow, {
              key: id,
              id,
              label,
              wide,
              unpinLabel: t('shell.panels.unpin', { name: label }),
              unpinTooltip: t('shell.panels.unpinTooltip'),
              canUnpin: hasEntryActions && id !== FIXED_PANEL_ID,
              setPinned,
              usePanelInfo,
              selectPanel,
              trackEntryClick,
              renderFactorySlot,
            })),
            hasEntryActions
              ? h(PanelMoreMenu, {
                wide,
                label: t('shell.panels.more'),
                entries: panels
                  .filter(({ id }) => id !== FIXED_PANEL_ID)
                  .map(({ id, label }) => ({
                    id,
                    label,
                    pinned: !unpinned.includes(id),
                    active: id === activePanelId,
                  })),
                onOpen: (id) => {
                  const entry = officialEntry(id)
                  if (entry !== undefined) trackEntryClick({ menu_name: entry, position: 'sidebar_more' })
                  const panel = panels.find(candidate => candidate.id === id)
                  if (panel !== undefined) selectPanel(panel.id)
                },
                onPinnedChange: setPinned,
                trackEntryClick,
                renderSlot,
              })
              : null)
          : null,
        h(RecentSessionsBlock, { wide, useSessions, useSessionStatus, useWorkspaces, t }),
        h('div', { className: 'sc-regionArea' },
          renderSlot('sidebar.workspaces', {
            wide,
            expandSidebar: () => { if (collapsed) toggleSidebar() },
          }, { hookContext: sectionHookContext }))),
        h('span', { className: 'sc-scrollFade', 'aria-hidden': 'true' })),
      copiedToast === null
        ? null
        : h(Toast, {
          key: copiedToast,
          tone: 'success',
          text: t('shell.version.copied'),
          onDone: () => { setCopiedToast(null) },
        }),
      h('div', { className: 'sc-footArea' },
        h('div', { className: 'sc-footerActions' }, renderSlot('sidebar.footer.action', { wide })),
        h('div', { className: 'sc-settingsArea' }, renderSlot('sidebar.settings', { wide }))))
    }

    /** Window-chrome controls for a fully hidden sidebar. */
    function HeaderLeading(props) {
      const { toggleSidebar, startSession, trackEntryClick, useRemoteAccess, useShortcuts } = props
      const t = typeof props.t === 'function' ? props.t : key => key
      const canStartSession = useRemoteAccess('session/create')
      const desktop = document.documentElement.hasAttribute('data-platform')
      const shortcut = useShortcuts(rows => rows.find(row => row.id === 'sidebar.left.toggle'))
      const newShortcut = useShortcuts(rows => rows.find(row => row.id === 'session.new'))
      return h('div', { className: 'sc-leadingControls' },
        h(Tooltip, {
          label: t('shell.toggle.open'),
          shortcutKeys: shortcut === undefined ? undefined : shortcut.keys,
          delayMs: 500,
        },
        h('button', {
          'data-sidebar-opener': true,
          type: 'button',
          className: 'sc-iconButton',
          'aria-label': t('shell.toggle.open'),
          'aria-keyshortcuts': shortcut === undefined ? undefined : shortcut.aria,
          onClick: () => { toggleSidebar() },
        }, h(IconPanelLeft, { size: 16 }))),
        desktop && canStartSession
          ? h(Tooltip, {
            label: t('shell.session.new.label'),
            shortcutKeys: newShortcut === undefined ? undefined : newShortcut.keys,
            delayMs: 500,
          },
          h('button', {
            type: 'button',
            className: 'sc-iconButton',
            'aria-label': t('shell.session.new.label'),
            'aria-keyshortcuts': newShortcut === undefined ? undefined : newShortcut.aria,
            onClick: () => {
              trackEntryClick({ menu_name: 'new_session', position: 'titlebar' })
              startSession()
            },
          }, h(IconNewChatRegular, { size: 16 })))
          : null)
    }

    /** Panel glyph factory: renders one registered `sidebar.panellist` icon. */
    function PanelGlyph({ id, size, active, renderSlot }) {
      return renderSlot('sidebar.panellist', { size, active }, { only: id })
    }

    // ------------------------------------------------------------ panel icons

    /** Sidebar navigation glyph for this bundle's panel. */
    function SessionCenterIcon({ size }) {
      const edge = typeof size === 'number' && size > 0 ? size : 16
      return h('svg', {
        width: edge,
        height: edge,
        viewBox: '0 0 36 36',
        fill: 'none',
        'aria-hidden': true,
        style: { display: 'block' },
      },
      h('circle', { cx: 10, cy: 12, r: 2.4, fill: 'currentColor' }),
      h('path', { d: 'M15.5 12h10.5', stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'round' }),
      h('circle', { cx: 10, cy: 18.6, r: 2.4, fill: 'currentColor', opacity: 0.72 }),
      h('path', { d: 'M15.5 18.6h10.5', stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'round', opacity: 0.72 }),
      h('circle', { cx: 10, cy: 25.2, r: 2.4, fill: 'currentColor', opacity: 0.45 }),
      h('path', { d: 'M15.5 25.2h6.5', stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'round', opacity: 0.45 }))
    }

    // ---------------------------------------------------- session center page

    /** Stable identity selector: the hooks memoize on the selector itself. */
    const selectAll = value => value

    /**
     * Session ids are spelled `session-<uuid>` in the Workspace registry and
     * `<uuid>` in some browser-side stores, so draft lookups compare on the bare
     * uuid and stay correct whichever form a caller holds.
     */
    function bareSessionId(sessionId) {
      return typeof sessionId === 'string' ? sessionId.replace(/^session-/, '') : ''
    }

    /** Whether a persisted draft payload holds anything the user has not sent. */
    function draftHasContent(draft) {
      if (typeof draft === 'string') return draft.trim() !== ''
      if (draft === null || typeof draft !== 'object') return false
      if (typeof draft.text === 'string' && draft.text.trim() !== '') return true
      // A structured draft can carry only references, quotes, or attachments.
      const listFields = ['references', 'quotes', 'attachmentIds', 'occurrences']
      for (const field of listFields) {
        const value = draft[field]
        if (Array.isArray(value) && value.length > 0) return true
      }
      return false
    }

    /** Cached scan of the browser draft store; one pass per scan window. */
    let draftIndex = { at: 0, ids: new Set() }

    /**
     * Every Session whose composer holds unsent content.
     *
     * The conversation store persists a draft as `{ draft, view, viewRequest }`
     * under `dsh.conversation.<id>` in localStorage, so the answer is readable
     * without putting a shell (or any listener) on another Session. If a future
     * build renames the key this returns an empty set and the marker simply does
     * not show, which is why the caller treats it as decoration only.
     * @returns bare Session ids with a non-empty draft.
     */
    function draftSessionIds() {
      const now = Date.now()
      if (now - draftIndex.at < DRAFT_SCAN_MS / 2) return draftIndex.ids
      const ids = new Set()
      try {
        const storage = window.localStorage
        for (let index = 0; index < storage.length; index += 1) {
          const key = storage.key(index)
          if (key === null || key.indexOf(DRAFT_KEY_PREFIX) !== 0) continue
          const raw = storage.getItem(key)
          if (raw === null || raw === '') continue
          let stored
          try { stored = JSON.parse(raw) } catch (error) { continue }
          if (stored === null || typeof stored !== 'object') continue
          if (!draftHasContent(stored.draft)) continue
          // Normalise here too: the conversation store keys the draft by the
          // Session id it holds, which in this build already carries the
          // `session-` prefix, while an older build stored it bare. Comparing on
          // the bare uuid makes both forms match the row id.
          ids.add(bareSessionId(key.slice(DRAFT_KEY_PREFIX.length)))
        }
      } catch (error) {
        // Storage can be unavailable (private mode); an empty index degrades to
        // "no marker", never to an error.
      }
      draftIndex = { at: now, ids }
      return ids
    }

    /** Compare two id sets by value so a re-scan publishes no needless render. */
    function sameIdSet(left, right) {
      if (left === right) return true
      if (left.size !== right.size) return false
      for (const id of left) if (!right.has(id)) return false
      return true
    }

    /** Poll the draft index, republishing only when the answer changes. */
    function useDraftSessionIds() {
      const [ids, setIds] = useState(() => draftSessionIds())
      useEffect(() => {
        const timer = window.setInterval(() => {
          const next = draftSessionIds()
          setIds(previous => (sameIdSet(previous, next) ? previous : next))
        }, DRAFT_SCAN_MS)
        return () => { window.clearInterval(timer) }
      }, [])
      return ids
    }

    // ------------------------------------------------------- manual unread
    //
    // The Host exposes no writable unread flag: `completionUnread` lives in a
    // private Set inside the session status tracker and is only ever set by a
    // run finishing while the conversation is off-screen. "Mark unread" is
    // therefore this bundle's own browser-local bookmark, kept next to the
    // drafts so it survives a restart, and cleared the moment the conversation
    // is opened.

    /** Browser-local storage key for the manual unread bookmark set. */
    const MANUAL_UNREAD_KEY = 'dsh.sessionCenter.manualUnread'
    /** `contextMenu.icon` keys this bundle contributes, one per unread state. */
    const UNREAD_ICON_OFF = 'sessionCenter.unread'
    const UNREAD_ICON_ON = 'sessionCenter.read'

    /** Read the bookmark set, tolerating absent or malformed storage. */
    function readManualUnread() {
      try {
        const raw = window.localStorage.getItem(MANUAL_UNREAD_KEY)
        if (raw === null || raw === '') return new Set()
        const parsed = JSON.parse(raw)
        if (!Array.isArray(parsed)) return new Set()
        const ids = new Set()
        for (const value of parsed) {
          if (typeof value === 'string' && value !== '') ids.add(bareSessionId(value))
        }
        return ids
      } catch (error) {
        return new Set()
      }
    }

    /** Persist the bookmark set; a failed write only costs the bookmark. */
    function writeManualUnread(ids) {
      try {
        window.localStorage.setItem(MANUAL_UNREAD_KEY, JSON.stringify([...ids]))
      } catch (error) {
        // Storage full or unavailable: the in-memory set still drives the UI.
      }
    }

    /** Shared bookmark store; components and the menu contribution both read it. */
    const manualUnreadStore = createStore(readManualUnread())

    /** Add or remove one bookmark, publishing only on a real change. */
    function setManualUnread(sessionId, unread) {
      const id = bareSessionId(sessionId)
      if (id === '') return
      const current = manualUnreadStore.getSnapshot()
      if (current.has(id) === unread) return
      const next = new Set(current)
      if (unread) next.add(id)
      else next.delete(id)
      manualUnreadStore.set(next)
      writeManualUnread(next)
    }

    /** Whether one Session is bookmarked unread. */
    function isManualUnread(sessionId) {
      const id = bareSessionId(sessionId)
      return id !== '' && manualUnreadStore.getSnapshot().has(id)
    }

    /** Subscribe a component to the bookmark store. */
    function useManualUnread() {
      const [ids, setIds] = useState(() => manualUnreadStore.getSnapshot())
      useEffect(
        () => manualUnreadStore.subscribe(() => { setIds(manualUnreadStore.getSnapshot()) }),
        [],
      )
      return ids
    }

    /**
     * Menu glyph for the "mark unread" item: a hollow dot, matching how the
     * shipped menu pairs every action with an icon.
     */
    function UnreadOffIcon() {
      return h('svg', {
        width: 16, height: 16, viewBox: '0 0 16 16', 'aria-hidden': true, style: { display: 'block' },
      }, h('circle', {
        cx: 8, cy: 8, r: 4.2, fill: 'none', stroke: 'currentColor', strokeWidth: 1.4,
      }))
    }

    /** Menu glyph for the "mark read" item: the same dot, filled. */
    function UnreadOnIcon() {
      return h('svg', {
        width: 16, height: 16, viewBox: '0 0 16 16', 'aria-hidden': true, style: { display: 'block' },
      }, h('circle', { cx: 8, cy: 8, r: 4.2, fill: 'currentColor' }))
    }

    /**
     * Run the Host's message-content search.
     *
     * This is the index the shipped browser searches, so no new scanning is
     * added: the Host answers with at most twenty Sessions and a snippet of up
     * to 240 characters per hit. Only user and assistant messages on the current
     * surface are indexed — tool output and command results are not.
     * @param query - literal phrase; the Host rejects a blank or NUL query.
     * @param signal - cancels a superseded query.
     * @returns hits plus whether the Host capped them.
     */
    function searchSessionContent(query, signal) {
      const unavailable = (reason) => ({ items: [], hasMore: false, unavailable: reason })
      const ctx = rootContext
      if (ctx === null || typeof ctx.get !== 'function') return Promise.resolve(unavailable('missing'))
      const sessions = ctx.get('sessions')
      if (sessions === undefined || sessions === null || typeof sessions.search !== 'function') {
        return Promise.resolve(unavailable('missing'))
      }
      return Promise.resolve(sessions.search(query, signal)).then(
        (result) => {
          if (result === null || typeof result !== 'object') return unavailable('error')
          if (result.ok === false) {
            const error = result.error === undefined || result.error === null ? {} : result.error
            const code = typeof error.code === 'string' ? error.code : ''
            const detail = typeof error.message === 'string' ? error.message : ''
            // The shipped default mounts the index with `openAt: never`, which
            // answers every search with SEARCH_DISABLED and never opens SQLite.
            // That is a deployment choice, not a failure of this query, so it is
            // reported once and then not retried.
            const disabled = /SEARCH_DISABLED/iu.test(code + ' ' + detail)
            return unavailable(disabled ? 'disabled' : 'error')
          }
          const value = result.ok === true ? result.value : result
          if (value === null || typeof value !== 'object') return unavailable('error')
          const items = Array.isArray(value.items) ? value.items : []
          return { items, hasMore: value.hasMore === true, unavailable: null }
        },
        () => unavailable('error'),
      )
    }

    /**
     * Open the shipped Session context menu at the pointer.
     *
     * The menu is not reimplemented here: `contextMenus.open` renders every
     * contribution registered for the `session` target, so pinning, renaming,
     * forking, copying the id and archiving all keep the shipped behaviour and
     * permission checks.
     * @param sessionId - the row's Session.
     * @param displayTitle - title the rename item seeds its draft from.
     * @param event - the contextmenu event supplying the anchor point.
     */
    function openSessionMenu(sessionId, displayTitle, event) {
      event.preventDefault()
      event.stopPropagation()
      const ctx = rootContext
      if (ctx === null || typeof ctx.get !== 'function') return
      const menus = ctx.get('contextMenus')
      if (menus === undefined || menus === null || typeof menus.open !== 'function') return
      menus.open(
        { kind: 'session', value: { sessionId, displayTitle } },
        { x: event.clientX, y: event.clientY },
      )
    }

    /** Captured in `apply` so row actions can reach the Workspace UI service. */
    let rootContext = null
    let capturedWorkspace = null

    /** Resolve the Workspace UI service, preferring a live lookup. */
    function workspaceService() {
      const ctx = rootContext
      if (ctx !== null && typeof ctx.get === 'function') {
        const live = ctx.get('uiWorkspace')
        if (live !== undefined && live !== null) return live
      }
      return capturedWorkspace === null ? undefined : capturedWorkspace
    }

    /** One Session row's presentation facts. */
    function buildRows(list, status, workspaces, draftIds, manualUnread) {
      const archived = new Set(workspaces && workspaces.archivedSessionIds ? workspaces.archivedSessionIds : [])
      const pinned = new Set(workspaces && workspaces.pinnedSessionIds ? workspaces.pinnedSessionIds : [])
      const drafts = draftIds === undefined ? null : draftIds
      const bookmarked = manualUnread === undefined ? null : manualUnread
      const byId = (list && list.byId) || {}
      const ids = (list && list.ids) || []
      const rows = []
      for (const id of ids) {
        const summary = byId[id]
        if (summary === undefined || summary === null) continue
        if (summary.origin === 'subagent') continue
        if (summary.blank === true) continue
        const ui = status && typeof status.get === 'function' ? status.get(id) : undefined
        const pending = ui === undefined ? undefined : ui.pendingInteraction
        // `retainedBy.mainView` is the client's own marker for "open in the main
        // column": the Session Controller attaches the retain counts to every
        // list row, and the shipped browser reads the same field to pick its
        // selected row.
        const kept = summary.retainedBy
        const current = kept !== undefined && kept !== null && (kept.mainView ?? 0) > 0
        rows.push({
          id,
          current,
          hasDraft: drafts !== null && drafts.has(bareSessionId(id)),
          title: typeof summary.title === 'string' ? summary.title : '',
          cwd: typeof summary.cwd === 'string' ? summary.cwd : '',
          updatedAt: typeof summary.updatedAt === 'number' ? summary.updatedAt : 0,
          archived: archived.has(id),
          pinned: pinned.has(id),
          running: (ui !== undefined && ui.running === true) || summary.running === true,
          waiting: pending !== undefined && pending !== null,
          bookmarked: bookmarked !== null && bookmarked.has(bareSessionId(id)),
          unread: (ui !== undefined && ui.completionUnread === true)
            || (bookmarked !== null && bookmarked.has(bareSessionId(id))),
        })
      }
      return rows
    }

    /** Group rows into the panel's sections; all but Archived may overlap. */
    function buildSections(rows) {
      // Order by a minute bucket, not the raw timestamp: a running Session
      // republishes `updatedAt` on every event, and sorting on that made rows
      // swap places under the pointer. Within one bucket the id breaks ties, so
      // the order is stable between repaints.
      const bucket = (row) => Math.floor(row.updatedAt / 60000)
      const newestFirst = (left, right) => {
        const byTime = bucket(right) - bucket(left)
        if (byTime !== 0) return byTime
        if (left.id === right.id) return 0
        return left.id < right.id ? -1 : 1
      }
      const live = rows.filter(row => !row.archived)
      const archived = rows.filter(row => row.archived).sort(newestFirst)
      return {
        favorites: live.filter(row => row.pinned).sort(newestFirst),
        running: live.filter(row => row.running).sort(newestFirst),
        waiting: live.filter(row => row.waiting).sort(newestFirst),
        unread: live.filter(row => row.unread).sort(newestFirst),
        recent: live.slice().sort(newestFirst).slice(0, RECENT_LIMIT),
        archived,
      }
    }

    /** Render a compact relative timestamp. */
    function relativeTime(value, t) {
      if (!value) return ''
      const delta = Date.now() - value
      if (delta < 60 * 1000) return t('time.justNow')
      const minutes = Math.floor(delta / (60 * 1000))
      if (minutes < 60) return t('time.minutes', { n: minutes })
      const hours = Math.floor(minutes / 60)
      if (hours < 24) return t('time.hours', { n: hours })
      const days = Math.floor(hours / 24)
      if (days < 30) return t('time.days', { n: days })
      return new Date(value).toLocaleDateString()
    }

    function StarIcon({ filled }) {
      return h('svg', {
        width: 14, height: 14, viewBox: '0 0 16 16', 'aria-hidden': true, style: { display: 'block' },
      }, h('path', {
        d: 'M8 2.4l1.7 3.45 3.8.55-2.75 2.68.65 3.79L8 11.08l-3.4 1.79.65-3.79L2.5 6.4l3.8-.55z',
        fill: filled ? 'currentColor' : 'none',
        stroke: 'currentColor',
        strokeWidth: 1.2,
        strokeLinejoin: 'round',
      }))
    }

    /** Marks a conversation whose composer still holds unsent text. */
    function DraftIcon() {
      return h('svg', {
        width: 11, height: 11, viewBox: '0 0 16 16', 'aria-hidden': true, style: { display: 'block' },
      },
      h('path', {
        d: 'M11.4 2.6a1.5 1.5 0 0 1 2.1 2.1L5.6 12.6 2.4 13.6l1-3.2z',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.3,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }))
    }

    function ArchiveIcon({ restore }) {      return h('svg', {
        width: 14, height: 14, viewBox: '0 0 16 16', 'aria-hidden': true, style: { display: 'block' },
      },
      h('rect', {
        x: 2.4, y: 3, width: 11.2, height: 2.6, rx: 0.9,
        fill: 'none', stroke: 'currentColor', strokeWidth: 1.2,
      }),
      h('path', {
        d: 'M3.5 5.6v6.3c0 .6.5 1.1 1.1 1.1h6.8c.6 0 1.1-.5 1.1-1.1V5.6',
        fill: 'none', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round',
      }),
      restore
        ? h('path', {
          d: 'M8 10.9V7.2M6.3 8.8L8 7.1l1.7 1.7',
          fill: 'none', stroke: 'currentColor', strokeWidth: 1.2,
          strokeLinecap: 'round', strokeLinejoin: 'round',
        })
        : h('path', {
          d: 'M6.2 8.2h3.6',
          fill: 'none', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round',
        }))
    }

    const PAGE_CSS = `
.scs-root {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
}
.scs-head { padding: 18px 20px 6px; flex: 0 0 auto; }
.scs-head h1 { margin: 0; font-size: 15px; font-weight: 600; }
.scs-notice { margin-top: 8px; font-size: 12px; color: var(--dsw-alias-state-error-primary); }
.scs-scroll { flex: 1; min-height: 0; overflow-y: auto; padding: 0 12px 28px; }
.scs-section { margin-top: 14px; }
.scs-section-head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--dsw-alias-label-secondary);
}
.scs-count { margin-left: auto; font-weight: 500; opacity: .72; }
.scs-row {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 32px;
  padding: 0 8px;
  border-radius: 6px;
  cursor: pointer;
  outline: none;
}
.scs-row:hover, .scs-row:focus-visible { background: var(--dsw-alias-bg-layer-2); }
.scs-row[data-archived="true"] { cursor: default; opacity: .58; }
.scs-row[data-archived="true"]:hover { background: transparent; }
.scs-row[data-current="true"] {
  background: var(--dsw-alias-interactive-bg-hover);
  box-shadow: inset 2px 0 0 0 var(--dsw-alias-brand-primary);
}
.scs-row[data-current="true"] .scs-title { color: var(--dsw-alias-label-primary); }
.scs-indicator {
  flex: 0 0 auto;
  width: 10px;
  height: 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.scs-dot { width: 6px; height: 6px; border-radius: 50%; flex: 0 0 auto; background: transparent; }
.scs-dot[data-state="waiting"] { background: var(--dsw-alias-state-warn-primary); }
.scs-dot[data-state="unread"] { background: var(--dsw-alias-state-success-primary); }
.scs-spinner {
  width: 10px;
  height: 10px;
  flex: 0 0 auto;
  color: var(--dsw-alias-brand-primary);
  animation: scs-spin 900ms linear infinite;
}
@keyframes scs-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) {
  .scs-spinner { animation: none; opacity: .55; }
}
.scs-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.scs-title[data-untitled="true"] { color: var(--dsw-alias-label-secondary); }
.scs-time { flex: 0 0 auto; font-size: 11px; color: var(--dsw-alias-label-secondary); }
.scs-draft {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--dsw-alias-label-caption);
}
.scs-actions { display: flex; gap: 2px; flex: 0 0 auto; opacity: 0; }
.scs-row:hover .scs-actions, .scs-row:focus-within .scs-actions { opacity: 1; }
.scs-btn {
  width: 24px;
  height: 24px;
  padding: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
}
.scs-btn:hover { background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); }
.scs-btn[data-on="true"] { color: #f5b301; }
.scs-btn:disabled { opacity: .4; cursor: default; }
.scs-empty { padding: 6px 8px 2px; font-size: 12px; color: var(--dsw-alias-label-secondary); }
`

    /** The Session center panel page. */
    function SessionCenterPage(props) {
      const { useSessions, useSessionStatus, useWorkspaces } = props
      const t = typeof props.t === 'function' ? props.t : key => key
      const list = useSessions(selectAll)
      const status = useSessionStatus(selectAll)
      const workspaces = useWorkspaces(selectAll)
      const [busyId, setBusyId] = useState(null)
      const [notice, setNotice] = useState(null)
      const draftIds = useDraftSessionIds()
      const manualUnread = useManualUnread()

      const sections = useMemo(
        () => buildSections(buildRows(list, status, workspaces, draftIds, manualUnread)),
        [list, status, workspaces, draftIds, manualUnread],
      )

      const runAction = useCallback(async (row, action, failureKey) => {
        setNotice(null)
        setBusyId(row.id)
        try {
          await action()
        } catch (error) {
          const code = error && error.rpcError ? error.rpcError.code : undefined
          setNotice(t(code === 'workspace/session-active' ? 'notice.sessionActive' : failureKey))
        } finally {
          setBusyId(null)
        }
      }, [t])

      const openRow = useCallback((row) => {
        // The Host gates model steps for an archived Session, not history reads:
        // opening one shows the conversation read-only until it is restored.
        // Only the shipped browser refuses to navigate, and that is its own
        // policy rather than an API restriction.
        const service = workspaceService()
        if (service === undefined) { setNotice(t('notice.unavailable')); return }
        setNotice(null)
        setManualUnread(row.id, false)
        service.openSession(row.id)
      }, [t])

      const toggleFavorite = useCallback((row) => {
        const service = workspaceService()
        if (service === undefined) { setNotice(t('notice.unavailable')); return }
        void runAction(
          row,
          () => (row.pinned ? service.unpinSession(row.id) : service.pinSession(row.id)),
          row.pinned ? 'notice.unfavoriteFailed' : 'notice.favoriteFailed',
        )
      }, [runAction, t])

      const toggleArchive = useCallback((row) => {
        const service = workspaceService()
        if (service === undefined) { setNotice(t('notice.unavailable')); return }
        void runAction(
          row,
          () => (row.archived ? service.unarchiveSession(row.id) : service.archiveSession(row.id)),
          row.archived ? 'notice.restoreFailed' : 'notice.archiveFailed',
        )
      }, [runAction, t])

      const renderRow = (row) => {
        const title = row.title === '' ? t('row.untitled') : row.title
        const state = row.running ? 'running' : row.waiting ? 'waiting' : row.unread ? 'unread' : ''
        return h('div', {
          key: row.id,
          className: 'scs-row',
          'data-archived': row.archived ? 'true' : 'false',
          'data-current': row.current ? 'true' : 'false',
          role: 'button',
          tabIndex: row.archived ? -1 : 0,
          title,
          onContextMenu: (event) => { openSessionMenu(row.id, title, event) },
          onClick: () => { openRow(row) },
          onKeyDown: (event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return
            event.preventDefault()
            openRow(row)
          },
        },
        row.running
          ? h('span', { className: 'scs-indicator', 'aria-hidden': 'true' },
            h(Spinner, { className: 'scs-spinner' }))
          : h('span', { className: 'scs-indicator', 'aria-hidden': 'true' },
            h('span', { className: 'scs-dot', 'data-state': state })),
        h('span', {
          className: 'scs-title',
          'data-untitled': row.title === '' ? 'true' : 'false',
        }, title),
        h('span', { className: 'scs-time' }, relativeTime(row.updatedAt, t)),
        row.hasDraft
          ? h('span', { className: 'scs-draft', title: t('row.hasDraft'), 'aria-label': t('row.hasDraft') },
            h(DraftIcon))
          : null,
        h('span', { className: 'scs-actions' },
          h('button', {
            type: 'button',
            className: 'scs-btn',
            'data-on': row.pinned ? 'true' : 'false',
            disabled: busyId === row.id,
            title: row.pinned ? t('row.unfavorite') : t('row.favorite'),
            'aria-label': row.pinned ? t('row.unfavorite') : t('row.favorite'),
            onClick: (event) => { event.stopPropagation(); toggleFavorite(row) },
          }, h(StarIcon, { filled: row.pinned })),
          h('button', {
            type: 'button',
            className: 'scs-btn',
            disabled: busyId === row.id,
            title: row.archived ? t('row.restore') : t('row.archive'),
            'aria-label': row.archived ? t('row.restore') : t('row.archive'),
            onClick: (event) => { event.stopPropagation(); toggleArchive(row) },
          }, h(ArchiveIcon, { restore: row.archived }))))
      }

      const renderSection = (key, title, rows, emptyKey) => h('section', { className: 'scs-section', key },
        h('div', { className: 'scs-section-head' },
          h('span', null, title),
          h('span', { className: 'scs-count' }, String(rows.length))),
        rows.length === 0
          ? h('div', { className: 'scs-empty' }, t(emptyKey))
          : rows.map(renderRow))

      return h('div', { className: 'scs-root' },
        h('style', null, PAGE_CSS),
        h('header', { className: 'scs-head' },
          h('h1', null, t('page.title')),
          notice === null ? null : h('div', { className: 'scs-notice', role: 'status' }, notice)),
        h('div', { className: 'scs-scroll' },
          renderSection('favorites', t('section.favorites'), sections.favorites, 'empty.favorites'),
          renderSection('running', t('section.running'), sections.running, 'empty.running'),
          renderSection('waiting', t('section.waiting'), sections.waiting, 'empty.waiting'),
          renderSection('unread', t('section.unread'), sections.unread, 'empty.unread'),
          renderSection('recent', t('section.recent'), sections.recent, 'empty.recent'),
          renderSection('archived', t('section.archived'), sections.archived, 'empty.archived')))
    }

    // ---------------------------------------------------------------- plugin

    return {
      inject: ['slots', 'layout', 'uiWorkspace', 'locale', 'shortcuts'],

      apply(ctx) {
        rootContext = ctx
        capturedWorkspace = ctx.uiWorkspace === undefined ? null : ctx.uiWorkspace

        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'session-center: dictionaries')
        const t = ctx.locale.bind(NS)

        // Panel metadata: what the shell lists, derived from live registrations
        // so a plugin mounting later still shows up.
        const panels = createStore([])
        const syncPanels = () => {
          const next = ctx.slots.entriesOfSlot('sidebar.panellist').map(({ options }) => ({
            id: options.id,
            order: typeof options.order === 'number' ? options.order : 0,
            label: resolveLabel(options.label) === undefined ? options.id : resolveLabel(options.label),
          })).sort((left, right) => left.order - right.order)
          const previous = panels.getSnapshot()
          if (previous.length === next.length && previous.every((panel, index) => {
            const candidate = next[index]
            return panel.id === candidate.id && panel.order === candidate.order && panel.label === candidate.label
          })) return
          panels.set(next)
        }
        ctx.effect(() => ctx.slots.subscribe('sidebar.panellist', syncPanels), 'session-center: panel entries')
        ctx.effect(() => ctx.locale.subscribe(syncPanels), 'session-center: panel labels')

        // In-memory panel launcher pins, shared by every Session.
        const pins = createStore({ unpinned: [] })
        const setPinned = (id, pinned) => {
          const current = pins.getSnapshot().unpinned
          if (id === FIXED_PANEL_ID || pinned !== current.includes(id)) return
          pins.set({ unpinned: pinned ? current.filter(entry => entry !== id) : [...current, id] })
        }
        const entryActions = {
          getSnapshot: () => ctx.slots.entriesOfSlot('sidebar.panellist.actions').length > 0,
          subscribe: (listener) => ctx.slots.subscribe('sidebar.panellist.actions', listener),
        }

        const injectProps = () => ({
          startSession: (workspaceId) => { ctx.uiWorkspace.startSession(workspaceId) },
          toggleSidebar: () => { ctx.layout.toggleSidebar() },
          selectPanel: (id) => { ctx.layout.selectPanel(id) },
          setPinned,
          trackEntryClick: (attributes) => {
            const analytics = ctx.get('productAnalytics')
            if (analytics !== undefined && analytics !== null) analytics.track('sidebar_menu_click', attributes)
          },
          hooks: {
            panels,
            shortcuts: ctx.shortcuts.catalog,
            entryPins: {
              getSnapshot: () => pins.getSnapshot().unpinned,
              subscribe: pins.subscribe,
            },
            entryActions,
          },
        })

        // The glyph factory that owns the `sidebar.panellist` list. Registering
        // it here (rather than relying on the shipped shell) is what lets panel
        // icons resolve at all.
        ctx.slots.inject('sidebar', function* registerSidebar() {
          yield ctx.slots.registerFactory({
            name: 'sidebar.panel.icon',
            scope: 'root',
            children: { 'sidebar.panellist': { kind: 'list', scope: 'root' } },
          }, PanelGlyph)

          yield ctx.slots.register({
            name: 'sidebar',
            locale: NS,
            children: {
              'sidebar.brand.mark': { kind: 'single', scope: 'root' },
              'sidebar.brand.name': { kind: 'single', scope: 'root' },
              'sidebar.toggle.badge': { kind: 'single', scope: 'root' },
              'sidebar.panellist.actions': { kind: 'list', scope: 'root' },
              'sidebar.workspaces': {
                kind: 'single',
                scope: 'root',
                inject: { hooks: { sectionScroller: (_standard, hookContext) => hookContext.useSectionScroller } },
              },
              'sidebar.settings': { kind: 'single', scope: 'root' },
              'sidebar.footer.action': { kind: 'list', scope: 'root' },
              'sidebar.session.action': { kind: 'hoc', scope: 'root' },
            },
            inject: injectProps,
          }, ShellRoot)
        })

        // The window-chrome seat keeps a reopen control while the column is hidden.
        ctx.slots.inject('shell.leading', () => ctx.slots.register({
          name: 'shell.leading',
          locale: NS,
          inject: injectProps,
        }, HeaderLeading))

        // This bundle's own panel row.
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_KEY,
          order: 100,
          label: () => t('panel.label'),
          locale: NS,
        }, SessionCenterIcon))

        // The page that row selects.
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_KEY,
          locale: NS,
        }, SessionCenterPage))

        // "Mark unread" joins the shipped Session menu, so it is available both
        // from this bundle's rows and from the workspace browser's own menu.
        // `contextMenus` is optional: without it the rest of the bundle works.
        // The two icon keys ride the menu's own keyed icon slot, so the item is
        // drawn like its neighbours instead of standing out as text-only.
        ctx.slots.inject('contextMenu.icon', function* registerUnreadIcons() {
          yield ctx.slots.register({ name: 'contextMenu.icon', key: UNREAD_ICON_OFF, locale: NS }, UnreadOffIcon)
          yield ctx.slots.register({ name: 'contextMenu.icon', key: UNREAD_ICON_ON, locale: NS }, UnreadOnIcon)
        })
        if (typeof ctx.inject === 'function') {
          ctx.inject(['contextMenus'], (scope) => {
            scope.effect(() => scope.contextMenus.register({
              id: 'session.unread',
              target: 'session',
              order: 350,
              resolve: (target) => {
                const marked = isManualUnread(target.sessionId)
                return [{
                  id: 'unread',
                  label: t(marked ? 'menu.markRead' : 'menu.markUnread'),
                  icon: { key: marked ? UNREAD_ICON_ON : UNREAD_ICON_OFF },
                  run: () => { setManualUnread(target.sessionId, !marked) },
                }]
              },
            }), 'session-center: mark unread menu item')
          })
        }

        syncPanels()
      },
    }
  },
})
