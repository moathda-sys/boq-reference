/* مرجع بنود BOQ
   يعمل بالكامل داخل المتصفح: مكتبة JSON + قوالب وصف + سلة في localStorage. لا خادم ولا API. */
(function () {
  'use strict';

  /* ---------- أدوات عامة ---------- */
  var MISS = '';
  var STORE_KEY = 'boq-ref-basket-v1';
  var AR_DIGITS = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9', '٫': '.', '،': '.' };

  function $(sel, root) { return (root || document).querySelector(sel); }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function normDigits(s) { return String(s).replace(/[٠-٩٫،]/g, function (c) { return AR_DIGITS[c]; }); }
  function norm(s) {
    return normDigits(String(s || ''))
      .replace(/[ً-ْٰـ]/g, '')
      .replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
      .replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
      .toLowerCase().replace(/\s+/g, ' ').trim();
  }
  function uid() { return 'i' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function isNum(v) { return v !== undefined && v !== null && /^\d+(\.\d+)?$/.test(String(v)); }

  /* ---------- المكتبة ---------- */
  var LIB = null, FAM = {}, GROUP = {};

  function prepare(lib) {
    lib.groups.forEach(function (g) { GROUP[g.id] = g; });
    lib.families.forEach(function (f) { f.groups = []; });
    var byId = {};
    lib.families.forEach(function (f) { byId[f.id] = f; });
    lib.groups.forEach(function (g) {
      g.sections.forEach(function (s) {
        s.families.forEach(function (id) {
          if (!byId[id]) throw new Error('عائلة غير معرّفة في المجموعات: ' + id);
          if (byId[id].groups.indexOf(g.id) === -1) byId[id].groups.push(g.id);
        });
      });
    });
    lib.families.forEach(function (f) {
      f.vars = f.vars.map(function (v) {
        if (!v.ref) return v;
        var base = lib.sharedVars[v.ref];
        if (!base) throw new Error('متغير مشترك غير معرّف: ' + v.ref);
        var out = Object.assign({}, base);
        Object.keys(v).forEach(function (k) { if (k !== 'ref') out[k] = v[k]; });
        out.id = v.ref; out.shared = true;
        return out;
      });
      f.varMap = {};
      f.vars.forEach(function (v) { f.varMap[v.id] = v; });
      FAM[f.id] = f;
    });
    LIB = lib;
  }

  /* ---------- الشروط ---------- */
  function cond(c, vals) {
    if (!c) return true;
    return Object.keys(c).every(function (k) {
      var exp = c[k];
      if (k === '$not') return !cond(exp, vals);
      if (k === '$any') return exp.some(function (x) { return cond(x, vals); });
      if (k === '$all') return exp.every(function (x) { return cond(x, vals); });
      if (k === '$gte') {
        var a = vals[exp[0]], b = vals[exp[1]];
        return isNum(a) && isNum(b) && Number(a) >= Number(b);
      }
      var v = vals[k];
      if (exp === '$set') return v !== undefined && v !== null && v !== '';
      if (Array.isArray(exp)) return exp.indexOf(v) !== -1;
      return v === exp;
    });
  }

  /* القيم الفعلية: تُطبّق الإظهار الشرطي والقيم الافتراضية وتلغي الخيارات المتعارضة */
  function effective(fam, raw) {
    var eff = {}, visible = {}, cleared = [];
    fam.vars.forEach(function (v) {
      if (!cond(v.showIf, eff)) return;
      visible[v.id] = true;
      var val = raw[v.id];
      if ((val === undefined || val === null || val === '') && v.default !== undefined) val = v.default;
      if (v.type === 'choice' && val !== undefined && val !== null) {
        var opt = findOpt(v, val);
        if (!opt) val = undefined;
        else if (opt.disabledIf && cond(opt.disabledIf, eff)) { cleared.push({ v: v, opt: opt }); val = undefined; }
      }
      if (v.type === 'number' && val !== undefined && val !== null && val !== '') {
        val = normDigits(val).trim();
      }
      if (val !== undefined && val !== null && val !== '') eff[v.id] = val;
    });
    return { eff: eff, visible: visible, cleared: cleared };
  }
  function findOpt(v, val) {
    for (var i = 0; i < (v.options || []).length; i++) if (v.options[i].v === val) return v.options[i];
    return null;
  }

  /* ---------- توليد الوصف ---------- */
  function generate(fam, raw) {
    var st = effective(fam, raw);
    var missing = {}, invalid = {};

    function resolve(text) {
      return String(text).replace(/\{(@?)([\w]+)\}/g, function (m, frag, id) {
        if (frag) return LIB.fragments[id] || '';
        var v = fam.varMap[id];
        if (!v || !st.visible[id]) return '';
        var val = st.eff[id];
        if (val === undefined) { missing[id] = true; return MISS; }
        if (v.type === 'choice') {
          var o = findOpt(v, val);
          return resolve(o.phrase !== undefined ? o.phrase : o.label);
        }
        if (v.type === 'number' && !isNum(val)) { invalid[id] = true; return MISS; }
        return val;
      });
    }

    fam.vars.forEach(function (v) {
      if (!st.visible[v.id]) return;
      var val = st.eff[v.id];
      if (v.required && val === undefined) missing[v.id] = true;
      if (v.type === 'number' && val !== undefined && !isNum(val)) invalid[v.id] = true;
    });

    var head = fam.head.filter(function (p) { return cond(p.when, st.eff); })
      .map(function (p) { return resolve(p.t); }).join('');

    var incs = [], incsShort = [], excs = [], covers = (fam.covers || []).slice(), measPhrase = '', unitKey = fam.unit;
    (fam.inc || []).forEach(function (p) { if (cond(p.when, st.eff)) incs.push(resolve(p.t)); });
    fam.vars.forEach(function (v) {
      if (!st.visible[v.id] || v.type !== 'choice') return;
      var val = st.eff[v.id]; if (val === undefined) return;
      var o = findOpt(v, val);
      if (o.inc) { incs.push(resolve(o.inc)); incsShort.push(resolve(o.incShort || o.inc)); }
      if (o.exc) excs.push(resolve(o.exc));
      if (o.covers) covers = covers.concat(o.covers);
      if (v.meas && o.phrase) measPhrase = resolve(o.phrase);
      if (fam.unitVar === v.id) unitKey = o.unit;
    });
    if (fam.unitVar && st.eff[fam.unitVar] === undefined) unitKey = null;
    var unit = unitKey ? LIB.units[unitKey] : null;

    var full = head +
      (incs.length ? '، ويشمل السعر ' + incs.join('، و') : '') +
      (excs.length ? '، ولا يشمل ' + excs.join('، و') + ' (تُقاس في بنود مستقلة)' : '') +
      '، ' + LIB.fragments.REF + '.' +
      (measPhrase && unit ? ' ويُقاس ' + unit.by + ' ' + measPhrase + '.' : '');
    var short = head +
      (incsShort.length ? '، شاملًا ' + incsShort.join('، و') : '') +
      (excs.length ? '، دون ' + excs.join('، و') : '') + '.';
    full += ' ' + LIB.fragments.CLOSING;
    short += ' ' + LIB.fragments.CLOSING;

    var warns = [], tips = [], errors = [];
    (fam.rules || []).forEach(function (r) {
      if (!cond(r.when, st.eff)) return;
      (r.type === 'error' ? errors : r.type === 'warn' ? warns : tips).push(r.msg);
    });
    Object.keys(invalid).forEach(function (id) { errors.push('القيمة في حقل «' + fam.varMap[id].label + '» يجب أن تكون رقمًا.'); });

    function finish(s) {
      s = s.replace(/\s+/g, ' ').replace(/\s+([،.])/g, '$1').replace(/،\s*،/g, '،').replace(/\.\./g, '.').trim();
      return { plain: s.split(MISS).join('(__)'), html: esc(s).split(MISS).join('<mark class="miss" title="بيانات ناقصة">(__)</mark>') };
    }
    var f = finish(full), sh = finish(short);
    var missList = fam.vars.filter(function (v) { return missing[v.id]; })
      .map(function (v) { return { id: v.id, label: v.label }; });

    return {
      full: f.plain, fullHtml: f.html, short: sh.plain, shortHtml: sh.html,
      unit: unit, missing: missList, missingSet: missing, warns: warns, tips: tips, errors: errors,
      cleared: st.cleared, visible: st.visible, eff: st.eff, covers: covers
    };
  }

  /* ---------- البحث ---------- */
  var INDEX = [];
  function buildIndex() {
    INDEX = [];
    LIB.families.forEach(function (f) {
      var opts = [];
      f.vars.forEach(function (v) { (v.options || []).forEach(function (o) { opts.push(o.label); }); });
      INDEX.push({
        kind: 'family', id: f.id, fam: f,
        fields: [
          { w: 6, t: norm(f.name) },
          { w: 5, t: norm(f.synonyms.join(' | ')) },
          { w: 3, t: norm(f.summary + ' ' + f.id) },
          { w: 2, t: norm(f.groups.map(function (g) { return GROUP[g].name; }).join(' ')) },
          { w: 1, t: norm(opts.join(' | ')) }
        ]
      });
    });
    LIB.presets.forEach(function (p) {
      INDEX.push({ kind: 'preset', id: p.id, preset: p, fam: FAM[p.family], fields: [{ w: 7, t: norm(p.label) }, { w: 1, t: norm(FAM[p.family].name) }] });
    });
  }
  function search(q) {
    var toks = norm(q).split(' ').filter(Boolean);
    if (!toks.length) return [];
    var res = [];
    INDEX.forEach(function (e) {
      var score = 0;
      var ok = toks.every(function (t) {
        var best = 0;
        e.fields.forEach(function (fl) {
          var i = fl.t.indexOf(t);
          if (i === -1) {
            if (t.length > 2 && t.indexOf('ال') === 0) i = fl.t.indexOf(t.slice(2));
            if (i === -1) return;
          }
          var wordStart = i === 0 || /[\s|]/.test(fl.t.charAt(i - 1)) || fl.t.substr(i - 2, 2) === 'ال';
          best = Math.max(best, fl.w + (wordStart ? 1 : 0));
        });
        score += best;
        return best > 0;
      });
      if (ok) res.push({ e: e, score: score + (e.kind === 'preset' ? 0.5 : 0) });
    });
    res.sort(function (a, b) { return b.score - a.score; });
    return res.slice(0, 9).map(function (r) { return r.e; });
  }

  /* ---------- الحالة والتخزين ---------- */
  var state = {
    view: 'home', famId: null, raw: {}, mode: 'short',
    manual: { short: null, full: null }, textEdit: false,
    editIndex: null, basket: [], storageOk: true, query: '', confirmClear: false
  };
  var lastDeleted = null;

  function loadBasket() {
    try {
      var t = '__t'; localStorage.setItem(t, '1'); localStorage.removeItem(t);
      var s = localStorage.getItem(STORE_KEY);
      state.basket = s ? JSON.parse(s).filter(function (it) { return FAM[it.famId]; }) : [];
    } catch (e) { state.storageOk = false; state.basket = []; }
  }
  function saveBasket() {
    if (!state.storageOk) return;
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state.basket)); } catch (e) { state.storageOk = false; }
  }
  function withClosing(t) {
    t = String(t).trim();
    var core = norm(LIB.fragments.CLOSING).replace(/[.،]/g, '').slice(0, 40);
    if (norm(t).replace(/[.،]/g, '').indexOf(core) !== -1) return t;
    return t + (/[.؟!]$/.test(t) ? ' ' : '. ') + LIB.fragments.CLOSING;
  }
  function itemText(it) {
    return it.manual != null ? withClosing(it.manual) : generate(FAM[it.famId], it.raw)[it.mode];
  }

  /* ---------- النسخ ---------- */
  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.top = '-1000px';
    document.body.appendChild(ta); ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }
  function copy(text, html) {
    function viaText() {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return fallbackCopy(text); });
      }
      return Promise.resolve(fallbackCopy(text));
    }
    var p;
    if (html && window.ClipboardItem && navigator.clipboard && navigator.clipboard.write) {
      try {
        p = navigator.clipboard.write([new ClipboardItem({
          'text/plain': new Blob([text], { type: 'text/plain' }),
          'text/html': new Blob([html], { type: 'text/html' })
        })]).then(function () { return true; }, viaText);
      } catch (e) { p = viaText(); }
    } else p = viaText();
    return p.then(function (ok) { if (!ok) openCopyDialog(text); return ok; });
  }
  function openCopyDialog(text) {
    var d = $('#copy-dialog');
    $('#copy-dialog-text').value = text;
    d.hidden = false;
    var ta = $('#copy-dialog-text'); ta.focus(); ta.select();
  }

  /* ---------- الإشعارات ---------- */
  var toastTimer = null;
  function toast(msg, action) {
    var t = $('#toast');
    t.innerHTML = '<span>' + esc(msg) + '</span>' + (action ? '<button type="button" class="toast-btn" data-action="' + action.act + '">' + esc(action.label) + '</button>' : '');
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, action ? 7000 : 3200);
  }

  /* ---------- التوجيه ---------- */
  function hashFor(view, famId) {
    if (view === 'basket') return '#basket';
    if (view === 'item') return '#item-' + famId.toLowerCase();
    return '';
  }
  function go(view, famId) {
    var h = hashFor(view, famId);
    if (location.hash === h || (!h && !location.hash)) route();
    else location.hash = h;
  }
  function route() {
    var h = (location.hash || '').slice(1);
    closeResults();
    if (h === 'basket') { state.view = 'basket'; }
    else if (h.indexOf('item-') === 0) {
      var id = h.slice(5).toUpperCase();
      if (!FAM[id]) { state.view = 'home'; }
      else {
        if (state.famId !== id) openFamily(id, {}, null, true);
        state.view = 'item';
      }
    } else state.view = 'home';
    state.confirmClear = false;
    render();
    window.scrollTo(0, 0);
  }
  function openFamily(id, values, editIndex, silent) {
    state.famId = id;
    state.raw = Object.assign({}, values || {});
    state.manual = { short: null, full: null };
    state.textEdit = false;
    state.editIndex = editIndex === undefined ? null : editIndex;
    if (editIndex == null) state.mode = 'short';
    if (!silent) go('item', id);
  }

  /* ---------- العرض ---------- */
  function render() {
    $('#basket-count').textContent = state.basket.length;
    $('#basket-link').setAttribute('aria-current', state.view === 'basket' ? 'page' : 'false');
    var main = $('#main');
    if (state.view === 'item') main.innerHTML = renderItem();
    else if (state.view === 'basket') main.innerHTML = renderBasket();
    else main.innerHTML = renderHome();
    document.body.setAttribute('data-view', state.view);
  }

  function renderHome() {
    var presets = LIB.presets.map(function (p) {
      return '<button type="button" class="preset" data-action="preset" data-id="' + p.id + '">' +
        '<span class="preset-label">' + esc(p.label) + '</span><span class="preset-code">' + esc(p.family) + '</span></button>';
    }).join('');
    var groups = LIB.groups.map(function (g) {
      var count = 0;
      var secs = g.sections.map(function (sec) {
        count += sec.families.length;
        return (sec.name ? '<h4 class="sub-head">' + esc(sec.name) + '</h4>' : '') +
          '<ul class="fam-list">' + sec.families.map(function (id) {
            var f = FAM[id];
            return '<li><button type="button" class="fam-btn" data-action="open" data-id="' + f.id + '">' +
              '<span class="fam-name">' + esc(f.name) + '</span>' +
              '<span class="fam-meta">' + esc(f.summary) + '</span>' +
              '<span class="fam-unit">' + esc(unitLabel(f)) + '</span></button></li>';
          }).join('') + '</ul>';
      }).join('');
      return '<section class="group" aria-labelledby="g-' + g.id + '">' +
        '<header class="group-head"><h3 id="g-' + g.id + '">' + esc(g.name) + '</h3><span class="group-count">' + count + '</span></header>' +
        secs + '</section>';
    }).join('');
    return '<div class="home">' +
      '<section class="intro"><h1>وصف البند في ثوانٍ</h1>' +
      '<p>ابحث أو اختر مجموعة، ثم انسخ الوصف.</p></section>' +
      '<section aria-labelledby="h-groups"><h2 id="h-groups" class="sec-title">مجموعات الأعمال</h2><div class="groups">' + groups + '</div></section>' +
      '</div>';
  }

  function unitLabel(f) {
    if (!f.unitVar) return LIB.units[f.unit].sym;
    var uv = f.varMap[f.unitVar], seen = [];
    uv.options.forEach(function (o) { var u = LIB.units[o.unit].sym; if (seen.indexOf(u) === -1) seen.push(u); });
    return seen.join(' / ');
  }
  function renderVar(fam, v, g) {
    if (!g.visible[v.id]) return '';
    var miss = g.missingSet[v.id];
    var val = g.eff[v.id];
    var badges = (v.scope ? '<span class="badge scope" title="هذا الاختيار يحدد ما يشمله سعر البند">يؤثر على النطاق</span>' : '') +
      (v.meas ? '<span class="badge meas">قياس</span>' : '') +
      (miss ? '<span class="badge miss-b">مطلوب</span>' : '');
    var body;
    if (v.type === 'choice') {
      body = '<div class="chips" role="radiogroup" aria-labelledby="lbl-' + v.id + '">' + v.options.map(function (o) {
        var dis = o.disabledIf && cond(o.disabledIf, g.eff);
        var on = val === o.v;
        return '<button type="button" class="chip' + (on ? ' on' : '') + '" role="radio" aria-checked="' + on + '"' +
          (dis ? ' disabled aria-disabled="true" title="' + esc(o.why || 'غير متوافق مع الاختيارات الحالية') + '"' : '') +
          ' data-action="pick" data-var="' + v.id + '" data-val="' + esc(o.v) + '">' + esc(o.label) +
          (dis ? '<small>' + esc(o.why || 'غير متوافق') + '</small>' : '') + '</button>';
      }).join('') + '</div>';
    } else {
      var rawv = state.raw[v.id] == null ? '' : state.raw[v.id];
      body = '<div class="num"><input id="in-' + v.id + '" type="text" inputmode="decimal" autocomplete="off" data-num="' + v.id + '" value="' + esc(rawv) + '" placeholder="أدخل القيمة" aria-labelledby="lbl-' + v.id + '"><span class="num-unit">' + esc(v.unitLabel || '') + '</span></div>';
    }
    return '<div class="var' + (miss ? ' is-missing' : '') + '" id="var-' + v.id + '">' +
      '<div class="var-head"><span class="var-label" id="lbl-' + v.id + '">' + esc(v.label) + '</span>' + badges + '</div>' +
      (v.help ? '<p class="var-help">' + esc(v.help) + '</p>' : '') + body + '</div>';
  }

  function previewHtml(fam, g) {
    var mode = state.mode;
    var manual = state.manual[mode];
    var textHtml = manual != null ? esc(withClosing(manual)) : (mode === 'full' ? g.fullHtml : g.shortHtml);
    var stale = manual != null && manual !== (mode === 'full' ? g.full : g.short);
    var unitTxt = g.unit ? g.unit.sym : '(__)';
    var miss = g.missing.length ?
      '<div class="note warn-note"><strong>بيانات ناقصة (' + g.missing.length + '):</strong> ' + g.missing.map(function (m) {
        return '<button type="button" class="link" data-action="focus" data-var="' + m.id + '">' + esc(m.label) + '</button>';
      }).join('، ') + '</div>' : '<div class="note ok-note">جميع الحقول المطلوبة محددة.</div>';
    var errs = g.errors.map(function (e) { return '<div class="note err-note" role="alert">' + esc(e) + '</div>'; }).join('');
    var warns = g.warns.map(function (e) { return '<div class="note warn-note">' + esc(e) + '</div>'; }).join('');
    var tips = g.tips.map(function (e) { return '<div class="note tip-note">' + esc(e) + '</div>'; }).join('');
    var blocked = g.errors.length > 0;
    var editing = state.editIndex != null;
    return '<div class="pv-top">' +
      '<div class="seg" role="tablist" aria-label="صيغة الوصف">' +
      '<button type="button" role="tab" aria-selected="' + (mode === 'short') + '" data-action="mode" data-val="short">مختصر</button>' +
      '<button type="button" role="tab" aria-selected="' + (mode === 'full') + '" data-action="mode" data-val="full">تفصيلي</button></div>' +
      (manual != null ? '<span class="badge manual">معدّل يدويًا</span>' : '') + '</div>' +
      (state.textEdit ?
        '<label class="sr-only" for="manual-text">نص الوصف</label><textarea id="manual-text" class="desc-edit" rows="8">' + esc(manual != null ? manual : (mode === 'full' ? g.full : g.short)) + '</textarea>' +
        '<div class="row-btns"><button type="button" class="btn" data-action="text-done">تم</button><button type="button" class="btn ghost" data-action="text-reset">استعادة النص المولّد</button></div>'
        : '<div class="desc" id="desc" aria-live="polite">' + textHtml + '</div>') +
      (stale && !state.textEdit ? '<div class="note tip-note">النص معدّل يدويًا، ولا تظهر فيه تغييرات الاختيارات. <button type="button" class="link" data-action="text-reset">استعادة النص المولّد</button></div>' : '') +
      '<dl class="facts"><div><dt>الوحدة المرجعية</dt><dd>' + esc(unitTxt) + '</dd></div><div><dt>العائلة</dt><dd dir="ltr">' + esc(fam.id) + ' · v' + fam.version + '</dd></div></dl>' +
      errs + miss + warns + tips +
      '<div class="actions">' +
      '<button type="button" class="btn primary" data-action="copy-current"' + (blocked ? ' disabled' : '') + '>نسخ الوصف</button>' +
      '<button type="button" class="btn" data-action="add"' + (blocked ? ' disabled' : '') + '>' + (editing ? 'حفظ التعديل في السلة' : 'أضف إلى السلة') + '</button>' +
      (state.textEdit ? '' : '<button type="button" class="btn ghost" data-action="text-edit">تحرير النص</button>') +
      '</div>' +
      (editing ? '<p class="muted small">تعدّل البند رقم ' + (state.editIndex + 1) + ' من السلة. <button type="button" class="link" data-action="cancel-edit">إلغاء التعديل</button></p>' : '');
  }

  function renderItem() {
    var fam = FAM[state.famId];
    var g = generate(fam, state.raw);
    var grp = fam.groups.map(function (id) { return GROUP[id].name; }).join('، ');
    return '<div class="item">' +
      '<nav class="crumbs" aria-label="المسار"><button type="button" class="link" data-action="home">الرئيسية</button><span aria-hidden="true">‹</span><span>' + esc(grp) + '</span><span aria-hidden="true">‹</span><strong>' + esc(fam.name) + '</strong></nav>' +
      '<div class="item-head"><h1>' + esc(fam.name) + '</h1><span class="level">المستوى ' + esc(fam.level) + '</span>' +
      '<button type="button" class="link small" data-action="reset">مسح الاختيارات</button></div>' +
      '<div class="item-grid">' +
      '<section class="vars" aria-label="التفاصيل الفنية">' + fam.vars.map(function (v) { return renderVar(fam, v, g); }).join('') + '</section>' +
      '<aside class="preview" id="preview" aria-label="الوصف الناتج"><h2 class="sec-title">الوصف الناتج</h2><div id="pv-body">' + previewHtml(fam, g) + '</div></aside>' +
      '</div>' +
      '<div class="mobile-bar"><button type="button" class="btn primary" data-action="copy-current"' + (g.errors.length ? ' disabled' : '') + '>نسخ</button><button type="button" class="btn" data-action="add"' + (g.errors.length ? ' disabled' : '') + '>' + (state.editIndex != null ? 'حفظ في السلة' : 'أضف للسلة') + '</button><a class="btn ghost" href="#preview">الوصف</a></div>' +
      '</div>';
  }

  function basketConflicts(gens) {
    var out = [];
    (LIB.basketRules || []).forEach(function (r) {
      var ded = [], other = [];
      state.basket.forEach(function (it, i) {
        var f = FAM[it.famId];
        if (f.dedicated === r.token) ded.push(i + 1);
        else if (gens[i].covers.indexOf(r.token) !== -1) other.push(i + 1);
      });
      if (ded.length && other.length) out.push(r.msg + ' (البند المستقل: ' + ded.join('، ') + ' — بنود تشمل النقل: ' + other.join('، ') + ')');
    });
    return out;
  }

  function renderBasket() {
    var items = state.basket;
    if (!items.length) {
      return '<div class="basket empty"><h1>سلة البنود فارغة</h1><p>اختر بندًا وحدّد تفاصيله، ثم اضغط «أضف إلى السلة».</p><button type="button" class="btn primary" data-action="home">تصفّح البنود</button>' +
        (state.storageOk ? '' : '<p class="note warn-note">التخزين المحلي غير متاح في هذا المتصفح؛ ستُفقد السلة عند إغلاق الصفحة.</p>') + '</div>';
    }
    var gens = items.map(function (it) { return generate(FAM[it.famId], it.raw); });
    var conflicts = basketConflicts(gens);
    var rows = items.map(function (it, i) {
      var f = FAM[it.famId];
      var g = gens[i];
      var text = itemText(it);
      var newer = it.famVersion < f.version;
      var hasMiss = text.indexOf('(__)') !== -1;
      return '<li class="b-item" data-i="' + i + '">' +
        '<div class="b-num">' + (i + 1) + '</div>' +
        '<div class="b-body">' +
        '<div class="b-meta"><span>' + esc(f.name) + '</span><span class="unit-pill">' + esc(g.unit ? g.unit.sym : '(__)') + '</span>' +
        '<span class="muted">' + (it.mode === 'full' ? 'تفصيلي' : 'مختصر') + '</span>' +
        (it.manual != null ? '<span class="badge manual">معدّل يدويًا</span>' : '') +
        (hasMiss ? '<span class="badge miss-b">بيانات ناقصة</span>' : '') +
        (newer ? '<span class="badge scope">يوجد إصدار أحدث</span>' : '') + '</div>' +
        (state.textEditBasket === it.uid ?
          '<label class="sr-only" for="bt-' + it.uid + '">نص البند</label><textarea id="bt-' + it.uid + '" class="desc-edit" rows="5">' + esc(text) + '</textarea>' +
          '<div class="row-btns"><button type="button" class="btn" data-action="b-text-save" data-i="' + i + '">حفظ النص</button><button type="button" class="btn ghost" data-action="b-text-cancel">إلغاء</button>' +
          (it.manual != null ? '<button type="button" class="btn ghost" data-action="b-text-reset" data-i="' + i + '">استعادة النص المولّد</button>' : '') + '</div>'
          : '<p class="b-text">' + esc(text).split('(__)').join('<mark class="miss">(__)</mark>') + '</p>') +
        '</div>' +
        '<div class="b-actions">' +
        '<button type="button" class="icon-btn" data-action="up" data-i="' + i + '" aria-label="تحريك البند ' + (i + 1) + ' لأعلى"' + (i === 0 ? ' disabled' : '') + '>▲</button>' +
        '<button type="button" class="icon-btn" data-action="down" data-i="' + i + '" aria-label="تحريك البند ' + (i + 1) + ' لأسفل"' + (i === items.length - 1 ? ' disabled' : '') + '>▼</button>' +
        '<button type="button" class="btn small" data-action="b-copy" data-i="' + i + '">نسخ</button>' +
        '<button type="button" class="btn small" data-action="b-edit" data-i="' + i + '">تعديل الاختيارات</button>' +
        '<button type="button" class="btn small" data-action="b-text" data-i="' + i + '">تحرير النص</button>' +
        '<button type="button" class="btn small danger" data-action="b-del" data-i="' + i + '">حذف</button>' +
        '</div></li>';
    }).join('');
    return '<div class="basket">' +
      '<div class="b-head"><h1>سلة البنود <span class="muted">(' + items.length + ')</span></h1>' +
      '<div class="b-tools">' +
      '<button type="button" class="btn primary" data-action="copy-table">نسخ كجدول إلى Excel</button>' +
      '<button type="button" class="btn" data-action="copy-all">نسخ الكل كنص</button>' +
      (state.confirmClear ?
        '<span class="confirm">تفريغ السلة؟ <button type="button" class="btn small danger" data-action="clear-yes">نعم، فرّغها</button><button type="button" class="btn small ghost" data-action="clear-no">لا</button></span>'
        : '<button type="button" class="btn ghost" data-action="clear">تفريغ السلة</button>') +
      '</div></div>' +
      '<p class="muted small">الجدول المنسوخ يحتوي ثلاثة أعمدة: م، وصف البند، الوحدة المرجعية. الصقه في أي خلية بملف Excel. لا كميات ولا أسعار.</p>' +
      (state.storageOk ? '' : '<p class="note warn-note">التخزين المحلي غير متاح؛ ستُفقد السلة عند إغلاق الصفحة.</p>') +
      conflicts.map(function (c) { return '<div class="note warn-note">' + esc(c) + '</div>'; }).join('') +
      '<ol class="b-list">' + rows + '</ol></div>';
  }

  /* تحديث المعاينة فقط (لحقول الأرقام حتى لا يضيع المؤشر) */
  function refreshPreview() {
    var fam = FAM[state.famId];
    var g = generate(fam, state.raw);
    $('#pv-body').innerHTML = previewHtml(fam, g);
    fam.vars.forEach(function (v) {
      var el = document.getElementById('var-' + v.id);
      if (!el) return;
      el.classList.toggle('is-missing', !!g.missingSet[v.id]);
      var b = el.querySelector('.miss-b');
      if (g.missingSet[v.id] && !b) el.querySelector('.var-head').insertAdjacentHTML('beforeend', '<span class="badge miss-b">مطلوب</span>');
      if (!g.missingSet[v.id] && b) b.remove();
    });
    document.querySelectorAll('.mobile-bar .btn[data-action]').forEach(function (b) { b.disabled = g.errors.length > 0; });
  }

  /* ---------- نتائج البحث ---------- */
  function renderResults() {
    var box = $('#results');
    var q = state.query;
    if (!q.trim()) { closeResults(); return; }
    var res = search(q);
    if (!res.length) {
      box.innerHTML = '<p class="r-empty">لا توجد نتيجة لـ «' + esc(q) + '». جرّب مرادفًا آخر، أو تصفّح المجموعات.</p>';
    } else {
      box.innerHTML = '<ul role="listbox" aria-label="نتائج البحث">' + res.map(function (e, i) {
        var f = e.fam;
        var label = e.kind === 'preset' ? e.preset.label : f.name;
        var sub = e.kind === 'preset' ? 'قالب جاهز · ' + f.name : f.summary;
        return '<li role="option" aria-selected="' + (i === 0) + '"><button type="button" class="r-item" data-action="' + (e.kind === 'preset' ? 'preset' : 'open') + '" data-id="' + e.id + '">' +
          '<span class="r-label">' + esc(label) + '</span><span class="r-sub">' + esc(sub) + '</span>' +
          '<span class="r-group">' + esc(GROUP[f.groups[0]].name) + '</span></button></li>';
      }).join('') + '</ul>';
    }
    box.hidden = false;
  }
  function closeResults() { var b = $('#results'); if (b) b.hidden = true; }

  /* ---------- الأحداث ---------- */
  function currentText() {
    var fam = FAM[state.famId];
    var g = generate(fam, state.raw);
    var m = state.manual[state.mode];
    if (state.textEdit) { var ta = $('#manual-text'); if (ta) m = ta.value; }
    return { g: g, text: m != null ? withClosing(m) : g[state.mode] };
  }
  function tableData() {
    var rows = state.basket.map(function (it, i) {
      var g = generate(FAM[it.famId], it.raw);
      return [String(i + 1), itemText(it).replace(/[\t\r\n]+/g, ' ').trim(), g.unit ? g.unit.sym : ''];
    });
    var head = ['م', 'وصف البند', 'الوحدة'];
    var tsv = [head].concat(rows).map(function (r) { return r.join('\t'); }).join('\r\n');
    var html = '<table dir="rtl" style="border-collapse:collapse;font-family:Arial,sans-serif">' +
      '<tr>' + head.map(function (h) { return '<th style="border:1px solid #999;padding:4px;background:#e8eef0">' + esc(h) + '</th>'; }).join('') + '</tr>' +
      rows.map(function (r) {
        return '<tr>' + r.map(function (c, j) { return '<td style="border:1px solid #999;padding:4px;vertical-align:top' + (j === 1 ? ';white-space:normal;width:480px' : ';text-align:center') + '">' + esc(c) + '</td>'; }).join('') + '</tr>';
      }).join('') + '</table>';
    return { tsv: tsv, html: html };
  }

  function onClick(ev) {
    var b = ev.target.closest('[data-action]');
    if (!b || b.disabled) return;
    var a = b.getAttribute('data-action');
    var i = b.hasAttribute('data-i') ? Number(b.getAttribute('data-i')) : null;
    var fam = state.famId ? FAM[state.famId] : null;

    switch (a) {
      case 'home': state.editIndex = null; go('home'); break;
      case 'open':
        $('#q').value = ''; state.query = '';
        openFamily(b.getAttribute('data-id'), {}, null); break;
      case 'preset': {
        var p = LIB.presets.filter(function (x) { return x.id === b.getAttribute('data-id'); })[0];
        $('#q').value = ''; state.query = '';
        openFamily(p.family, p.values, null); break;
      }
      case 'pick': {
        var vid = b.getAttribute('data-var'), val = b.getAttribute('data-val');
        var before = generate(fam, state.raw);
        state.raw[vid] = val;
        var after = generate(fam, state.raw);
        var newly = after.cleared.filter(function (c) { return !before.cleared.some(function (x) { return x.v.id === c.v.id; }); });
        newly.forEach(function (c) { state.raw[c.v.id] = undefined; toast('أُلغي اختيار «' + c.opt.label + '» لأنه لا يتوافق مع الاختيار الجديد.'); });
        var sy = window.scrollY;
        render();
        window.scrollTo(0, sy);
        var again = document.querySelector('[data-action="pick"][data-var="' + vid + '"][data-val="' + CSS.escape(val) + '"]');
        if (again) again.focus({ preventScroll: true });
        break;
      }
      case 'mode':
        if (state.textEdit) { var ta0 = $('#manual-text'); if (ta0) commitManual(ta0.value); state.textEdit = false; }
        state.mode = b.getAttribute('data-val'); refreshPreview(); break;
      case 'focus': {
        var el = document.getElementById('var-' + b.getAttribute('data-var'));
        if (el) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); var f1 = el.querySelector('input, button:not([disabled])'); if (f1) f1.focus({ preventScroll: true }); }
        break;
      }
      case 'reset':
        state.raw = {}; state.manual = { short: null, full: null }; state.textEdit = false; render(); toast('مُسحت الاختيارات.'); break;
      case 'text-edit': state.textEdit = true; refreshPreview(); var t = $('#manual-text'); if (t) t.focus(); break;
      case 'text-done': { var ta1 = $('#manual-text'); commitManual(ta1 ? ta1.value : null); state.textEdit = false; refreshPreview(); break; }
      case 'text-reset': state.manual[state.mode] = null; state.textEdit = false; refreshPreview(); toast('أُعيد النص المولّد من الاختيارات.'); break;
      case 'copy-current': {
        var ct = currentText();
        copy(ct.text).then(function (ok) {
          if (ok) toast(ct.text.indexOf('(__)') !== -1 ? 'نُسخ الوصف — يحتوي على بيانات ناقصة (__).' : 'نُسخ الوصف.');
        });
        break;
      }
      case 'add': {
        if (state.textEdit) { var ta2 = $('#manual-text'); commitManual(ta2 ? ta2.value : null); state.textEdit = false; }
        var g = generate(fam, state.raw);
        var item = {
          uid: state.editIndex != null ? state.basket[state.editIndex].uid : uid(),
          famId: fam.id, famVersion: fam.version, raw: cleanRaw(fam, state.raw), mode: state.mode,
          gen: { short: g.short, full: g.full }, manual: state.manual[state.mode]
        };
        if (state.editIndex != null) {
          state.basket[state.editIndex] = item; saveBasket();
          var n = state.editIndex + 1;
          state.editIndex = null;
          toast('حُفظ تعديل البند ' + n + ' في السلة.');
          go('basket');
        } else {
          state.basket.push(item); saveBasket(); render();
          toast('أُضيف إلى السلة (' + state.basket.length + ' بنود).', { act: 'goto-basket', label: 'عرض السلة' });
        }
        break;
      }
      case 'cancel-edit': state.editIndex = null; go('basket'); break;
      case 'goto-basket': $('#toast').hidden = true; go('basket'); break;
      case 'up': case 'down': {
        var j = a === 'up' ? i - 1 : i + 1;
        var tmp = state.basket[i]; state.basket[i] = state.basket[j]; state.basket[j] = tmp;
        saveBasket(); render();
        var mv = document.querySelector('[data-action="' + a + '"][data-i="' + j + '"]');
        if (mv && !mv.disabled) mv.focus(); else { var alt = document.querySelector('.b-item[data-i="' + j + '"] .icon-btn:not([disabled])'); if (alt) alt.focus(); }
        break;
      }
      case 'b-copy': copy(itemText(state.basket[i])).then(function (ok) { if (ok) toast('نُسخ البند ' + (i + 1) + '.'); }); break;
      case 'b-edit': {
        var it = state.basket[i];
        openFamily(it.famId, it.raw, i, true);
        state.mode = it.mode;
        state.manual[it.mode] = it.manual;
        go('item', it.famId);
        break;
      }
      case 'b-text': state.textEditBasket = state.basket[i].uid; render(); var bt = document.getElementById('bt-' + state.basket[i].uid); if (bt) bt.focus(); break;
      case 'b-text-save': {
        var ta3 = document.getElementById('bt-' + state.basket[i].uid);
        var it2 = state.basket[i];
        var v2 = ta3.value.trim();
        it2.manual = v2 && v2 !== generate(FAM[it2.famId], it2.raw)[it2.mode] ? v2 : null;
        state.textEditBasket = null; saveBasket(); render(); toast('حُفظ نص البند ' + (i + 1) + '.'); break;
      }
      case 'b-text-cancel': state.textEditBasket = null; render(); break;
      case 'b-text-reset': state.basket[i].manual = null; state.textEditBasket = null; saveBasket(); render(); toast('أُعيد النص المولّد.'); break;
      case 'b-del': {
        lastDeleted = { item: state.basket[i], index: i };
        state.basket.splice(i, 1); saveBasket(); render();
        toast('حُذف البند ' + (i + 1) + '.', { act: 'undo', label: 'تراجع' });
        break;
      }
      case 'undo':
        if (lastDeleted) { state.basket.splice(lastDeleted.index, 0, lastDeleted.item); lastDeleted = null; saveBasket(); render(); toast('أُعيد البند.'); }
        break;
      case 'copy-table': {
        var td = tableData();
        copy(td.tsv, td.html).then(function (ok) { if (ok) toast('نُسخ الجدول (' + state.basket.length + ' بنود). الصقه في Excel.'); });
        break;
      }
      case 'copy-all': {
        var all = state.basket.map(function (x, k) { return (k + 1) + '. ' + itemText(x) + ' — الوحدة: ' + (generate(FAM[x.famId], x.raw).unit || { sym: '(__)' }).sym; }).join('\n\n');
        copy(all).then(function (ok) { if (ok) toast('نُسخت جميع البنود كنص.'); });
        break;
      }
      case 'clear': state.confirmClear = true; render(); break;
      case 'clear-no': state.confirmClear = false; render(); break;
      case 'clear-yes': state.basket = []; state.confirmClear = false; saveBasket(); render(); toast('فُرّغت السلة.'); break;
      case 'close-copy': $('#copy-dialog').hidden = true; break;
    }
  }
  function commitManual(v) {
    if (v == null) return;
    var g = generate(FAM[state.famId], state.raw);
    v = v.trim();
    state.manual[state.mode] = v && v !== g[state.mode] ? v : null;
  }
  function cleanRaw(fam, raw) {
    var out = {};
    Object.keys(raw).forEach(function (k) { if (raw[k] !== undefined && raw[k] !== '' && fam.varMap[k]) out[k] = raw[k]; });
    return out;
  }

  function onInput(ev) {
    var t = ev.target;
    if (t.id === 'q') { state.query = t.value; renderResults(); return; }
    if (t.hasAttribute && t.hasAttribute('data-num')) {
      state.raw[t.getAttribute('data-num')] = t.value;
      refreshPreview();
    }
  }
  function onKey(ev) {
    if (ev.target.id === 'q') {
      if (ev.key === 'Enter') { var first = $('#results .r-item'); if (first) first.click(); ev.preventDefault(); }
      if (ev.key === 'Escape') { ev.target.value = ''; state.query = ''; closeResults(); }
      if (ev.key === 'ArrowDown') { var f = $('#results .r-item'); if (f) { f.focus(); ev.preventDefault(); } }
      return;
    }
    if (ev.target.closest && ev.target.closest('#results') && (ev.key === 'ArrowDown' || ev.key === 'ArrowUp')) {
      var items = Array.prototype.slice.call(document.querySelectorAll('#results .r-item'));
      var k = items.indexOf(ev.target) + (ev.key === 'ArrowDown' ? 1 : -1);
      if (k < 0) $('#q').focus(); else if (items[k]) items[k].focus();
      ev.preventDefault(); return;
    }
    if (ev.key === 'Escape') { closeResults(); var d = $('#copy-dialog'); if (!d.hidden) d.hidden = true; }
    if (ev.key === '/' && !/input|textarea/i.test(ev.target.tagName)) { ev.preventDefault(); $('#q').focus(); }
  }

  /* ---------- التشغيل ---------- */
  function start(lib) {
    prepare(lib);
    buildIndex();
    loadBasket();
    document.addEventListener('click', function (ev) {
      if (!ev.target.closest('#results') && ev.target.id !== 'q') closeResults();
      onClick(ev);
    });
    document.addEventListener('input', onInput);
    document.addEventListener('keydown', onKey);
    $('#q').addEventListener('focus', function () { if (state.query.trim()) renderResults(); });
    $('#search-form').addEventListener('submit', function (e) { e.preventDefault(); });
    window.addEventListener('hashchange', route);
    route();
  }

  window.BOQ = { generate: function (id, raw) { return generate(FAM[id], raw); }, search: search, families: function () { return LIB.families; }, _state: state };

  var inline = document.getElementById('library-data');
  if (inline) {
    try { start(JSON.parse(inline.textContent)); }
    catch (e) { document.getElementById('main').innerHTML = '<p class="note err-note">تعذّر تحميل المكتبة: ' + esc(e.message) + '</p>'; }
  } else {
    fetch('data/library.json').then(function (r) { return r.json(); }).then(start).catch(function (e) {
      document.getElementById('main').innerHTML = '<p class="note err-note">تعذّر تحميل ملف المكتبة data/library.json. افتح الموقع عبر خادم أو GitHub Pages، لا بالنقر المزدوج على الملف. (' + esc(e.message) + ')</p>';
    });
  }
})();
