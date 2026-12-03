(function () {
  'use strict';

  const CONFIG = window.NHLH27_CONFIG || {};
  const ORG = window.NHLH27_ORG;

  const STORAGE_KEYS = {
    API_URL: 'nhlh27_api_url',
    PIN_SESSION: 'nhlh27_hr_pin',
    MODE_SESSION: 'nhlh27_mode',
  };

  const ROLE_KEYS = {
    CBNV: 'Cán bộ, nhân viên Công ty',
    CTV: 'Cộng tác viên thường xuyên của Công ty',
    THUVIEC: 'Nhân viên đang trong thời gian thử việc',
    HUUTRI: 'Cán bộ hưu trí Công ty',
  };

  const SEATS_PER_TABLE = Number(CONFIG.SEATS_PER_TABLE) || 10;
  const PAGE_SIZE = 30;

  const state = {
    mode: null,
    pin: '',
    apiUrl: '',
    refreshMinutes: Number(CONFIG.AUTO_REFRESH_MINUTES) || 5,
    rawPayload: null,
    enrichedRecords: [],
    activeDivision: 'ALL',
    filters: {
      search: '',
      department: '',
      role: '',
      menu: '',
      status: 'active',
    },
    sort: {
      key: 'timestamp',
      dir: 'desc',
    },
    page: 1,
    refreshTimerId: null,
    toastTimerId: null,
  };

  const $ = function (id) { return document.getElementById(id); };

  // ==================== HELPERS ====================
  function normalizeVi(str) {
    return String(str || '')
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function escapeXml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  function escapeCsv(val) {
    const s = String(val == null ? '' : val);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function formatDateTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    return new Intl.DateTimeFormat('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(d);
  }

  function formatPercent(part, total) {
    if (!total) return '0%';
    return (Math.round((part / total) * 1000) / 10) + '%';
  }

  function showToast(msg) {
    const el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('is-visible');
    clearTimeout(state.toastTimerId);
    state.toastTimerId = setTimeout(function () {
      el.classList.remove('is-visible');
    }, 3000);
  }

  function getDeadlineText() {
    if (!CONFIG.DEADLINE_ISO) return CONFIG.DEADLINE_TEXT || '';
    const diffMs = new Date(CONFIG.DEADLINE_ISO).getTime() - Date.now();
    if (diffMs <= 0) return 'Hết hạn đăng ký (10/12/2026)';
    const days = Math.floor(diffMs / 86400000);
    const hours = Math.floor((diffMs % 86400000) / 3600000);
    return days >= 1
      ? 'Còn ' + days + ' ngày ' + hours + ' giờ · Hạn 10/12/2026'
      : 'Còn ' + hours + ' giờ · Hạn 10/12/2026';
  }

  // ==================== DIALOG LIGHT-DISMISS FALLBACK ====================
  function initDialogFallbacks() {
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      const outside = function (e, dialog) {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      document.querySelectorAll('dialog[closedby="any"]').forEach(function (dialog) {
        let pressedOutside = false;
        dialog.addEventListener('pointerdown', function (e) { pressedOutside = outside(e, dialog); });
        dialog.addEventListener('pointerup', function (e) { if (pressedOutside && outside(e, dialog)) dialog.close(); });
      });
    }

    document.querySelectorAll('[data-close-dialog]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const dlg = $(btn.getAttribute('data-close-dialog'));
        if (dlg && dlg.open) dlg.close();
      });
    });

    document.querySelectorAll('dialog').forEach(function (dlg) {
      dlg.addEventListener('close', function () { dlg.returnValue = ''; });
    });
  }

  // ==================== DATA ENRICHMENT & DEDUPE ====================
  function isHrExcluded(hrStatus) {
    const norm = normalizeVi(hrStatus);
    return Boolean(norm && /(huy|trung|bo qua|xoa|khong tham gia|cancel|exclude|skip|invalid|dup)/.test(norm));
  }

  function enrichRecords(rawRecords) {
    const list = (rawRecords || []).map(function (rec, idx) {
      const fullName = String(rec.fullName || '').trim();
      const department = String(rec.department || '').trim();
      const role = String(rec.role || '').trim();
      const menu = String(rec.menu || '').trim();
      const hrStatus = String(rec.hrStatus || '').trim();
      const hrNote = String(rec.hrNote || '').trim();
      const tsMs = rec.timestamp ? new Date(rec.timestamp).getTime() : 0;
      const div = ORG.getDivisionForDepartment(department);

      return {
        rowNumber: rec.rowNumber || idx + 2,
        timestamp: rec.timestamp || '',
        tsMs: isNaN(tsMs) ? 0 : tsMs,
        fullName: fullName,
        normName: normalizeVi(fullName),
        role: role,
        department: department,
        normDept: normalizeVi(department),
        divisionId: div.id,
        divisionName: div.name,
        divisionShort: div.shortName,
        menu: menu,
        hrStatus: hrStatus,
        hrNote: hrNote,
        isExcluded: isHrExcluded(hrStatus),
        isSuperseded: false,
        dupType: 'none',
        dupNote: '',
      };
    });

    const nonExcluded = list.filter(function (r) { return !r.isExcluded && r.normName; });

    const sameDeptGroups = new Map();
    nonExcluded.forEach(function (r) {
      const key = r.normName + '||' + r.normDept;
      if (!sameDeptGroups.has(key)) sameDeptGroups.set(key, []);
      sameDeptGroups.get(key).push(r);
    });

    sameDeptGroups.forEach(function (group) {
      if (group.length <= 1) return;
      group.sort(function (a, b) { return (a.tsMs - b.tsMs) || (a.rowNumber - b.rowNumber); });
      const latest = group[group.length - 1];
      latest.dupType = 'same-dept-latest';
      latest.dupNote = 'Nộp ' + group.length + ' lần (giữ bản mới nhất)';

      for (let i = 0; i < group.length - 1; i++) {
        group[i].isSuperseded = true;
        group[i].dupType = 'same-dept-older';
        group[i].dupNote = 'Trùng cũ dòng #' + latest.rowNumber + (group[i].menu !== latest.menu ? ' (đổi sang ' + latest.menu + ')' : '');
      }
    });

    const byName = new Map();
    nonExcluded.forEach(function (r) {
      if (r.isSuperseded) return;
      if (!byName.has(r.normName)) byName.set(r.normName, []);
      byName.get(r.normName).push(r);
    });

    byName.forEach(function (group) {
      const distinctDepts = new Set(group.map(function (r) { return r.normDept; }));
      if (distinctDepts.size <= 1) return;
      group.forEach(function (r) {
        if (r.dupType === 'none') {
          r.dupType = 'cross-dept';
          r.dupNote = 'Trùng tên ở ' + distinctDepts.size + ' bộ phận';
        }
      });
    });

    return list;
  }

  function isRecordValid(r) {
    return !r.isExcluded && !r.isSuperseded;
  }

  function getValidRecords() {
    return state.enrichedRecords.filter(isRecordValid);
  }

  function getDepartmentStats(validRecords) {
    const map = new Map();

    ORG.ALL_DEPARTMENTS.forEach(function (dept) {
      const div = ORG.getDivisionForDepartment(dept);
      map.set(dept, {
        department: dept,
        divisionId: div.id,
        divisionName: div.name,
        divisionShort: div.shortName,
        total: 0,
        savory: 0,
        veg: 0,
        cbnv: 0,
        ctv: 0,
        thuviec: 0,
        huutri: 0,
        isOfficial: true,
      });
    });

    validRecords.forEach(function (r) {
      const dept = r.department || '(Chưa chọn)';
      if (!map.has(dept)) {
        const div = ORG.getDivisionForDepartment(dept);
        map.set(dept, {
          department: dept,
          divisionId: div.id,
          divisionName: div.name,
          divisionShort: div.shortName,
          total: 0,
          savory: 0,
          veg: 0,
          cbnv: 0,
          ctv: 0,
          thuviec: 0,
          huutri: 0,
          isOfficial: false,
        });
      }
      const stat = map.get(dept);
      stat.total += 1;
      if (r.menu === 'Ăn mặn') stat.savory += 1;
      else if (r.menu === 'Ăn chay') stat.veg += 1;

      if (r.role === ROLE_KEYS.CBNV) stat.cbnv += 1;
      else if (r.role === ROLE_KEYS.CTV) stat.ctv += 1;
      else if (r.role === ROLE_KEYS.THUVIEC) stat.thuviec += 1;
      else if (r.role === ROLE_KEYS.HUUTRI) stat.huutri += 1;
    });

    return Array.from(map.values());
  }

  // ==================== API & AUTH ====================
  function updateAutoRefreshTimer() {
    clearInterval(state.refreshTimerId);
    state.refreshTimerId = null;
    if (state.mode === 'live' && state.refreshMinutes > 0 && state.pin && state.apiUrl) {
      state.refreshTimerId = setInterval(function () {
        fetchLiveData(state.apiUrl, state.pin, true);
      }, state.refreshMinutes * 60 * 1000);
    }
  }

  async function fetchLiveData(apiUrl, pin, silent) {
    const cleanUrl = String(apiUrl || '').trim();
    const cleanPin = String(pin || '').trim();
    if (!cleanUrl) throw new Error('Chưa cấu hình Apps Script Web App URL.');
    if (!cleanPin) throw new Error('Vui lòng nhập mã PIN truy cập.');

    let res;
    try {
      res = await fetch(cleanUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'dashboard', pin: cleanPin }),
        redirect: 'follow',
      });
    } catch (netErr) {
      throw new Error(
        'Không kết nối được tới Google Apps Script (CORS/401). ' +
        'Hãy kiểm tra Deploy > Manage deployments > "Execute as: Me" và "Who has access: Anyone".'
      );
    }

    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch (e) {
      if (text.indexOf('accounts.google.com') !== -1 || text.indexOf('<!DOCTYPE html') !== -1) {
        throw new Error('Apps Script chưa bật quyền "Anyone" trong Deploy > Manage deployments.');
      }
      throw new Error('Phản hồi từ Apps Script không hợp lệ (HTTP ' + res.status + ').');
    }

    if (!json.ok) throw new Error(json.message || 'Mã PIN không chính xác.');

    state.mode = 'live';
    state.apiUrl = cleanUrl;
    state.pin = cleanPin;
    localStorage.setItem(STORAGE_KEYS.API_URL, cleanUrl);
    sessionStorage.setItem(STORAGE_KEYS.PIN_SESSION, cleanPin);
    sessionStorage.setItem(STORAGE_KEYS.MODE_SESSION, 'live');

    applyPayload(json);
    updateAutoRefreshTimer();
    if (!silent) showToast('Đã đồng bộ ' + (json.records ? json.records.length : 0) + ' lượt đăng ký.');
  }

  function enterDemoMode() {
    state.mode = 'demo';
    state.pin = '';
    sessionStorage.setItem(STORAGE_KEYS.MODE_SESSION, 'demo');
    sessionStorage.removeItem(STORAGE_KEYS.PIN_SESSION);
    clearInterval(state.refreshTimerId);

    applyPayload(ORG.generateDemoPayload());
    showToast('Đang xem dữ liệu mẫu.');
  }

  function applyPayload(payload) {
    state.rawPayload = payload;
    state.enrichedRecords = enrichRecords(payload.records || []);
    state.page = 1;

    $('auth-screen').classList.add('hidden');
    $('dashboard-screen').classList.remove('hidden');

    populateFilterDropdowns();
    renderAll();
  }

  function lockDashboard() {
    clearInterval(state.refreshTimerId);
    state.mode = null;
    state.pin = '';
    state.rawPayload = null;
    state.enrichedRecords = [];
    sessionStorage.removeItem(STORAGE_KEYS.PIN_SESSION);
    sessionStorage.removeItem(STORAGE_KEYS.MODE_SESSION);

    $('dashboard-screen').classList.add('hidden');
    $('auth-screen').classList.remove('hidden');
    $('pin-input').value = '';
    $('auth-error').classList.add('hidden');
    $('pin-input').focus();
  }

  // ==================== FILTER DROPDOWNS ====================
  function populateFilterDropdowns() {
    const deptSel = $('filter-dept');
    const roleSel = $('filter-role');
    const prevDept = state.filters.department;
    const prevRole = state.filters.role;

    const officialSet = new Set(ORG.ALL_DEPARTMENTS);
    const extraDepts = Array.from(new Set(
      state.enrichedRecords.map(function (r) { return r.department; }).filter(function (d) { return d && !officialSet.has(d); })
    ));

    let deptHtml = '<option value="">Tất cả Bộ phận (' + (ORG.ALL_DEPARTMENTS.length + extraDepts.length) + ')</option>';
    ORG.DIVISIONS.forEach(function (div) {
      deptHtml += '<optgroup label="' + escapeHtml(div.name) + '">';
      div.departments.forEach(function (name) {
        deptHtml += '<option value="' + escapeHtml(name) + '">' + escapeHtml(name) + '</option>';
      });
      deptHtml += '</optgroup>';
    });
    if (extraDepts.length) {
      deptHtml += '<optgroup label="Đơn vị khác">';
      extraDepts.forEach(function (name) {
        deptHtml += '<option value="' + escapeHtml(name) + '">' + escapeHtml(name) + '</option>';
      });
      deptHtml += '</optgroup>';
    }
    deptSel.innerHTML = deptHtml;

    const allRoles = Array.from(new Set(
      ORG.ROLES.map(function (r) { return r.value; }).concat(state.enrichedRecords.map(function (r) { return r.role; }).filter(Boolean))
    ));
    roleSel.innerHTML = '<option value="">Tất cả Thành phần</option>' +
      allRoles.map(function (name) {
        return '<option value="' + escapeHtml(name) + '">' + escapeHtml(name) + '</option>';
      }).join('');

    deptSel.value = prevDept;
    roleSel.value = prevRole;
  }

  // ==================== RENDERING ====================
  function renderAll() {
    const valid = getValidRecords();
    const deptStats = getDepartmentStats(valid);

    renderHeader();
    renderSummaryStrip(valid, deptStats);
    renderDivisionFilters(deptStats);
    renderPlot1Departments(valid, deptStats);
    renderPlot2Roles(valid);
    renderPlot3Menu(valid, deptStats);
    renderStatusTabs();
    renderTable();
  }

  function renderHeader() {
    const isDemo = state.mode === 'demo';
    $('demo-ribbon').classList.toggle('hidden', !isDemo);
    $('source-pill').className = 'status-pill ' + (isDemo ? 'is-demo' : 'is-live');
    $('source-pill-text').textContent = isDemo ? 'Bản mẫu' : 'Trực tiếp';
    $('deadline-pill').textContent = getDeadlineText();
    $('last-sync-text').textContent = formatDateTime(state.rawPayload && state.rawPayload.generatedAt);
  }

  function renderSummaryStrip(valid, deptStats) {
    const total = valid.length;
    const rawTotal = state.enrichedRecords.length;
    const savory = valid.filter(function (r) { return r.menu === 'Ăn mặn'; }).length;
    const veg = valid.filter(function (r) { return r.menu === 'Ăn chay'; }).length;
    const totalTables = Math.ceil(savory / SEATS_PER_TABLE) + (veg > 0 ? Math.ceil(veg / SEATS_PER_TABLE) : 0);

    const official = deptStats.filter(function (d) { return d.isOfficial; });
    const covered = official.filter(function (d) { return d.total > 0; }).length;
    const zeroCount = official.length - covered;

    const dupRows = state.enrichedRecords.filter(function (r) { return !r.isExcluded && r.dupType !== 'none'; }).length;
    const superseded = state.enrichedRecords.filter(function (r) { return !r.isExcluded && r.isSuperseded; }).length;

    $('stat-total').textContent = total.toLocaleString('vi-VN');
    $('stat-total-sub').textContent = rawTotal + ' lượt gốc' + (superseded > 0 ? ' · ' + superseded + ' trùng cũ đã lọc' : '');

    $('stat-tables').textContent = '~' + totalTables + ' bàn';
    $('stat-menu-sub').textContent = savory + ' mặn · ' + veg + ' chay';

    $('stat-coverage').textContent = covered + ' / ' + official.length;
    $('stat-zero-sub').textContent = zeroCount > 0 ? zeroCount + ' đơn vị chưa đăng ký' : '100% đơn vị đã ĐK';
    $('zero-count-badge').textContent = String(zeroCount);

    $('stat-dup').textContent = String(dupRows);
    $('stat-dup-sub').textContent = dupRows > 0 ? 'Nhấn để đối soát trong bảng' : 'Không có trùng lặp';
  }

  // ==================== PLOT 1: BỘ PHẬN ====================
  function renderDivisionFilters(deptStats) {
    const container = $('division-filters');
    const items = [{ id: 'ALL', label: 'Tất cả' }].concat(
      ORG.DIVISIONS.map(function (d) {
        const sum = deptStats.filter(function (s) { return s.divisionId === d.id; }).reduce(function (a, b) { return a + b.total; }, 0);
        return { id: d.id, label: d.shortName + ' (' + sum + ')' };
      })
    );

    container.innerHTML = items.map(function (item) {
      const active = state.activeDivision === item.id;
      return '<button type="button" class="filter-pill' + (active ? ' is-active' : '') + '" data-div-filter="' + escapeHtml(item.id) + '" aria-pressed="' + active + '">' +
        escapeHtml(item.label) + '</button>';
    }).join('');

    container.querySelectorAll('[data-div-filter]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.activeDivision = btn.getAttribute('data-div-filter');
        const v = getValidRecords();
        const stats = getDepartmentStats(v);
        renderDivisionFilters(stats);
        renderPlot1Departments(v, stats);
      });
    });
  }

  function renderPlot1Departments(valid, deptStats) {
    const container = $('dept-list');
    const visible = deptStats.filter(function (d) {
      return state.activeDivision === 'ALL' || d.divisionId === state.activeDivision;
    });

    visible.sort(function (a, b) {
      return (b.total - a.total) || a.department.localeCompare(b.department, 'vi');
    });

    const hintEl = $('dept-view-hint');
    if (state.activeDivision === 'ALL') {
      hintEl.textContent = 'Hiển thị ' + visible.length + ' bộ phận (nhấn vào bộ phận để lọc danh sách bên dưới)';
    } else {
      const divObj = ORG.DIVISIONS.find(function (d) { return d.id === state.activeDivision; });
      hintEl.textContent = (divObj ? divObj.name : '') + ' · ' + visible.length + ' phòng (nhấn để lọc danh sách bên dưới)';
    }

    const maxCount = Math.max(1, visible.reduce(function (m, d) { return Math.max(m, d.total); }, 0));
    const grandTotal = valid.length;

    container.innerHTML = visible.map(function (d) {
      const isSelected = state.filters.department === d.department;
      const isZero = d.total === 0;
      const savoryW = (d.savory / maxCount) * 100;
      const vegW = (d.veg / maxCount) * 100;

      const meta = d.total > 0
        ? d.divisionShort + ' · ' + d.savory + ' mặn' + (d.veg > 0 ? ', ' + d.veg + ' chay' : '')
        : d.divisionShort;

      const cls = 'dept-row' + (isZero ? ' is-zero' : '') + (isSelected ? ' is-selected' : '');
      return '<button type="button" class="' + cls + '" data-dept-pick="' + escapeHtml(d.department) + '">' +
        '<span class="dept-name-wrap">' +
          '<span class="dept-name">' + escapeHtml(d.department) + '</span>' +
          '<span class="dept-meta">' + escapeHtml(meta) + '</span>' +
        '</span>' +
        '<span class="bar-track" aria-hidden="true">' +
          '<span class="bar-seg-savory" style="width:' + savoryW.toFixed(1) + '%"></span>' +
          '<span class="bar-seg-veg" style="width:' + vegW.toFixed(1) + '%"></span>' +
        '</span>' +
        '<span class="dept-val-group">' +
          (isZero
            ? '<span class="dept-zero-pill">Chưa ĐK</span>'
            : '<span class="dept-count">' + d.total + '</span><span class="dept-pct">' + formatPercent(d.total, grandTotal) + '</span>') +
        '</span>' +
      '</button>';
    }).join('');

    container.querySelectorAll('[data-dept-pick]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const dept = btn.getAttribute('data-dept-pick');
        state.filters.department = state.filters.department === dept ? '' : dept;
        state.page = 1;
        syncFilterInputs();
        renderAll();
        $('directory-section').scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
  }

  // ==================== PLOT 2: THÀNH PHẦN ====================
  function renderPlot2Roles(valid) {
    const container = $('role-plot');
    const total = valid.length;
    const counts = new Map();
    ORG.ROLES.forEach(function (r) { counts.set(r.value, { name: r.value, color: r.color, count: 0 }); });

    valid.forEach(function (rec) {
      const k = rec.role || '(Chưa phân loại)';
      if (!counts.has(k)) counts.set(k, { name: k, color: '#52525b', count: 0 });
      counts.get(k).count += 1;
    });

    const rows = Array.from(counts.values()).sort(function (a, b) { return b.count - a.count; });

    container.innerHTML = rows.map(function (item) {
      const pct = total ? (item.count / total) * 100 : 0;
      const isSelected = state.filters.role === item.name;
      return '<button type="button" class="role-row' + (isSelected ? ' is-selected' : '') + '" data-role-pick="' + escapeHtml(item.name) + '">' +
        '<div class="role-top">' +
          '<span class="role-name">' + escapeHtml(item.name) + '</span>' +
          '<span class="role-stats"><strong>' + item.count + '</strong> (' + formatPercent(item.count, total) + ')</span>' +
        '</div>' +
        '<div class="role-track"><div class="role-fill" style="width:' + pct.toFixed(1) + '%;background:' + item.color + '"></div></div>' +
      '</button>';
    }).join('');

    container.querySelectorAll('[data-role-pick]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const role = btn.getAttribute('data-role-pick');
        state.filters.role = state.filters.role === role ? '' : role;
        state.page = 1;
        syncFilterInputs();
        renderAll();
        $('directory-section').scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
  }

  // ==================== PLOT 3: THỰC ĐƠN ====================
  function renderPlot3Menu(valid, deptStats) {
    const container = $('menu-plot');
    const total = valid.length;
    const savory = valid.filter(function (r) { return r.menu === 'Ăn mặn'; }).length;
    const veg = valid.filter(function (r) { return r.menu === 'Ăn chay'; }).length;

    const r = 54;
    const circ = 2 * Math.PI * r;
    const savoryLen = total ? (savory / total) * circ : 0;
    const vegLen = total ? (veg / total) * circ : 0;

    const savoryTables = Math.ceil(savory / SEATS_PER_TABLE);
    const vegDepts = deptStats.filter(function (d) { return d.veg > 0; }).sort(function (a, b) { return b.veg - a.veg; });

    const vegStripHtml = vegDepts.length
      ? '<div class="veg-strip">' +
          '<span>Vị trí ăn chay:</span>' +
          vegDepts.map(function (d) {
            return '<button type="button" class="veg-chip" data-veg-dept="' + escapeHtml(d.department) + '">' +
              '<span>' + escapeHtml(d.department) + '</span><strong>' + d.veg + '</strong>' +
            '</button>';
          }).join('') +
        '</div>'
      : '';

    container.innerHTML =
      '<div class="menu-donut-wrap">' +
        '<svg class="donut-svg" viewBox="0 0 148 148" role="img" aria-label="Biểu đồ tỷ lệ Ăn mặn và Ăn chay">' +
          '<circle cx="74" cy="74" r="' + r + '" fill="none" stroke="#ece9e3" stroke-width="18"></circle>' +
          (savoryLen > 0
            ? '<circle cx="74" cy="74" r="' + r + '" fill="none" stroke="#9b1c1c" stroke-width="18" ' +
              'stroke-dasharray="' + savoryLen.toFixed(2) + ' ' + circ.toFixed(2) + '" transform="rotate(-90 74 74)"></circle>'
            : '') +
          (vegLen > 0
            ? '<circle cx="74" cy="74" r="' + r + '" fill="none" stroke="#157347" stroke-width="18" ' +
              'stroke-dasharray="' + vegLen.toFixed(2) + ' ' + circ.toFixed(2) + '" ' +
              'stroke-dashoffset="' + (-savoryLen).toFixed(2) + '" transform="rotate(-90 74 74)"></circle>'
            : '') +
          '<text x="74" y="70" text-anchor="middle" font-size="22" font-weight="700" fill="#18181b">' + total + '</text>' +
          '<text x="74" y="88" text-anchor="middle" font-size="11" fill="#71717a">người</text>' +
        '</svg>' +
        '<div class="menu-legend">' +
          '<button type="button" class="menu-item' + (state.filters.menu === 'Ăn mặn' ? ' is-selected' : '') + '" data-menu-pick="Ăn mặn">' +
            '<span class="menu-item-left"><span class="swatch is-savory"></span><span><span class="menu-item-title">Ăn mặn</span><span class="menu-item-sub">~' + savoryTables + ' bàn (' + SEATS_PER_TABLE + ' khách/bàn)</span></span></span>' +
            '<span class="menu-item-right"><span class="menu-item-count">' + savory + '</span><span class="menu-item-pct">' + formatPercent(savory, total) + '</span></span>' +
          '</button>' +
          '<button type="button" class="menu-item' + (state.filters.menu === 'Ăn chay' ? ' is-selected' : '') + '" data-menu-pick="Ăn chay">' +
            '<span class="menu-item-left"><span class="swatch is-veg"></span><span><span class="menu-item-title text-veg">Ăn chay</span><span class="menu-item-sub">' + (veg > 0 ? veg + ' suất (' + vegDepts.length + ' đơn vị)' : 'Chưa có đăng ký') + '</span></span></span>' +
            '<span class="menu-item-right"><span class="menu-item-count text-veg">' + veg + '</span><span class="menu-item-pct">' + formatPercent(veg, total) + '</span></span>' +
          '</button>' +
        '</div>' +
      '</div>' +
      vegStripHtml;

    container.querySelectorAll('[data-menu-pick]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const menu = btn.getAttribute('data-menu-pick');
        state.filters.menu = state.filters.menu === menu ? '' : menu;
        state.page = 1;
        syncFilterInputs();
        renderAll();
        $('directory-section').scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });

    container.querySelectorAll('[data-veg-dept]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.filters.department = btn.getAttribute('data-veg-dept');
        state.filters.menu = 'Ăn chay';
        state.filters.status = 'active';
        state.page = 1;
        syncFilterInputs();
        renderAll();
        $('directory-section').scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
  }

  // ==================== DETAIL TABLE ====================
  function renderStatusTabs() {
    $('tab-count-active').textContent = String(getValidRecords().length);
    $('tab-count-dup').textContent = String(state.enrichedRecords.filter(function (r) { return !r.isExcluded && r.dupType !== 'none'; }).length);
    $('tab-count-all').textContent = String(state.enrichedRecords.length);

    document.querySelectorAll('[data-status-tab]').forEach(function (btn) {
      const isActive = state.filters.status === btn.getAttribute('data-status-tab');
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-selected', String(isActive));
    });
  }

  function getFilteredRecords() {
    const f = state.filters;
    const normQuery = normalizeVi(f.search);

    const list = state.enrichedRecords.filter(function (r) {
      if (f.status === 'active' && !isRecordValid(r)) return false;
      if (f.status === 'duplicates' && (r.isExcluded || r.dupType === 'none')) return false;

      if (normQuery) {
        const hay = r.normName + ' ' + r.normDept + ' ' + normalizeVi(r.role) + ' ' + normalizeVi(r.hrNote);
        if (hay.indexOf(normQuery) === -1) return false;
      }
      if (f.department && r.department !== f.department) return false;
      if (f.role && r.role !== f.role) return false;
      if (f.menu && r.menu !== f.menu) return false;
      return true;
    });

    const dir = state.sort.dir === 'asc' ? 1 : -1;
    const key = state.sort.key;
    list.sort(function (a, b) {
      if (key === 'timestamp') return ((a.tsMs - b.tsMs) || (a.rowNumber - b.rowNumber)) * dir;
      return String(a[key] || '').localeCompare(String(b[key] || ''), 'vi') * dir;
    });

    return list;
  }

  function renderStatusBadge(r) {
    if (r.isExcluded) return '<span class="badge badge-excluded">HR hủy/bỏ</span>';
    if (r.dupType === 'same-dept-older') {
      return '<span class="badge badge-dup-high">Trùng cũ (đã loại)</span><span class="row-subtext">' + escapeHtml(r.dupNote) + '</span>';
    }
    if (r.dupType === 'same-dept-latest') {
      return '<span class="badge badge-dup-high">Bản mới nhất</span><span class="row-subtext">' + escapeHtml(r.dupNote) + '</span>';
    }
    if (r.dupType === 'cross-dept') {
      return '<span class="badge badge-dup-name">Trùng tên khác phòng</span>';
    }
    return '<span class="badge badge-ok">Hợp lệ</span>';
  }

  function renderTable() {
    const filtered = getFilteredRecords();
    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    if (state.page > totalPages) state.page = totalPages;

    const start = (state.page - 1) * PAGE_SIZE;
    const slice = filtered.slice(start, start + PAGE_SIZE);

    const hasFieldFilter = Boolean(state.filters.search || state.filters.department || state.filters.role || state.filters.menu);
    $('reset-filters-btn').classList.toggle('hidden', !hasFieldFilter);
    $('filtered-summary').textContent = 'Hiển thị ' + filtered.length + ' bản ghi' + (hasFieldFilter ? ' khớp bộ lọc' : '');

    document.querySelectorAll('.sort-btn').forEach(function (btn) {
      const k = btn.getAttribute('data-sort');
      btn.querySelector('.sort-ind').textContent = k === state.sort.key ? (state.sort.dir === 'asc' ? 'ASC' : 'DESC') : '';
    });

    const tbody = $('personnel-tbody');
    if (!slice.length) {
      tbody.innerHTML = '<tr><td colspan="6"><div class="empty-state">Không tìm thấy nhân sự nào khớp bộ lọc hiện tại.</div></td></tr>';
    } else {
      tbody.innerHTML = slice.map(function (r) {
        const menuBadge = r.menu === 'Ăn chay'
          ? '<span class="badge badge-veg">Ăn chay</span>'
          : '<span class="badge badge-savory">' + escapeHtml(r.menu || '—') + '</span>';

        let rowCls = '';
        if (r.isExcluded || r.isSuperseded) rowCls = 'row-superseded';
        else if (r.dupType !== 'none') rowCls = 'row-duplicate-alert';

        return '<tr class="' + rowCls + '">' +
          '<th scope="row">' + escapeHtml(r.fullName || '(Chưa nhập tên)') + '<span class="row-subtext">Dòng #' + r.rowNumber + '</span></th>' +
          '<td>' + escapeHtml(r.role || '—') + '</td>' +
          '<td>' + escapeHtml(r.department || '—') + '<span class="row-subtext">' + escapeHtml(r.divisionShort) + '</span></td>' +
          '<td>' + menuBadge + '</td>' +
          '<td>' + escapeHtml(formatDateTime(r.timestamp)) + '</td>' +
          '<td>' + renderStatusBadge(r) + '</td>' +
        '</tr>';
      }).join('');
    }

    $('page-info').textContent = 'Trang ' + state.page + ' / ' + totalPages + ' (' + filtered.length + ' bản ghi)';
    $('prev-page-btn').disabled = state.page <= 1;
    $('next-page-btn').disabled = state.page >= totalPages;
  }

  function syncFilterInputs() {
    $('search-input').value = state.filters.search;
    $('filter-dept').value = state.filters.department;
    $('filter-role').value = state.filters.role;
    $('filter-menu').value = state.filters.menu;
  }

  // ==================== ZERO-REGISTRATION MODAL ====================
  function openZeroDialog() {
    const stats = getDepartmentStats(getValidRecords()).filter(function (d) { return d.isOfficial && d.total === 0; });
    const intro = $('zero-dialog-intro');
    const list = $('zero-dialog-list');
    const copyBtn = $('copy-reminder-btn');

    if (!stats.length) {
      intro.textContent = 'Toàn bộ 31 bộ phận đều đã có nhân sự đăng ký.';
      list.innerHTML = '';
      copyBtn.disabled = true;
    } else {
      intro.textContent = 'Hiện còn ' + stats.length + ' / ' + ORG.ALL_DEPARTMENTS.length + ' đơn vị chưa có lượt đăng ký:';
      list.innerHTML = stats.map(function (d) {
        return '<li><strong>' + escapeHtml(d.department) + '</strong> <span style="color:var(--ink-muted)">(' + escapeHtml(d.divisionShort) + ')</span></li>';
      }).join('');
      copyBtn.disabled = false;
    }
    $('zero-dialog').showModal();
  }

  async function copyZeroReminderText() {
    const stats = getDepartmentStats(getValidRecords()).filter(function (d) { return d.isOfficial && d.total === 0; });
    if (!stats.length) return;
    const formUrl = (state.rawPayload && state.rawPayload.meta && state.rawPayload.meta.formUrl) || CONFIG.FORM_URL;
    const lines = [
      '[NHẮC ĐĂNG KÝ] Ngày hội Lữ hành Saigontourist Travel 2027 (Hạn: trước 10/12/2026)',
      'Hiện còn ' + stats.length + ' đơn vị chưa ghi nhận lượt đăng ký:',
    ];
    stats.forEach(function (d, idx) { lines.push((idx + 1) + '. ' + d.department); });
    lines.push('', 'Kính nhờ Anh/Chị trưởng bộ phận nhắc CBNV hoàn tất đăng ký tại: ' + formUrl);
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      showToast('Đã sao chép tin nhắn nhắc nhở.');
    } catch (e) {
      window.prompt('Sao chép nội dung bên dưới:', lines.join('\n'));
    }
  }

  // ==================== EXPORTS ====================
  function downloadBlob(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function dateStamp() {
    const d = new Date();
    return d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
  }

  function exportFilteredCsv() {
    const rows = getFilteredRecords();
    const header = ['STT', 'Dòng Sheet', 'Thời gian nộp', 'Họ tên', 'Thành phần', 'Bộ phận', 'Khối', 'Thực đơn', 'Hợp lệ', 'Ghi chú'];
    const lines = [header.map(escapeCsv).join(',')];
    rows.forEach(function (r, idx) {
      lines.push([
        idx + 1, r.rowNumber, formatDateTime(r.timestamp), r.fullName, r.role,
        r.department, r.divisionName, r.menu, isRecordValid(r) ? 'Có' : 'Không',
        [r.dupNote, r.hrStatus, r.hrNote].filter(Boolean).join(' | '),
      ].map(escapeCsv).join(','));
    });
    downloadBlob('\uFEFF' + lines.join('\r\n'), 'NHLH27_DanhSach_' + dateStamp() + '.csv', 'text/csv;charset=utf-8;');
    showToast('Đã xuất ' + rows.length + ' bản ghi (.csv).');
  }

  function exportDeptCsv() {
    const stats = getDepartmentStats(getValidRecords());
    const header = ['STT', 'Khối', 'Bộ phận', 'Tổng ĐK', 'CBNV', 'CTV', 'Thử việc', 'Hưu trí', 'Ăn mặn', 'Ăn chay', 'Bàn ước tính'];
    const lines = [header.map(escapeCsv).join(',')];
    stats.forEach(function (d, idx) {
      const tables = d.total > 0 ? (d.total / SEATS_PER_TABLE).toFixed(1) : '0';
      lines.push([idx + 1, d.divisionName, d.department, d.total, d.cbnv, d.ctv, d.thuviec, d.huutri, d.savory, d.veg, tables].map(escapeCsv).join(','));
    });
    downloadBlob('\uFEFF' + lines.join('\r\n'), 'NHLH27_TongHopBoPhan_' + dateStamp() + '.csv', 'text/csv;charset=utf-8;');
    showToast('Đã xuất tổng hợp 31 bộ phận (.csv).');
  }

  function buildXmlSheet(name, headers, rows) {
    const hCells = headers.map(function (h) {
      return '<Cell ss:StyleID="Header"><Data ss:Type="String">' + escapeXml(h) + '</Data></Cell>';
    }).join('');
    const body = rows.map(function (row) {
      return '<Row>' + row.map(function (val) {
        const isNum = typeof val === 'number' && !isNaN(val);
        return '<Cell><Data ss:Type="' + (isNum ? 'Number' : 'String') + '">' + escapeXml(isNum ? val : (val == null ? '' : val)) + '</Data></Cell>';
      }).join('') + '</Row>';
    }).join('');
    return '<Worksheet ss:Name="' + escapeXml(name) + '"><Table><Row>' + hCells + '</Row>' + body + '</Table></Worksheet>';
  }

  function exportMultiSheetExcel() {
    const valid = getValidRecords();
    const deptStats = getDepartmentStats(valid);
    const savory = valid.filter(function (r) { return r.menu === 'Ăn mặn'; }).length;
    const veg = valid.filter(function (r) { return r.menu === 'Ăn chay'; }).length;

    const sheet1 = valid.map(function (r, idx) {
      return [idx + 1, r.rowNumber, formatDateTime(r.timestamp), r.fullName, r.role, r.department, r.divisionName, r.menu, [r.dupNote, r.hrNote].filter(Boolean).join(' | ')];
    });
    const sheet2 = deptStats.map(function (d, idx) {
      return [idx + 1, d.divisionName, d.department, d.total, d.cbnv, d.ctv, d.thuviec, d.huutri, d.savory, d.veg, d.total > 0 ? Number((d.total / SEATS_PER_TABLE).toFixed(1)) : 0];
    });
    const sheet3 = [
      ['Ăn mặn', savory, formatPercent(savory, valid.length), Math.ceil(savory / SEATS_PER_TABLE)],
      ['Ăn chay', veg, formatPercent(veg, valid.length), veg > 0 ? Math.ceil(veg / SEATS_PER_TABLE) : 0],
      ['TỔNG CỘNG', valid.length, '100%', Math.ceil(savory / SEATS_PER_TABLE) + (veg > 0 ? Math.ceil(veg / SEATS_PER_TABLE) : 0)],
      ['', '', '', ''],
      ['CHI TIẾT SUẤT ĂN CHAY THEO BỘ PHẬN', 'Số suất', 'Khối', ''],
    ];
    deptStats.filter(function (d) { return d.veg > 0; }).forEach(function (d) {
      sheet3.push([d.department, d.veg, d.divisionShort, '']);
    });

    const xml =
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<?mso-application progid="Excel.Sheet"?>\n' +
      '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">\n' +
      '<Styles><Style ss:ID="Header"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#9B1C1C" ss:Pattern="Solid"/></Style></Styles>' +
      buildXmlSheet('Danh sach hop le', ['STT', 'Dòng Sheet', 'Thời gian', 'Họ tên', 'Thành phần', 'Bộ phận', 'Khối', 'Thực đơn', 'Ghi chú'], sheet1) +
      buildXmlSheet('Ma tran 31 bo phan', ['STT', 'Khối', 'Bộ phận', 'Tổng ĐK', 'CBNV', 'CTV', 'Thử việc', 'Hưu trí', 'Ăn mặn', 'Ăn chay', 'Bàn (' + SEATS_PER_TABLE + '/bàn)'], sheet2) +
      buildXmlSheet('Tong hop dat tiec', ['Hạng mục', 'Số lượng', 'Tỷ lệ / Khối', 'Số bàn ước tính'], sheet3) +
      '</Workbook>';

    downloadBlob(xml, 'NHLH27_BaoCaoBTC_' + dateStamp() + '.xls', 'application/vnd.ms-excel;charset=utf-8;');
    showToast('Đã xuất file Excel 3 sheet.');
  }

  // ==================== EVENTS ====================
  function bindEvents() {
    $('auth-form').addEventListener('submit', async function (e) {
      e.preventDefault();
      const errBox = $('auth-error');
      const submitBtn = $('auth-submit-btn');
      const pin = $('pin-input').value.trim();
      const apiUrl = $('auth-api-url').value.trim() || state.apiUrl;

      errBox.classList.add('hidden');
      submitBtn.disabled = true;
      submitBtn.querySelector('span').textContent = 'Đang tải...';
      try {
        await fetchLiveData(apiUrl, pin, false);
      } catch (err) {
        errBox.textContent = err && err.message ? err.message : 'Không thể kết nối tới Apps Script.';
        errBox.classList.remove('hidden');
        if (!apiUrl) $('auth-api-details').open = true;
      } finally {
        submitBtn.disabled = false;
        submitBtn.querySelector('span').textContent = 'Đăng nhập';
      }
    });

    $('enter-demo-btn').addEventListener('click', enterDemoMode);
    $('demo-switch-live-btn').addEventListener('click', lockDashboard);
    $('lock-btn').addEventListener('click', lockDashboard);

    $('refresh-btn').addEventListener('click', async function () {
      if (state.mode === 'demo') { enterDemoMode(); return; }
      const btn = $('refresh-btn');
      const label = btn.querySelector('span');
      btn.disabled = true;
      label.textContent = 'Đang tải...';
      try {
        await fetchLiveData(state.apiUrl, state.pin, false);
      } catch (err) {
        showToast('Lỗi cập nhật: ' + (err.message || err));
      } finally {
        btn.disabled = false;
        label.textContent = 'Làm mới';
      }
    });

    $('stat-coverage-btn').addEventListener('click', openZeroDialog);
    $('open-zero-btn').addEventListener('click', openZeroDialog);
    $('copy-reminder-btn').addEventListener('click', copyZeroReminderText);

    $('stat-dup-btn').addEventListener('click', function () {
      state.filters.status = 'duplicates';
      state.page = 1;
      renderStatusTabs();
      renderTable();
      $('directory-section').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    $('open-export-btn').addEventListener('click', function () { $('export-dialog').showModal(); });
    $('export-filtered-csv-btn').addEventListener('click', exportFilteredCsv);
    $('do-export-excel-btn').addEventListener('click', function () { exportMultiSheetExcel(); $('export-dialog').close(); });
    $('do-export-csv-filtered-btn').addEventListener('click', function () { exportFilteredCsv(); $('export-dialog').close(); });
    $('do-export-csv-dept-btn').addEventListener('click', function () { exportDeptCsv(); $('export-dialog').close(); });
    $('do-print-btn').addEventListener('click', function () { $('export-dialog').close(); window.print(); });

    document.querySelectorAll('[data-status-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.filters.status = btn.getAttribute('data-status-tab');
        state.page = 1;
        renderStatusTabs();
        renderTable();
      });
    });

    $('search-input').addEventListener('input', function (e) { state.filters.search = e.target.value; state.page = 1; renderTable(); });
    $('filter-dept').addEventListener('change', function (e) { state.filters.department = e.target.value; state.page = 1; renderAll(); });
    $('filter-role').addEventListener('change', function (e) { state.filters.role = e.target.value; state.page = 1; renderAll(); });
    $('filter-menu').addEventListener('change', function (e) { state.filters.menu = e.target.value; state.page = 1; renderAll(); });

    $('reset-filters-btn').addEventListener('click', function () {
      state.filters.search = '';
      state.filters.department = '';
      state.filters.role = '';
      state.filters.menu = '';
      state.page = 1;
      syncFilterInputs();
      renderAll();
    });

    document.querySelectorAll('.sort-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const key = btn.getAttribute('data-sort');
        if (state.sort.key === key) state.sort.dir = state.sort.dir === 'asc' ? 'desc' : 'asc';
        else { state.sort.key = key; state.sort.dir = key === 'timestamp' ? 'desc' : 'asc'; }
        renderTable();
      });
    });

    $('prev-page-btn').addEventListener('click', function () { if (state.page > 1) { state.page -= 1; renderTable(); } });
    $('next-page-btn').addEventListener('click', function () { state.page += 1; renderTable(); });
  }

  // ==================== INIT ====================
  async function init() {
    const savedUrl = localStorage.getItem(STORAGE_KEYS.API_URL);
    state.apiUrl = (savedUrl != null && savedUrl.trim() !== '') ? savedUrl.trim() : String(CONFIG.API_URL || '').trim();

    initDialogFallbacks();
    bindEvents();

    if (CONFIG.EVENT_TITLE) $('event-title').textContent = CONFIG.EVENT_TITLE;
    if (CONFIG.EVENT_DATE_TEXT) $('event-date-text').textContent = CONFIG.EVENT_DATE_TEXT;
    if (CONFIG.EVENT_VENUE) $('event-venue-text').textContent = CONFIG.EVENT_VENUE;
    if (CONFIG.FORM_URL) {
      $('auth-form-link').href = CONFIG.FORM_URL;
      $('open-form-link').href = CONFIG.FORM_URL;
    }

    $('auth-countdown').textContent = getDeadlineText();
    $('auth-api-url').value = state.apiUrl;
    if (!state.apiUrl) $('auth-api-details').open = true;

    const savedMode = sessionStorage.getItem(STORAGE_KEYS.MODE_SESSION);
    const savedPin = sessionStorage.getItem(STORAGE_KEYS.PIN_SESSION);
    if (savedMode === 'live' && savedPin && state.apiUrl) {
      try {
        await fetchLiveData(state.apiUrl, savedPin, true);
        return;
      } catch (e) {
        sessionStorage.removeItem(STORAGE_KEYS.PIN_SESSION);
      }
    } else if (savedMode === 'demo') {
      enterDemoMode();
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
