(function () {
  'use strict';

  const CONFIG = window.NHLH27_CONFIG || {};
  const ORG = window.NHLH27_ORG;

  const STORAGE_KEYS = {
    API_URL: 'nhlh27_api_url',
    SEATS: 'nhlh27_seats_per_table',
    PIN_SESSION: 'nhlh27_hr_pin',
    MODE_SESSION: 'nhlh27_mode',
  };

  const ROLE_KEYS = {
    CBNV: 'Cán bộ, nhân viên Công ty',
    CTV: 'Cộng tác viên thường xuyên của Công ty',
    THUVIEC: 'Nhân viên đang trong thời gian thử việc',
    HUUTRI: 'Cán bộ hưu trí Công ty',
  };

  const PAGE_SIZE = 30;

  const state = {
    mode: null, // 'live' | 'demo'
    pin: '',
    apiUrl: '',
    seatsPerTable: Number(CONFIG.SEATS_PER_TABLE) || 10,
    refreshMinutes: Number(CONFIG.AUTO_REFRESH_MINUTES) || 5,
    rawPayload: null,
    enrichedRecords: [],
    quotas: {},
    activeDivision: 'ALL',
    deptViewMode: 'chart', // 'chart' | 'matrix'
    filters: {
      search: '',
      department: '',
      role: '',
      menu: '',
      status: 'active', // 'active' | 'duplicates' | ''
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
    if (/[",\n\r]/.test(s)) {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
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

  function formatDateKey(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const vn = new Date(d.getTime() + 7 * 3600 * 1000);
    const yyyy = vn.getUTCFullYear();
    const mm = String(vn.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(vn.getUTCDate()).padStart(2, '0');
    return yyyy + '-' + mm + '-' + dd;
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
    }, 3200);
  }

  function getDeadlineText() {
    if (!CONFIG.DEADLINE_ISO) return CONFIG.DEADLINE_TEXT || '';
    const target = new Date(CONFIG.DEADLINE_ISO).getTime();
    const diffMs = target - Date.now();
    if (diffMs <= 0) {
      return 'Đã hết hạn đăng ký (10/12/2026)';
    }
    const days = Math.floor(diffMs / 86400000);
    const hours = Math.floor((diffMs % 86400000) / 3600000);
    if (days >= 1) {
      return 'Còn ' + days + ' ngày ' + hours + ' giờ · Hạn 10/12/2026';
    }
    return 'Còn ' + hours + ' giờ · Hạn 10/12/2026';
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
        dialog.addEventListener('pointerdown', function (e) {
          pressedOutside = outside(e, dialog);
        });
        dialog.addEventListener('pointerup', function (e) {
          if (pressedOutside && outside(e, dialog)) dialog.close();
        });
      });
    }

    document.querySelectorAll('[data-close-dialog]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const id = btn.getAttribute('data-close-dialog');
        const dlg = $(id);
        if (dlg && dlg.open) dlg.close();
      });
    });

    document.querySelectorAll('dialog').forEach(function (dlg) {
      dlg.addEventListener('close', function () {
        dlg.returnValue = '';
      });
    });
  }

  // ==================== SETTINGS & AUTO-REFRESH ====================
  function loadSavedSettings() {
    const savedUrl = localStorage.getItem(STORAGE_KEYS.API_URL);
    state.apiUrl = (savedUrl != null && savedUrl.trim() !== '') ? savedUrl.trim() : String(CONFIG.API_URL || '').trim();

    const savedSeats = Number(localStorage.getItem(STORAGE_KEYS.SEATS));
    if (savedSeats >= 6 && savedSeats <= 16) state.seatsPerTable = savedSeats;
  }

  function updateAutoRefreshTimer() {
    clearInterval(state.refreshTimerId);
    state.refreshTimerId = null;
    if (state.mode === 'live' && state.refreshMinutes > 0 && state.pin && state.apiUrl) {
      state.refreshTimerId = setInterval(function () {
        fetchLiveData(state.apiUrl, state.pin, true);
      }, state.refreshMinutes * 60 * 1000);
    }
  }

  // ==================== ENRICH & DUPLICATE DETECTION ====================
  function isHrExcluded(hrStatus) {
    const norm = normalizeVi(hrStatus);
    if (!norm) return false;
    return /(huy|trung|bo qua|xoa|khong tham gia|cancel|exclude|skip|invalid|dup)/.test(norm);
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
        id: 'row-' + (rec.rowNumber || idx + 2),
        rowNumber: rec.rowNumber || idx + 2,
        timestamp: rec.timestamp || '',
        tsMs: isNaN(tsMs) ? 0 : tsMs,
        dateKey: formatDateKey(rec.timestamp),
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
        dupGroupSize: 1,
        dupNote: '',
      };
    });

    const nonExcluded = list.filter(function (r) { return !r.isExcluded && r.normName; });

    // 1. Trùng cùng Họ tên + cùng Bộ phận (giữ lần nộp mới nhất)
    const sameDeptGroups = new Map();
    nonExcluded.forEach(function (r) {
      const key = r.normName + '||' + r.normDept;
      if (!sameDeptGroups.has(key)) sameDeptGroups.set(key, []);
      sameDeptGroups.get(key).push(r);
    });

    sameDeptGroups.forEach(function (group) {
      if (group.length <= 1) return;
      group.sort(function (a, b) {
        if (a.tsMs !== b.tsMs) return a.tsMs - b.tsMs;
        return a.rowNumber - b.rowNumber;
      });
      const latest = group[group.length - 1];
      latest.dupType = 'same-dept-latest';
      latest.dupGroupSize = group.length;
      latest.dupNote = 'Nộp ' + group.length + ' lần (giữ bản mới nhất)';

      for (let i = 0; i < group.length - 1; i++) {
        group[i].isSuperseded = true;
        group[i].dupType = 'same-dept-older';
        group[i].dupGroupSize = group.length;
        group[i].dupNote = 'Bản cũ trùng dòng #' + latest.rowNumber + (group[i].menu !== latest.menu ? ' (đổi sang ' + latest.menu + ')' : '');
      }
    });

    // 2. Trùng tên ở khác Bộ phận (vẫn tính vào tổng, gắn cờ để BTC đối soát)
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
          r.dupGroupSize = group.length;
          r.dupNote = 'Trùng tên ở ' + distinctDepts.size + ' đơn vị khác nhau';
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
        otherRole: 0,
        quota: Number(state.quotas[dept]) || 0,
        isOfficial: true,
      });
    });

    validRecords.forEach(function (r) {
      const dept = r.department || '(Chưa chọn bộ phận)';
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
          otherRole: 0,
          quota: Number(state.quotas[dept]) || 0,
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
      else stat.otherRole += 1;
    });

    return Array.from(map.values());
  }

  // ==================== API FETCHING ====================
  async function fetchLiveData(apiUrl, pin, silent) {
    const cleanUrl = String(apiUrl || '').trim();
    const cleanPin = String(pin || '').trim();
    if (!cleanUrl) {
      throw new Error('Chưa cấu hình Google Apps Script Web App URL.');
    }
    if (!cleanPin) {
      throw new Error('Vui lòng nhập mã PIN truy cập.');
    }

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
        'Không kết nối được tới Google Apps Script (bị chặn CORS/401). ' +
        'Hãy kiểm tra Apps Script > Deploy > Manage deployments > "Execute as: Me" và "Who has access: Anyone".'
      );
    }

    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch (e) {
      if (text.indexOf('accounts.google.com') !== -1 || text.indexOf('<!DOCTYPE html') !== -1) {
        throw new Error('Apps Script chưa bật quyền "Anyone". Hãy chỉnh trong Deploy > Manage deployments.');
      }
      throw new Error('Phản hồi từ Apps Script không hợp lệ (HTTP ' + res.status + ').');
    }

    if (!json.ok) {
      throw new Error(json.message || 'Mã PIN truy cập không chính xác.');
    }

    state.mode = 'live';
    state.apiUrl = cleanUrl;
    state.pin = cleanPin;
    localStorage.setItem(STORAGE_KEYS.API_URL, cleanUrl);
    sessionStorage.setItem(STORAGE_KEYS.PIN_SESSION, cleanPin);
    sessionStorage.setItem(STORAGE_KEYS.MODE_SESSION, 'live');

    applyPayload(json);
    updateAutoRefreshTimer();
    if (!silent) {
      showToast('Đã cập nhật ' + (json.records ? json.records.length : 0) + ' lượt đăng ký.');
    }
  }

  function enterDemoMode() {
    state.mode = 'demo';
    state.pin = '';
    sessionStorage.setItem(STORAGE_KEYS.MODE_SESSION, 'demo');
    sessionStorage.removeItem(STORAGE_KEYS.PIN_SESSION);
    clearInterval(state.refreshTimerId);

    applyPayload(ORG.generateDemoPayload());
    showToast('Đang hiển thị dữ liệu mẫu.');
  }

  function applyPayload(payload) {
    state.rawPayload = payload;
    state.quotas = payload.quotas || {};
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

  // ==================== GROUPED FILTER DROPDOWNS ====================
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

    const allRoleNames = Array.from(new Set(
      ORG.ROLES.map(function (r) { return r.value; }).concat(state.enrichedRecords.map(function (r) { return r.role; }).filter(Boolean))
    ));
    roleSel.innerHTML = '<option value="">Tất cả Thành phần</option>' +
      allRoleNames.map(function (name) {
        return '<option value="' + escapeHtml(name) + '">' + escapeHtml(name) + '</option>';
      }).join('');

    deptSel.value = prevDept;
    roleSel.value = prevRole;
  }

  // ==================== RENDER PIPELINE ====================
  function renderAll() {
    const valid = getValidRecords();
    const deptStats = getDepartmentStats(valid);

    renderHeader();
    renderKpis(valid, deptStats);
    renderDivisionStrip(valid, deptStats);
    renderDepartmentSection(valid, deptStats);
    renderRoleAnalytics(valid);
    renderCateringAnalytics(valid, deptStats);
    renderStatusTabs();
    renderTable();
  }

  function renderHeader() {
    const isDemo = state.mode === 'demo';
    $('demo-ribbon').classList.toggle('hidden', !isDemo);

    const pill = $('source-pill');
    pill.className = 'status-pill ' + (isDemo ? 'is-demo' : 'is-live');
    $('source-pill-text').textContent = isDemo ? 'Chế độ bản mẫu' : 'Dữ liệu trực tiếp';
    $('deadline-pill').textContent = getDeadlineText();
    $('last-sync-text').textContent = formatDateTime(state.rawPayload && state.rawPayload.generatedAt);
  }

  function renderKpis(valid, deptStats) {
    const total = valid.length;
    const rawTotal = state.enrichedRecords.length;
    const savory = valid.filter(function (r) { return r.menu === 'Ăn mặn'; }).length;
    const veg = valid.filter(function (r) { return r.menu === 'Ăn chay'; }).length;

    const officialStats = deptStats.filter(function (d) { return d.isOfficial; });
    const coveredDepts = officialStats.filter(function (d) { return d.total > 0; }).length;
    const zeroCount = officialStats.length - coveredDepts;

    const dupRecords = state.enrichedRecords.filter(function (r) { return !r.isExcluded && r.dupType !== 'none'; });
    const supersededCount = state.enrichedRecords.filter(function (r) { return !r.isExcluded && r.isSuperseded; }).length;

    const todayKey = formatDateKey(new Date().toISOString());
    const todayCount = valid.filter(function (r) { return r.dateKey === todayKey; }).length;

    // Card 1: Total
    $('kpi-total').textContent = total.toLocaleString('vi-VN');
    const todayBadge = $('kpi-today-badge');
    if (todayCount > 0) {
      todayBadge.textContent = '+' + todayCount + ' hôm nay';
      todayBadge.classList.remove('hidden');
    } else {
      todayBadge.classList.add('hidden');
    }
    $('kpi-total-sub').textContent = rawTotal + ' lượt nộp gốc' +
      (supersededCount > 0 ? ' · Đã tự loại ' + supersededCount + ' bản trùng cũ' : '');

    // Card 2: Menu & Catering
    const totalTables = Math.ceil(savory / state.seatsPerTable) + (veg > 0 ? Math.ceil(veg / state.seatsPerTable) : 0);
    $('kpi-savory').textContent = savory.toLocaleString('vi-VN');
    $('kpi-veg').textContent = veg.toLocaleString('vi-VN');
    $('kpi-tables-badge').textContent = '~' + totalTables + ' bàn (' + state.seatsPerTable + '/bàn)';
    const savoryPctNum = total ? (savory / total) * 100 : 0;
    const vegPctNum = total ? (veg / total) * 100 : 0;
    $('kpi-bar-savory').style.width = savoryPctNum.toFixed(2) + '%';
    $('kpi-bar-veg').style.width = vegPctNum.toFixed(2) + '%';
    $('kpi-menu-sub').textContent = formatPercent(savory, total) + ' Mặn · ' + formatPercent(veg, total) + ' Chay';

    // Card 3: Department Coverage
    $('kpi-coverage').textContent = coveredDepts + ' / ' + officialStats.length;
    const zeroTag = $('kpi-zero-tag');
    if (zeroCount > 0) {
      zeroTag.textContent = zeroCount + ' chưa ĐK';
      zeroTag.className = 'kpi-tag is-warn';
      $('kpi-coverage-sub').textContent = 'Nhấn xem ' + zeroCount + ' đơn vị chưa đăng ký';
    } else {
      zeroTag.textContent = 'Đủ 100%';
      zeroTag.className = 'kpi-tag is-ok';
      $('kpi-coverage-sub').textContent = 'Toàn bộ 31 đơn vị đều đã có đăng ký';
    }
    $('zero-count-badge').textContent = String(zeroCount);

    // Card 4: Duplicates
    $('kpi-dup').textContent = String(dupRecords.length);
    $('kpi-dup-sub').textContent = dupRecords.length > 0
      ? supersededCount + ' bản trùng cũ · Nhấn để rà soát chi tiết'
      : 'Không phát hiện bản ghi trùng lặp';
  }

  // ==================== 5-KHỐI INTERACTIVE STRIP ====================
  function renderDivisionStrip(valid, deptStats) {
    const container = $('division-summary-grid');
    const totalAll = valid.length;
    const officialCovered = deptStats.filter(function (d) { return d.isOfficial && d.total > 0; }).length;
    const officialTotal = deptStats.filter(function (d) { return d.isOfficial; }).length;

    const tiles = [
      {
        id: 'ALL',
        name: 'Tất cả đơn vị',
        count: totalAll,
        pct: '100%',
        sub: officialCovered + '/' + officialTotal + ' bộ phận có ĐK',
      },
    ];

    ORG.DIVISIONS.forEach(function (div) {
      const divDepts = deptStats.filter(function (d) { return d.divisionId === div.id; });
      const count = divDepts.reduce(function (s, d) { return s + d.total; }, 0);
      const veg = divDepts.reduce(function (s, d) { return s + d.veg; }, 0);
      const active = divDepts.filter(function (d) { return d.total > 0; }).length;
      tiles.push({
        id: div.id,
        name: div.shortName,
        count: count,
        pct: formatPercent(count, totalAll),
        sub: active + '/' + divDepts.length + ' phòng' + (veg > 0 ? ' · ' + veg + ' chay' : ''),
      });
    });

    container.innerHTML = tiles.map(function (t) {
      const active = state.activeDivision === t.id;
      return '<button type="button" class="div-tile' + (active ? ' is-active' : '') + '" data-div-id="' + escapeHtml(t.id) + '" aria-pressed="' + active + '">' +
        '<span class="div-tile-head">' +
          '<span class="div-tile-name">' + escapeHtml(t.name) + '</span>' +
          '<span class="div-tile-pct">' + escapeHtml(t.pct) + '</span>' +
        '</span>' +
        '<span class="div-tile-val">' + t.count.toLocaleString('vi-VN') + '</span>' +
        '<span class="div-tile-sub">' + escapeHtml(t.sub) + '</span>' +
      '</button>';
    }).join('');

    container.querySelectorAll('[data-div-id]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.activeDivision = btn.getAttribute('data-div-id');
        const v = getValidRecords();
        const stats = getDepartmentStats(v);
        renderDivisionStrip(v, stats);
        renderDepartmentSection(v, stats);
      });
    });
  }

  // ==================== 31-DEPARTMENT CHART & BTC MATRIX ====================
  function renderDepartmentSection(valid, deptStats) {
    const visible = deptStats.filter(function (d) {
      return state.activeDivision === 'ALL' || d.divisionId === state.activeDivision;
    });

    visible.sort(function (a, b) {
      if (b.total !== a.total) return b.total - a.total;
      return a.department.localeCompare(b.department, 'vi');
    });

    const isChart = state.deptViewMode === 'chart';
    $('dept-chart-view').classList.toggle('hidden', !isChart);
    $('dept-matrix-view').classList.toggle('hidden', isChart);
    $('view-chart-btn').classList.toggle('is-active', isChart);
    $('view-chart-btn').setAttribute('aria-pressed', String(isChart));
    $('view-matrix-btn').classList.toggle('is-active', !isChart);
    $('view-matrix-btn').setAttribute('aria-pressed', String(!isChart));

    if (isChart) {
      const hintEl = $('dept-view-hint');
      if (hintEl) {
        if (state.activeDivision === 'ALL') {
          hintEl.textContent = 'Đang xem ' + visible.length + ' bộ phận · Nhấn vào đơn vị để lọc danh sách';
        } else {
          const activeDivObj = ORG.DIVISIONS.find(function (d) { return d.id === state.activeDivision; });
          hintEl.textContent = 'Đang lọc: ' + (activeDivObj ? activeDivObj.name : state.activeDivision) + ' (' + visible.length + ' phòng) · Nhấn để xem nhân sự';
        }
      }
      renderDepartmentBars(visible, valid.length);
    } else {
      renderDepartmentMatrix(visible);
    }
  }

  function renderDepartmentBars(visible, grandTotal) {
    const container = $('dept-list');
    if (!visible.length) {
      container.innerHTML = '<div class="empty-state">Không có bộ phận nào trong nhóm đã chọn.</div>';
      return;
    }

    const maxCount = Math.max(1, visible.reduce(function (m, d) { return Math.max(m, d.total); }, 0));

    container.innerHTML = visible.map(function (d) {
      const isSelected = state.filters.department === d.department;
      const isZero = d.total === 0;
      const savoryW = (d.savory / maxCount) * 100;
      const vegW = (d.veg / maxCount) * 100;

      const metaParts = [d.divisionShort];
      if (d.total > 0) {
        metaParts.push(d.savory + ' mặn');
        if (d.veg > 0) metaParts.push(d.veg + ' chay');
        if (d.ctv > 0) metaParts.push(d.ctv + ' CTV');
      }

      const cls = 'dept-row' + (isZero ? ' is-zero' : '') + (isSelected ? ' is-selected' : '');
      return '<button type="button" class="' + cls + '" data-dept-pick="' + escapeHtml(d.department) + '"' +
        ' title="' + escapeHtml(d.department) + ': ' + d.total + ' người (' + d.savory + ' mặn, ' + d.veg + ' chay)">' +
        '<span class="dept-name-wrap">' +
          '<span class="dept-name">' + escapeHtml(d.department) + '</span>' +
          '<span class="dept-meta">' + escapeHtml(metaParts.join(' · ')) + '</span>' +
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
        selectDepartmentFilter(btn.getAttribute('data-dept-pick'));
      });
    });
  }

  function renderDepartmentMatrix(visible) {
    const tbody = $('dept-matrix-tbody');
    const tfoot = $('dept-matrix-tfoot');

    const numCell = function (n, highlight) {
      if (!n) return '<td class="num cell-muted">0</td>';
      return '<td class="num' + (highlight ? ' ' + highlight : '') + '"><strong>' + n + '</strong></td>';
    };

    const sums = { total: 0, cbnv: 0, ctv: 0, thuviec: 0, huutri: 0, savory: 0, veg: 0 };

    tbody.innerHTML = visible.map(function (d) {
      sums.total += d.total;
      sums.cbnv += d.cbnv;
      sums.ctv += d.ctv;
      sums.thuviec += d.thuviec;
      sums.huutri += d.huutri;
      sums.savory += d.savory;
      sums.veg += d.veg;

      const tables = d.total > 0 ? (d.total / state.seatsPerTable).toFixed(1) : '0';
      return '<tr class="' + (d.total === 0 ? 'is-zero' : '') + '" data-dept-row="' + escapeHtml(d.department) + '">' +
        '<th scope="row">' + escapeHtml(d.department) + '<span class="row-subtext">' + escapeHtml(d.divisionShort) + '</span></th>' +
        numCell(d.total) +
        numCell(d.cbnv) +
        numCell(d.ctv) +
        numCell(d.thuviec) +
        numCell(d.huutri) +
        numCell(d.savory) +
        numCell(d.veg, 'text-veg') +
        '<td class="num">' + tables + '</td>' +
      '</tr>';
    }).join('');

    const totalTables = Math.ceil(sums.total / state.seatsPerTable);
    tfoot.innerHTML = '<tr>' +
      '<th scope="row">Tổng cộng (' + visible.length + ' đơn vị)</th>' +
      '<td class="num">' + sums.total + '</td>' +
      '<td class="num">' + sums.cbnv + '</td>' +
      '<td class="num">' + sums.ctv + '</td>' +
      '<td class="num">' + sums.thuviec + '</td>' +
      '<td class="num">' + sums.huutri + '</td>' +
      '<td class="num">' + sums.savory + '</td>' +
      '<td class="num text-veg">' + sums.veg + '</td>' +
      '<td class="num">~' + totalTables + ' bàn</td>' +
    '</tr>';

    tbody.querySelectorAll('[data-dept-row]').forEach(function (tr) {
      tr.addEventListener('click', function () {
        selectDepartmentFilter(tr.getAttribute('data-dept-row'));
      });
    });
  }

  function selectDepartmentFilter(dept) {
    state.filters.department = state.filters.department === dept ? '' : dept;
    state.page = 1;
    syncFilterInputs();
    renderAll();
    $('directory-section').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // ==================== ROLE ANALYTICS (THÀNH PHẦN) ====================
  function renderRoleAnalytics(valid) {
    const container = $('role-breakdown');
    const insightBox = $('role-insights');
    const total = valid.length;

    const map = new Map();
    ORG.ROLES.forEach(function (r) {
      map.set(r.value, { name: r.value, color: r.color, count: 0, savory: 0, veg: 0, depts: new Map() });
    });

    valid.forEach(function (rec) {
      const k = rec.role || '(Chưa phân loại)';
      if (!map.has(k)) {
        map.set(k, { name: k, color: '#52525b', count: 0, savory: 0, veg: 0, depts: new Map() });
      }
      const item = map.get(k);
      item.count += 1;
      if (rec.menu === 'Ăn chay') item.veg += 1;
      else item.savory += 1;
      if (rec.department) {
        item.depts.set(rec.department, (item.depts.get(rec.department) || 0) + 1);
      }
    });

    const items = Array.from(map.values()).sort(function (a, b) { return b.count - a.count; });

    container.innerHTML = items.map(function (item) {
      const pct = total ? (item.count / total) * 100 : 0;
      const isSelected = state.filters.role === item.name;
      const topDepts = Array.from(item.depts.entries())
        .sort(function (a, b) { return b[1] - a[1]; })
        .slice(0, 2)
        .map(function (e) { return e[0] + ' (' + e[1] + ')'; });

      const subLine = item.count > 0
        ? item.savory + ' mặn' + (item.veg > 0 ? ', ' + item.veg + ' chay' : '') + (topDepts.length ? ' · Nhiều nhất: ' + topDepts.join(', ') : '')
        : 'Chưa có lượt đăng ký';

      return '<button type="button" class="role-row' + (isSelected ? ' is-selected' : '') + '" data-role-pick="' + escapeHtml(item.name) + '">' +
        '<div class="role-top">' +
          '<span class="role-name">' + escapeHtml(item.name) + '</span>' +
          '<span class="role-stats"><strong>' + item.count + '</strong> (' + formatPercent(item.count, total) + ')</span>' +
        '</div>' +
        '<div class="role-track"><div class="role-fill" style="width:' + pct.toFixed(1) + '%;background:' + item.color + '"></div></div>' +
        '<div class="role-sub">' + escapeHtml(subLine) + '</div>' +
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

    // BTC Operational Insights on non-standard attendee groups
    const bullets = [];
    const ctvItem = map.get(ROLE_KEYS.CTV);
    if (ctvItem && ctvItem.count > 0) {
      const topCtv = Array.from(ctvItem.depts.entries()).sort(function (a, b) { return b[1] - a[1]; }).slice(0, 3);
      bullets.push(
        '<strong>' + ctvItem.count + ' Cộng tác viên thường xuyên</strong> tập trung tại: ' +
        topCtv.map(function (e) { return escapeHtml(e[0]) + ' (' + e[1] + ')'; }).join(', ') + '.'
      );
    }
    const huutriItem = map.get(ROLE_KEYS.HUUTRI);
    if (huutriItem && huutriItem.count > 0) {
      const depts = Array.from(huutriItem.depts.keys()).map(escapeHtml).join(', ');
      bullets.push(
        '<strong>' + huutriItem.count + ' Cán bộ hưu trí</strong> đăng ký qua: ' + depts + ' (cần lưu ý đón tiếp & xếp bàn trang trọng).'
      );
    }
    const thuviecItem = map.get(ROLE_KEYS.THUVIEC);
    if (thuviecItem && thuviecItem.count > 0) {
      const depts = Array.from(thuviecItem.depts.entries()).map(function (e) { return escapeHtml(e[0]) + ' (' + e[1] + ')'; }).join(', ');
      bullets.push(
        '<strong>' + thuviecItem.count + ' Nhân viên thử việc</strong> thuộc: ' + depts + '.'
      );
    }

    if (!bullets.length) {
      bullets.push('Toàn bộ nhân sự đăng ký hiện thuộc nhóm Cán bộ, nhân viên Công ty.');
    }

    insightBox.innerHTML =
      '<div class="insight-title">Ghi chú phân loại cho Ban Tổ Chức</div>' +
      '<ul class="insight-list">' + bullets.map(function (b) { return '<li>' + b + '</li>'; }).join('') + '</ul>';
  }

  // ==================== CATERING ANALYTICS (THỰC ĐƠN) ====================
  function renderCateringAnalytics(valid, deptStats) {
    const summaryEl = $('catering-summary');
    const vegBox = $('veg-placement-box');
    const total = valid.length;
    const savory = valid.filter(function (r) { return r.menu === 'Ăn mặn'; }).length;
    const veg = valid.filter(function (r) { return r.menu === 'Ăn chay'; }).length;

    const seats = state.seatsPerTable;
    const savoryTables = Math.ceil(savory / seats);
    const vegTables = veg > 0 ? Math.ceil(veg / seats) : 0;
    const savoryPct = total ? (savory / total) * 100 : 0;
    const vegPct = total ? (veg / total) * 100 : 0;

    $('seats-label').textContent = seats + ' khách/bàn';

    summaryEl.innerHTML =
      '<div class="catering-bar-wrap">' +
        '<div class="catering-bar" role="img" aria-label="Tỷ lệ Ăn mặn ' + formatPercent(savory, total) + ', Ăn chay ' + formatPercent(veg, total) + '">' +
          '<span class="bar-seg-savory" style="width:' + savoryPct.toFixed(2) + '%"></span>' +
          '<span class="bar-seg-veg" style="width:' + vegPct.toFixed(2) + '%"></span>' +
        '</div>' +
        '<div class="catering-cards">' +
          '<button type="button" class="catering-tile' + (state.filters.menu === 'Ăn mặn' ? ' is-selected' : '') + '" data-menu-pick="Ăn mặn">' +
            '<span class="catering-tile-top"><span>Ăn mặn</span><span>' + formatPercent(savory, total) + '</span></span>' +
            '<span class="catering-tile-num">' + savory.toLocaleString('vi-VN') + '</span>' +
            '<span class="catering-tile-sub">Ước tính ~' + savoryTables + ' bàn mặn (' + seats + ' khách/bàn)</span>' +
          '</button>' +
          '<button type="button" class="catering-tile' + (state.filters.menu === 'Ăn chay' ? ' is-selected' : '') + '" data-menu-pick="Ăn chay">' +
            '<span class="catering-tile-top"><span class="text-veg">Ăn chay</span><span>' + formatPercent(veg, total) + '</span></span>' +
            '<span class="catering-tile-num text-veg">' + veg.toLocaleString('vi-VN') + '</span>' +
            '<span class="catering-tile-sub">' + (veg > 0 ? (veg < seats ? veg + ' suất lẻ (hoặc 1 bàn riêng)' : '~' + vegTables + ' bàn chay') : 'Chưa có đăng ký chay') + '</span>' +
          '</button>' +
        '</div>' +
      '</div>';

    summaryEl.querySelectorAll('[data-menu-pick]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const menu = btn.getAttribute('data-menu-pick');
        state.filters.menu = state.filters.menu === menu ? '' : menu;
        state.page = 1;
        syncFilterInputs();
        renderAll();
        $('directory-section').scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });

    // Vegetarian Placement by Department (huge operational value for BTC!)
    const vegDepts = deptStats
      .filter(function (d) { return d.veg > 0; })
      .sort(function (a, b) { return b.veg - a.veg || a.department.localeCompare(b.department, 'vi'); });

    if (!vegDepts.length) {
      vegBox.innerHTML =
        '<div class="insight-title">Phân bổ suất Ăn chay theo Bộ phận</div>' +
        '<p style="margin:0;font-size:0.8rem;color:var(--ink-muted)">Hiện chưa có nhân sự nào đăng ký thực đơn Ăn chay.</p>';
    } else {
      vegBox.innerHTML =
        '<div class="insight-title">Vị trí ' + veg + ' suất Ăn chay theo Bộ phận (nhấn để xem danh sách)</div>' +
        '<div class="insight-pills">' +
          vegDepts.map(function (d) {
            return '<button type="button" class="insight-pill" data-veg-dept="' + escapeHtml(d.department) + '">' +
              '<span>' + escapeHtml(d.department) + '</span>' +
              '<strong>' + d.veg + '</strong>' +
            '</button>';
          }).join('') +
        '</div>';

      vegBox.querySelectorAll('[data-veg-dept]').forEach(function (btn) {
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
  }

  // ==================== STATUS TABS & PERSONNEL TABLE ====================
  function renderStatusTabs() {
    const validCount = getValidRecords().length;
    const dupCount = state.enrichedRecords.filter(function (r) { return !r.isExcluded && r.dupType !== 'none'; }).length;
    const allCount = state.enrichedRecords.length;

    $('tab-count-active').textContent = String(validCount);
    $('tab-count-dup').textContent = String(dupCount);
    $('tab-count-all').textContent = String(allCount);

    document.querySelectorAll('[data-status-tab]').forEach(function (btn) {
      const val = btn.getAttribute('data-status-tab');
      const isActive = state.filters.status === val;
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
      if (key === 'timestamp') {
        return ((a.tsMs - b.tsMs) || (a.rowNumber - b.rowNumber)) * dir;
      }
      return String(a[key] || '').localeCompare(String(b[key] || ''), 'vi') * dir;
    });

    return list;
  }

  function renderStatusBadge(r) {
    if (r.isExcluded) {
      return '<span class="badge badge-excluded">HR hủy/bỏ</span>' +
        (r.hrStatus ? '<span class="row-subtext">' + escapeHtml(r.hrStatus) + '</span>' : '');
    }
    if (r.dupType === 'same-dept-older') {
      return '<span class="badge badge-dup-high">Trùng cũ (đã loại)</span>' +
        '<span class="row-subtext">' + escapeHtml(r.dupNote) + '</span>';
    }
    if (r.dupType === 'same-dept-latest') {
      return '<span class="badge badge-dup-high">Bản mới nhất</span>' +
        '<span class="row-subtext">' + escapeHtml(r.dupNote) + '</span>';
    }
    if (r.dupType === 'cross-dept') {
      return '<span class="badge badge-dup-name">Trùng tên khác phòng</span>' +
        '<span class="row-subtext">' + escapeHtml(r.dupNote) + '</span>';
    }
    return '<span class="badge badge-ok">Hợp lệ</span>' +
      (r.hrNote ? '<span class="row-subtext">' + escapeHtml(r.hrNote) + '</span>' : '');
  }

  function renderTable() {
    const filtered = getFilteredRecords();
    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    if (state.page > totalPages) state.page = totalPages;

    const start = (state.page - 1) * PAGE_SIZE;
    const slice = filtered.slice(start, start + PAGE_SIZE);

    const hasFieldFilter = Boolean(state.filters.search || state.filters.department || state.filters.role || state.filters.menu);
    $('reset-filters-btn').classList.toggle('hidden', !hasFieldFilter);

    $('filtered-summary').textContent = 'Hiển thị ' + filtered.length + ' bản ghi' +
      (hasFieldFilter ? ' khớp bộ lọc' : '');

    document.querySelectorAll('.sort-btn').forEach(function (btn) {
      const k = btn.getAttribute('data-sort');
      const ind = btn.querySelector('.sort-ind');
      if (k === state.sort.key) {
        ind.textContent = state.sort.dir === 'asc' ? 'ASC' : 'DESC';
      } else {
        ind.textContent = '';
      }
    });

    const tbody = $('personnel-tbody');
    if (!slice.length) {
      tbody.innerHTML = '<tr><td colspan="6"><div class="empty-state">Không tìm thấy nhân sự nào khớp điều kiện lọc hiện tại.</div></td></tr>';
    } else {
      tbody.innerHTML = slice.map(function (r) {
        const menuBadge = r.menu === 'Ăn chay'
          ? '<span class="badge badge-veg">Ăn chay</span>'
          : '<span class="badge badge-savory">' + escapeHtml(r.menu || '—') + '</span>';

        let rowCls = '';
        if (r.isExcluded || r.isSuperseded) rowCls = 'row-superseded';
        else if (r.dupType !== 'none') rowCls = 'row-duplicate-alert';

        return '<tr class="' + rowCls + '">' +
          '<th scope="row">' +
            escapeHtml(r.fullName || '(Chưa nhập tên)') +
            '<span class="row-subtext">Dòng #' + r.rowNumber + '</span>' +
          '</th>' +
          '<td>' + escapeHtml(r.role || '—') + '</td>' +
          '<td>' +
            escapeHtml(r.department || '—') +
            '<span class="row-subtext">' + escapeHtml(r.divisionShort) + '</span>' +
          '</td>' +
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
    const stats = getDepartmentStats(getValidRecords()).filter(function (d) {
      return d.isOfficial && d.total === 0;
    });

    const intro = $('zero-dialog-intro');
    const list = $('zero-dialog-list');
    const copyBtn = $('copy-reminder-btn');

    if (!stats.length) {
      intro.textContent = 'Toàn bộ 31 bộ phận trong cơ cấu tổ chức đều đã có nhân sự đăng ký.';
      list.innerHTML = '';
      copyBtn.disabled = true;
    } else {
      intro.textContent = 'Hiện còn ' + stats.length + ' / ' + ORG.ALL_DEPARTMENTS.length + ' đơn vị chưa ghi nhận lượt đăng ký nào:';
      list.innerHTML = stats.map(function (d) {
        return '<li><strong>' + escapeHtml(d.department) + '</strong> <span style="color:var(--ink-muted)">(' + escapeHtml(d.divisionShort) + ')</span></li>';
      }).join('');
      copyBtn.disabled = false;
    }

    $('zero-dialog').showModal();
  }

  async function copyZeroReminderText() {
    const stats = getDepartmentStats(getValidRecords()).filter(function (d) {
      return d.isOfficial && d.total === 0;
    });
    if (!stats.length) return;

    const formUrl = (state.rawPayload && state.rawPayload.meta && state.rawPayload.meta.formUrl) || CONFIG.FORM_URL;
    const lines = [
      '[NHẮC ĐĂNG KÝ] Ngày hội Lữ hành Saigontourist Travel 2027 (Hạn: trước 10/12/2026)',
      'Hiện còn ' + stats.length + ' đơn vị chưa ghi nhận lượt đăng ký:',
    ];
    stats.forEach(function (d, idx) {
      lines.push((idx + 1) + '. ' + d.department);
    });
    lines.push('');
    lines.push('Kính nhờ Anh/Chị trưởng bộ phận nhắc CBNV hoàn tất đăng ký tại: ' + formUrl);

    const text = lines.join('\n');
    try {
      await navigator.clipboard.writeText(text);
      showToast('Đã sao chép nội dung nhắc nhở.');
    } catch (e) {
      window.prompt('Sao chép nội dung nhắc nhở bên dưới:', text);
    }
  }

  // ==================== EXPORTS (CSV & 3-SHEET EXCEL .XLS) ====================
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
    const header = ['STT', 'Dòng Sheet', 'Thời gian nộp', 'Họ tên', 'Thành phần', 'Bộ phận', 'Khối', 'Thực đơn', 'Tính vào tổng', 'Ghi chú rà soát'];
    const lines = [header.map(escapeCsv).join(',')];

    rows.forEach(function (r, idx) {
      const note = [r.dupNote, r.hrStatus, r.hrNote].filter(Boolean).join(' | ');
      lines.push([
        idx + 1, r.rowNumber, formatDateTime(r.timestamp), r.fullName, r.role,
        r.department, r.divisionName, r.menu, isRecordValid(r) ? 'Có' : 'Không', note,
      ].map(escapeCsv).join(','));
    });

    downloadBlob('\uFEFF' + lines.join('\r\n'), 'NHLH27_DanhSach_' + dateStamp() + '.csv', 'text/csv;charset=utf-8;');
    showToast('Đã xuất ' + rows.length + ' bản ghi ra file CSV.');
  }

  function exportDeptMatrixCsv() {
    const stats = getDepartmentStats(getValidRecords());
    const header = ['STT', 'Khối', 'Bộ phận', 'Tổng ĐK', 'CBNV', 'CTV', 'Thử việc', 'Hưu trí', 'Ăn mặn', 'Ăn chay', 'Bàn ước tính (' + state.seatsPerTable + '/bàn)'];
    const lines = [header.map(escapeCsv).join(',')];

    stats.forEach(function (d, idx) {
      const tables = d.total > 0 ? (d.total / state.seatsPerTable).toFixed(1) : '0';
      lines.push([idx + 1, d.divisionName, d.department, d.total, d.cbnv, d.ctv, d.thuviec, d.huutri, d.savory, d.veg, tables].map(escapeCsv).join(','));
    });

    downloadBlob('\uFEFF' + lines.join('\r\n'), 'NHLH27_MaTranBoPhan_' + dateStamp() + '.csv', 'text/csv;charset=utf-8;');
    showToast('Đã xuất Ma trận 31 Bộ phận (.csv).');
  }

  function buildXmlSheet(name, headers, rows) {
    const headerCells = headers.map(function (h) {
      return '<Cell ss:StyleID="Header"><Data ss:Type="String">' + escapeXml(h) + '</Data></Cell>';
    }).join('');

    const bodyRows = rows.map(function (row) {
      const cells = row.map(function (val) {
        const isNum = typeof val === 'number' && !isNaN(val);
        return '<Cell><Data ss:Type="' + (isNum ? 'Number' : 'String') + '">' + escapeXml(isNum ? val : (val == null ? '' : val)) + '</Data></Cell>';
      }).join('');
      return '<Row>' + cells + '</Row>';
    }).join('');

    return '<Worksheet ss:Name="' + escapeXml(name) + '"><Table>' +
      '<Row>' + headerCells + '</Row>' + bodyRows +
      '</Table></Worksheet>';
  }

  function exportMultiSheetExcel() {
    const valid = getValidRecords();
    const deptStats = getDepartmentStats(valid);
    const savory = valid.filter(function (r) { return r.menu === 'Ăn mặn'; }).length;
    const veg = valid.filter(function (r) { return r.menu === 'Ăn chay'; }).length;

    const sheet1Rows = valid.map(function (r, idx) {
      return [
        idx + 1, r.rowNumber, formatDateTime(r.timestamp), r.fullName, r.role,
        r.department, r.divisionName, r.menu, [r.dupNote, r.hrNote].filter(Boolean).join(' | '),
      ];
    });

    const sheet2Rows = deptStats.map(function (d, idx) {
      return [
        idx + 1, d.divisionName, d.department, d.total, d.cbnv, d.ctv, d.thuviec, d.huutri,
        d.savory, d.veg, d.total > 0 ? Number((d.total / state.seatsPerTable).toFixed(1)) : 0,
      ];
    });

    const sheet3Rows = [
      ['Ăn mặn', savory, formatPercent(savory, valid.length), Math.ceil(savory / state.seatsPerTable)],
      ['Ăn chay', veg, formatPercent(veg, valid.length), veg > 0 ? Math.ceil(veg / state.seatsPerTable) : 0],
      ['TỔNG CỘNG', valid.length, '100%', Math.ceil(savory / state.seatsPerTable) + (veg > 0 ? Math.ceil(veg / state.seatsPerTable) : 0)],
      ['', '', '', ''],
      ['CHI TIẾT SUẤT ĂN CHAY THEO BỘ PHẬN', 'Số suất', '', ''],
    ];

    deptStats.filter(function (d) { return d.veg > 0; }).forEach(function (d) {
      sheet3Rows.push([d.department, d.veg, d.divisionShort, '']);
    });

    const xml =
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<?mso-application progid="Excel.Sheet"?>\n' +
      '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" ' +
      'xmlns:o="urn:schemas-microsoft-com:office:office" ' +
      'xmlns:x="urn:schemas-microsoft-com:office:excel" ' +
      'xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">\n' +
      '<Styles>' +
        '<Style ss:ID="Header"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#9B1C1C" ss:Pattern="Solid"/></Style>' +
      '</Styles>' +
      buildXmlSheet('Danh sach hop le', ['STT', 'Dòng Sheet', 'Thời gian', 'Họ tên', 'Thành phần', 'Bộ phận', 'Khối', 'Thực đơn', 'Ghi chú'], sheet1Rows) +
      buildXmlSheet('Ma tran 31 bo phan', ['STT', 'Khối', 'Bộ phận', 'Tổng ĐK', 'CBNV', 'CTV', 'Thử việc', 'Hưu trí', 'Ăn mặn', 'Ăn chay', 'Bàn (' + state.seatsPerTable + '/bàn)'], sheet2Rows) +
      buildXmlSheet('Tong hop dat tiec', ['Hạng mục', 'Số lượng', 'Tỷ lệ / Khối', 'Số bàn ước tính'], sheet3Rows) +
      '</Workbook>';

    downloadBlob(xml, 'NHLH27_BaoCaoBTC_' + dateStamp() + '.xls', 'application/vnd.ms-excel;charset=utf-8;');
    showToast('Đã xuất file Excel 3 sheet cho Ban Tổ Chức.');
  }

  // ==================== EVENT LISTENERS ====================
  function bindEvents() {
    $('auth-form').addEventListener('submit', async function (e) {
      e.preventDefault();
      const errBox = $('auth-error');
      const submitBtn = $('auth-submit-btn');
      const pin = $('pin-input').value.trim();
      const apiUrl = $('auth-api-url').value.trim() || state.apiUrl;

      errBox.classList.add('hidden');
      submitBtn.disabled = true;
      submitBtn.querySelector('span').textContent = 'Đang xác thực và tải dữ liệu...';

      try {
        await fetchLiveData(apiUrl, pin, false);
      } catch (err) {
        errBox.textContent = err && err.message ? err.message : 'Không thể kết nối tới Google Apps Script.';
        errBox.classList.remove('hidden');
        if (!apiUrl) $('auth-api-details').open = true;
      } finally {
        submitBtn.disabled = false;
        submitBtn.querySelector('span').textContent = 'Đăng nhập xem báo cáo';
      }
    });

    $('enter-demo-btn').addEventListener('click', enterDemoMode);
    $('demo-switch-live-btn').addEventListener('click', lockDashboard);
    $('lock-btn').addEventListener('click', lockDashboard);

    $('refresh-btn').addEventListener('click', async function () {
      if (state.mode === 'demo') {
        enterDemoMode();
        return;
      }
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

    // Department view mode toggle (Chart vs BTC Matrix)
    $('view-chart-btn').addEventListener('click', function () {
      state.deptViewMode = 'chart';
      const v = getValidRecords();
      renderDepartmentSection(v, getDepartmentStats(v));
    });
    $('view-matrix-btn').addEventListener('click', function () {
      state.deptViewMode = 'matrix';
      const v = getValidRecords();
      renderDepartmentSection(v, getDepartmentStats(v));
    });

    // Inline banquet table-size stepper
    function adjustSeats(delta) {
      state.seatsPerTable = Math.max(6, Math.min(16, state.seatsPerTable + delta));
      localStorage.setItem(STORAGE_KEYS.SEATS, String(state.seatsPerTable));
      renderAll();
    }
    $('seats-dec-btn').addEventListener('click', function () { adjustSeats(-1); });
    $('seats-inc-btn').addEventListener('click', function () { adjustSeats(1); });

    // Clickable KPI shortcuts
    function bindClickableCard(id, handler) {
      const el = $(id);
      el.addEventListener('click', handler);
      el.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handler();
        }
      });
    }

    bindClickableCard('kpi-menu-card', function () {
      $('catering-section').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    bindClickableCard('kpi-coverage-card', openZeroDialog);
    bindClickableCard('kpi-dup-card', function () {
      state.filters.status = 'duplicates';
      state.page = 1;
      renderStatusTabs();
      renderTable();
      $('directory-section').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    // Modals
    $('open-export-btn').addEventListener('click', function () { $('export-dialog').showModal(); });
    $('open-zero-btn').addEventListener('click', openZeroDialog);
    $('copy-reminder-btn').addEventListener('click', copyZeroReminderText);

    // Export actions
    $('export-filtered-csv-btn').addEventListener('click', exportFilteredCsv);
    $('do-export-excel-btn').addEventListener('click', function () {
      exportMultiSheetExcel();
      $('export-dialog').close();
    });
    $('do-export-csv-filtered-btn').addEventListener('click', function () {
      exportFilteredCsv();
      $('export-dialog').close();
    });
    $('do-export-csv-dept-btn').addEventListener('click', function () {
      exportDeptMatrixCsv();
      $('export-dialog').close();
    });
    $('do-print-btn').addEventListener('click', function () {
      $('export-dialog').close();
      window.print();
    });

    // Status tabs
    document.querySelectorAll('[data-status-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.filters.status = btn.getAttribute('data-status-tab');
        state.page = 1;
        renderStatusTabs();
        renderTable();
      });
    });

    // Filter controls
    $('search-input').addEventListener('input', function (e) {
      state.filters.search = e.target.value;
      state.page = 1;
      renderTable();
    });

    $('filter-dept').addEventListener('change', function (e) {
      state.filters.department = e.target.value;
      state.page = 1;
      renderAll();
    });

    $('filter-role').addEventListener('change', function (e) {
      state.filters.role = e.target.value;
      state.page = 1;
      renderAll();
    });

    $('filter-menu').addEventListener('change', function (e) {
      state.filters.menu = e.target.value;
      state.page = 1;
      renderAll();
    });

    $('reset-filters-btn').addEventListener('click', function () {
      state.filters.search = '';
      state.filters.department = '';
      state.filters.role = '';
      state.filters.menu = '';
      state.page = 1;
      syncFilterInputs();
      renderAll();
    });

    // Sorting
    document.querySelectorAll('.sort-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const key = btn.getAttribute('data-sort');
        if (state.sort.key === key) {
          state.sort.dir = state.sort.dir === 'asc' ? 'desc' : 'asc';
        } else {
          state.sort.key = key;
          state.sort.dir = key === 'timestamp' ? 'desc' : 'asc';
        }
        renderTable();
      });
    });

    // Pagination
    $('prev-page-btn').addEventListener('click', function () {
      if (state.page > 1) {
        state.page -= 1;
        renderTable();
      }
    });
    $('next-page-btn').addEventListener('click', function () {
      state.page += 1;
      renderTable();
    });
  }

  // ==================== INIT ====================
  async function init() {
    loadSavedSettings();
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
