'use strict';
// Electron 없이 렌더러 DOM과 이벤트를 검증하기 위한 최소 DOM 흉내 객체
function createMiniDom() {
  class MiniClassList {
    constructor() { this.set = new Set(); }
    syncFrom(s) { this.set = new Set(String(s || '').split(/\s+/).filter(Boolean)); }
    add(...ns) { for (const n of ns) if (n) this.set.add(n); }
    remove(...ns) { for (const n of ns) this.set.delete(n); }
    toggle(n, f) { const on = f === undefined ? !this.set.has(n) : Boolean(f); if (on) this.set.add(n); else this.set.delete(n); return on; }
    contains(n) { return this.set.has(n); }
    toString() { return [...this.set].join(' '); }
  }
  class MiniNode {
    constructor(tag) {
      this.tagName = String(tag || 'div').toUpperCase();
      this.id = ''; this.children = []; this.parentNode = null; this.attrs = new Map();
      this.dataset = {}; this.listeners = new Map(); this.classList = new MiniClassList();
      this.disabled = false; this.checked = false; this.value = ''; this._text = ''; this.scrolledIntoView = 0;
    }
    get className() { return this.classList.toString(); }
    set className(v) { this.classList.syncFrom(v); }
    get textContent() { return this.children.length ? this.children.map((c) => c.textContent).join('') : this._text; }
    set textContent(v) { this.children = []; this._text = String(v ?? ''); }
    get childElementCount() { return this.children.length; }
    setAttribute(k, v) { if (k === 'class') this.className = v; else if (k === 'id') this.id = String(v); else this.attrs.set(k, String(v)); }
    getAttribute(k) { return k === 'class' ? this.className : k === 'id' ? this.id : (this.attrs.get(k) ?? null); }
    append(...nodes) { for (const n of nodes) this.appendChild(n); }
    appendChild(child) {
      if (!child) return child;
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this; this.children.push(child); return child;
    }
    insertBefore(child, at) { this.appendChild(child); const i = this.children.indexOf(at); if (at && i >= 0) { this.children.pop(); this.children.splice(i, 0, child); } return child; }
    focus() { doc.activeElement = this; }
    get firstChild() { return this.children[0] ?? null; }
    removeChild(child) { const i = this.children.indexOf(child); if (i >= 0) { this.children.splice(i, 1); child.parentNode = null; } return child; }
    replaceChildren(...nodes) { for (const c of this.children) c.parentNode = null; this.children = []; this._text = ''; for (const n of nodes) this.appendChild(n); }
    replaceWith(node) { const p = this.parentNode; const i = p.children.indexOf(this); p.appendChild(node); p.children.pop(); p.children[i] = node; this.parentNode = null; }
    addEventListener(type, fn) { if (!this.listeners.has(type)) this.listeners.set(type, []); this.listeners.get(type).push(fn); }
    dispatch(type, ev = {}) { const e = Object.assign({ type, target: this, currentTarget: this, preventDefault() {}, stopPropagation() {} }, ev); for (const fn of (this.listeners.get(type) || []).slice()) fn(e); return e; }
    click() { if (!this.disabled) this.dispatch('click'); }
    remove() { this.parentNode?.removeChild(this); }
    scrollIntoView() { this.scrolledIntoView += 1; }
    findAll(pred, acc = []) { for (const c of this.children) { if (pred(c)) acc.push(c); c.findAll(pred, acc); } return acc; }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    querySelectorAll(sel) { return sel.startsWith('.') ? this.findAll((n) => n.classList.contains(sel.slice(1))) : this.findAll((n) => n.tagName === sel.toUpperCase()); }
  }
  const doc = {
    createElement: (tag) => new MiniNode(tag),
    createTextNode: (t) => { const n = new MiniNode('#text'); n._text = String(t); return n; }
  };
  const ui = {
    el(tag, attrs, ...children) {
      const node = doc.createElement(tag);
      if (attrs) {
        for (const [k, v] of Object.entries(attrs)) {
          if (v === null || v === undefined || v === false) continue;
          if (k === 'className') node.className = v;
          else if (k === 'text') node.textContent = String(v);
          else if (k === 'dataset' && typeof v === 'object') Object.assign(node.dataset, v);
          else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
          else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'readOnly') node[k] = Boolean(v);
          else if (k === 'value') node.value = String(v);
          else node.setAttribute(k, v === true ? '' : String(v));
        }
      }
      for (const ch of children.flat()) {
        if (ch === null || ch === undefined || ch === false) continue;
        node.appendChild(typeof ch === 'string' || typeof ch === 'number' ? doc.createTextNode(String(ch)) : ch);
      }
      return node;
    },
    clear: (n) => n && n.replaceChildren(),
    petText: (t) => t.replace('{이름}', 'CE몽'),
    icon: (name) => ui.el('svg', { 'data-icon': name }),
    formatTime: () => '오전 9:00',
    formatShortDate: () => '12/24'
  };
  return { doc, ui };
}
module.exports = { createMiniDom };
