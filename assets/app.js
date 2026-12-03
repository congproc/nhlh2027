(function () {
  'use strict';

  const CONFIG = window.NHLH27_CONFIG || {};
  const ORG = window.NHLH27_ORG;

  const STORAGE_KEYS = {
    API_URL: 'nhlh27_api_url',
    SEATS: 'nhlh27_seats_per_table',
    REFRESH_MIN: 'nhlh27_refresh_minutes',
    PIN_SESSION: 'nhlh27_hr_pin',
    MODE_SESSION: 'nhlh27_mode',
  };

  const PAGE_SIZE = 30;

  const state = {
    mode: null, // 'live' | 'demo'
    pin: '',
    apiUrl: '',
    seatsPerTable: Number(CONFIG.SEATS_PER_TABLE) || 10,
    refreshMinutes: Number(CONFIG.AUTO_REFRESH_MINUTES) || 5,
    dedupeEnabled: true,
    rawPayload: null,
    enrichedRecords: [],
    quotas: {},
    activeDivisionChip: 'ALL',
    filters: {
      search: '',
      division: '',
      department: '',
      role: '',
      menu: '',
      status: '',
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
    // Chuyển theo múi giờ Việt Nam UTC+7
    const vn = new Date(d.getTime() + 7 * 3600 * 1000);
    const yyyy = vn.getUTCFullYear();
    const mm = String(vn.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(vn.getUTCDate()).padStart(2, '0');
    return yyyy + '-' + mm + '-' + dd;
  }

  function formatShortDate(dateKey) {
    if (!dateKey) return '';
    const parts = dateKey.split('-');
    return parts.length === 3 ? parts[2] + '/' + parts[1] : dateKey;
  }

  function formatPercent(part, total) {
    if (!total) return '0%';
    return Math.round((part / total) * 1000) / 10 + '%';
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
    const now = Date.now();
    const diffMs = target - now;
    if (diffMs <= 0) {
      return 'Đã hết hạn đăng ký (10/12/2026)';
    }
    const days = Math.floor(diffMs / 86400000);
    const hours = Math.floor((diffMs % 86400000) / 3600000);
    if (days >= 1) {
      return 'Còn ' + days + ' ngày ' + hours + ' giờ (Hạn: 10/12/2026)';
    }
    return 'Còn ' + hours + ' giờ trước hạn 10/12/2026';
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

  // ==================== SETTINGS & PERSISTENCE ====================
  function loadSavedSettings() {
    const savedUrl = localStorage.getItem(STORAGE_KEYS.API_URL);
    state.apiUrl = (savedUrl != null && savedUrl.trim() !== '') ? savedUrl.trim() : String(CONFIG.API_URL || '').trim();

    const savedSeats = Number(localStorage.getItem(STORAGE_KEYS.SEATS));
    if (savedSeats >= 4 && savedSeats <= 20) state.seatsPerTable = savedSeats;

    const savedRefresh = localStorage.getItem(STORAGE_KEYS.REFRESH_MIN);
    if (savedRefresh !== null && !isNaN(Number(savedRefresh))) {
      state.refreshMinutes = Math.max(0, Math.min(60, Number(savedRefresh)));
    }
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
        dupType: 'none', // 'none' | 'same-dept-latest' | 'same-dept-older' | 'cross-dept'
        dupGroupSize: 1,
        dupNote: '',
      };
    });

    // Gom nhóm bản ghi chưa bị HR đánh dấu hủy để tìm trùng lặp
    const nonExcluded = list.filter(function (r) { return !r.isExcluded && r.normName; });

    // 1. Trùng cùng Họ tên + cùng Bộ phận (độ tin cậy cao)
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
      latest.dupNote = 'Nộp ' + group.length + ' lần (đang giữ bản mới nhất)';

      for (let i = 0; i < group.length - 1; i++) {
        group[i].isSuperseded = true;
        group[i].dupType = 'same-dept-older';
        group[i].dupGroupSize = group.length;
        group[i].dupNote = 'Trùng với dòng #' + latest.rowNumber + (group[i].menu !== latest.menu ? ' (đổi sang ' + latest.menu + ')' : '');
      }
    });

    // 2. Trùng Họ tên nhưng KHÁC Bộ phận (cảnh báo nhẹ để HR kiểm tra)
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
          r.dupNote = 'Trùng tên ở ' + distinctDepts.size + ' bộ phận khác nhau';
        }
      });
    });

    return list;
  }

  function isRecordCounted(r) {
    if (r.isExcluded) return false;
    if (state.dedupeEnabled && r.isSuperseded) return false;
    return true;
  }

  function getCountedRecords() {
    return state.enrichedRecords.filter(isRecordCounted);
  }

  function getDepartmentStats(countedRecords) {
    const map = new Map();

    // Khởi tạo đủ 31 bộ phận chính thức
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
        otherMenu: 0,
        quota: Number(state.quotas[dept]) || 0,
        isOfficial: true,
      });
    });

    // Cộng dồn dữ liệu (bao gồm cả bộ phận cũ/ngoài danh sách nếu phát sinh)
    countedRecords.forEach(function (r) {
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
          otherMenu: 0,
          quota: Number(state.quotas[dept]) || 0,
          isOfficial: false,
        });
      }
      const stat = map.get(dept);
      stat.total += 1;
      if (r.menu === 'Ăn mặn') stat.savory += 1;
      else if (r.menu === 'Ăn chay') stat.veg += 1;
      else stat.otherMenu += 1;
    });

    return Array.from(map.values());
  }

  // ==================== API FETCHING ====================
  async function fetchLiveData(apiUrl, pin, silent) {
    const cleanUrl = String(apiUrl || '').trim();
    const cleanPin = String(pin || '').trim();
    if (!cleanUrl) {
      throw new Error('Chưa cấu hình Google Apps Script Web App URL. Hãy mở mục "Cấu hình Google Apps Script API URL" hoặc cập nhật file config.js.');
    }
    if (!cleanPin) {
      throw new Error('Vui lòng nhập mã PIN HR.');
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
        'Hãy vào Apps Script → Deploy → Manage deployments → Edit (hình cây bút) → ' +
        'đặt "Execute as: Me" và "Who has access: Anyone" (KHÔNG chọn "Only myself" hoặc "Anyone with a Google account"), rồi nhấn Deploy.'
      );
    }

    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch (e) {
      if (text.indexOf('accounts.google.com') !== -1 || text.indexOf('<!DOCTYPE html') !== -1) {
        throw new Error('Apps Script chưa mở quyền truy cập "Anyone". Hãy vào Deploy > Manage deployments và chọn "Who has access: Anyone".');
      }
      throw new Error('Phản hồi từ Apps Script không phải JSON hợp lệ (HTTP ' + res.status + ').');
    }

    if (!json.ok) {
      throw new Error(json.message || 'Không thể xác thực mã PIN HR.');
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
      showToast('Đã đồng bộ ' + (json.records ? json.records.length : 0) + ' lượt đăng ký từ Google Sheet.');
    }
  }

  function enterDemoMode() {
    state.mode = 'demo';
    state.pin = '';
    sessionStorage.setItem(STORAGE_KEYS.MODE_SESSION, 'demo');
    sessionStorage.removeItem(STORAGE_KEYS.PIN_SESSION);
    clearInterval(state.refreshTimerId);

    const payload = ORG.generateDemoPayload();
    applyPayload(payload);
    showToast('Đang xem dữ liệu mẫu (Demo).');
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

  // ==================== FILTER DROPDOWNS ====================
  function populateFilterDropdowns() {
    const divSel = $('filter-division');
    const deptSel = $('filter-dept');
    const roleSel = $('filter-role');

    const prevDiv = state.filters.division;
    const prevDept = state.filters.department;
    const prevRole = state.filters.role;

    divSel.innerHTML = '<option value="">Tất cả Khối</option>' +
      ORG.DIVISIONS.map(function (d) {
        return '<option value="' + escapeHtml(d.id) + '">' + escapeHtml(d.name) + '</option>';
      }).join('');

    const allDeptNames = Array.from(new Set(
      ORG.ALL_DEPARTMENTS.concat(state.enrichedRecords.map(function (r) { return r.department; }).filter(Boolean))
    ));
    deptSel.innerHTML = '<option value="">Tất cả Bộ phận (' + allDeptNames.length + ')</option>' +
      allDeptNames.map(function (name) {
        return '<option value="' + escapeHtml(name) + '">' + escapeHtml(name) + '</option>';
      }).join('');

    const allRoleNames = Array.from(new Set(
      ORG.ROLES.map(function (r) { return r.value; }).concat(state.enrichedRecords.map(function (r) { return r.role; }).filter(Boolean))
    ));
    roleSel.innerHTML = '<option value="">Tất cả Thành phần</option>' +
      allRoleNames.map(function (name) {
        return '<option value="' + escapeHtml(name) + '">' + escapeHtml(name) + '</option>';
      }).join('');

    divSel.value = prevDiv;
    deptSel.value = prevDept;
    roleSel.value = prevRole;
  }

  // ==================== RENDERING ====================
  function renderAll() {
    const counted = getCountedRecords();
    const deptStats = getDepartmentStats(counted);

    renderHeaderAndStatus(counted);
    renderKpis(counted, deptStats);
    renderDivisionChips(deptStats);
    renderDepartmentBreakdown(deptStats);
    renderMenuChart(counted);
    renderRoleBreakdown(counted);
    renderDailyTrend(counted);
    renderTable();
  }

  function renderHeaderAndStatus() {
    const isDemo = state.mode === 'demo';
    $('demo-ribbon').classList.toggle('hidden', !isDemo);

    const pill = $('source-pill');
    pill.className = 'pill ' + (isDemo ? 'pill-demo' : 'pill-live');
    pill.innerHTML = '<span class="dot"></span> ' + (isDemo ? 'Chế độ Demo' : 'Dữ liệu trực tiếp');

    $('deadline-pill').textContent = getDeadlineText();
    $('last-sync-text').textContent = formatDateTime(state.rawPayload && state.rawPayload.generatedAt);

    const meta = (state.rawPayload && state.rawPayload.meta) || {};
    $('sheet-source-text').textContent = meta.spreadsheetName
      ? ' · Nguồn: ' + meta.spreadsheetName + (meta.responseSheetName ? ' (' + meta.responseSheetName + ')' : '')
      : '';
  }

  function renderKpis(counted, deptStats) {
    const total = counted.length;
    const rawTotal = state.enrichedRecords.length;
    const savory = counted.filter(function (r) { return r.menu === 'Ăn mặn'; }).length;
    const veg = counted.filter(function (r) { return r.menu === 'Ăn chay'; }).length;

    const officialStats = deptStats.filter(function (d) { return d.isOfficial; });
    const coveredDepts = officialStats.filter(function (d) { return d.total > 0; }).length;
    const zeroDepts = officialStats.filter(function (d) { return d.total === 0; });

    const totalQuota = officialStats.reduce(function (sum, d) { return sum + d.quota; }, 0);
    const dupRecords = state.enrichedRecords.filter(function (r) { return !r.isExcluded && r.dupType !== 'none'; });
    const supersededCount = state.enrichedRecords.filter(function (r) { return !r.isExcluded && r.isSuperseded; }).length;

    const todayKey = formatDateKey(new Date().toISOString());
    const todayCount = counted.filter(function (r) { return r.dateKey === todayKey; }).length;

    $('kpi-total').textContent = total.toLocaleString('vi-VN');
    let totalSub = rawTotal + ' lượt nộp gốc';
    if (todayCount > 0) totalSub += ' · +' + todayCount + ' hôm nay';
    if (totalQuota > 0) totalSub += ' · ' + formatPercent(total, totalQuota) + ' định mức (' + totalQuota + ')';
    $('kpi-total-sub').textContent = totalSub;

    $('kpi-savory').textContent = savory.toLocaleString('vi-VN');
    $('kpi-savory-sub').textContent = formatPercent(savory, total) + ' · ~' + Math.ceil(savory / state.seatsPerTable) + ' bàn (' + state.seatsPerTable + ' khách/bàn)';

    $('kpi-veg').textContent = veg.toLocaleString('vi-VN');
    $('kpi-veg-sub').textContent = formatPercent(veg, total) + ' · ~' + Math.ceil(veg / state.seatsPerTable) + ' bàn (' + state.seatsPerTable + ' khách/bàn)';

    $('kpi-coverage').textContent = coveredDepts + ' / ' + officialStats.length;
    $('kpi-coverage-sub').textContent = zeroDepts.length > 0
      ? zeroDepts.length + ' bộ phận chưa có lượt đăng ký'
      : '100% bộ phận đã tham gia đăng ký!';
    $('zero-count-badge').textContent = String(zeroDepts.length);

    $('kpi-dup').textContent = String(dupRecords.length);
    $('kpi-dup-sub').textContent = supersededCount > 0
      ? supersededCount + ' bản trùng cũ ' + (state.dedupeEnabled ? '(đã tự loại khỏi tổng)' : '(đang tính vào tổng)')
      : 'Không phát hiện trùng lặp';
  }

  function renderDivisionChips(deptStats) {
    const container = $('division-chips');
    const divCounts = {};
    let totalAll = 0;
    deptStats.forEach(function (d) {
      totalAll += d.total;
      divCounts[d.divisionId] = (divCounts[d.divisionId] || 0) + d.total;
    });

    const items = [{ id: 'ALL', label: 'Tất cả (' + totalAll + ')' }].concat(
      ORG.DIVISIONS.map(function (div) {
        return { id: div.id, label: div.shortName + ' (' + (divCounts[div.id] || 0) + ')' };
      })
    );

    if (divCounts.khac > 0) {
      items.push({ id: 'khac', label: 'Khác (' + divCounts.khac + ')' });
    }

    container.innerHTML = items.map(function (item) {
      const pressed = state.activeDivisionChip === item.id;
      return '<button type="button" class="chip" data-div-chip="' + escapeHtml(item.id) + '" aria-pressed="' + pressed + '">' +
        escapeHtml(item.label) + '</button>';
    }).join('');

    container.querySelectorAll('[data-div-chip]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.activeDivisionChip = btn.getAttribute('data-div-chip');
        renderDepartmentBreakdown(getDepartmentStats(getCountedRecords()));
        renderDivisionChips(getDepartmentStats(getCountedRecords()));
      });
    });
  }

  function renderDepartmentBreakdown(deptStats) {
    const container = $('dept-list');
    const visible = deptStats.filter(function (d) {
      return state.activeDivisionChip === 'ALL' || d.divisionId === state.activeDivisionChip;
    });

    // Sắp xếp: ưu tiên số lượng giảm dần, riêng bộ phận 0 nằm cuối (hoặc dễ nhìn thấy bằng màu vàng)
    visible.sort(function (a, b) {
      if (b.total !== a.total) return b.total - a.total;
      return a.department.localeCompare(b.department, 'vi');
    });

    const maxCount = Math.max(1, visible.reduce(function (m, d) {
      return Math.max(m, d.total, d.quota);
    }, 0));

    if (!visible.length) {
      container.innerHTML = '<div class="empty-state">Không có bộ phận nào trong nhóm này.</div>';
      return;
    }

    container.innerHTML = visible.map(function (d) {
      const isSelected = state.filters.department === d.department;
      const isZero = d.total === 0;
      const savoryPct = (d.savory / maxCount) * 100;
      const vegPct = (d.veg / maxCount) * 100;
      const otherPct = (d.otherMenu / maxCount) * 100;

      let quotaBadge = '';
      if (d.quota > 0) {
        const pct = Math.round((d.total / d.quota) * 100);
        const qClass = isZero ? 'is-zero' : (pct >= 80 ? 'is-complete' : '');
        quotaBadge = '<span class="dept-quota ' + qClass + '" title="Định mức: ' + d.quota + ' nhân sự">' +
          d.total + '/' + d.quota + ' (' + pct + '%)</span>';
      } else if (isZero) {
        quotaBadge = '<span class="dept-quota is-zero">Chưa ĐK</span>';
      }

      const cls = 'dept-row' + (isZero ? ' is-zero' : '') + (isSelected ? ' is-selected' : '');
      return '<button type="button" class="' + cls + '" data-dept-pick="' + escapeHtml(d.department) + '"' +
        ' title="' + escapeHtml(d.department) + ': ' + d.total + ' người (' + d.savory + ' mặn, ' + d.veg + ' chay)">' +
        '<span class="dept-name-wrap">' +
          '<span class="dept-name">' + escapeHtml(d.department) + '</span>' +
          '<span class="dept-div-tag">' + escapeHtml(d.divisionShort) + ' · ' + d.savory + ' mặn / ' + d.veg + ' chay</span>' +
        '</span>' +
        '<span class="bar-track" aria-hidden="true">' +
          '<span class="bar-seg-savory" style="width:' + savoryPct.toFixed(1) + '%"></span>' +
          '<span class="bar-seg-veg" style="width:' + vegPct.toFixed(1) + '%"></span>' +
          (otherPct > 0 ? '<span style="background:#9ca3af;height:100%;width:' + otherPct.toFixed(1) + '%"></span>' : '') +
        '</span>' +
        '<span class="dept-metrics">' +
          '<span class="dept-count">' + d.total + '</span>' +
          quotaBadge +
        '</span>' +
      '</button>';
    }).join('');

    container.querySelectorAll('[data-dept-pick]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const dept = btn.getAttribute('data-dept-pick');
        state.filters.department = state.filters.department === dept ? '' : dept;
        state.filters.division = '';
        state.page = 1;
        syncFilterInputs();
        renderAll();
        $('directory-section').scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
  }

  function renderMenuChart(counted) {
    const container = $('menu-chart-container');
    const total = counted.length;
    const savory = counted.filter(function (r) { return r.menu === 'Ăn mặn'; }).length;
    const veg = counted.filter(function (r) { return r.menu === 'Ăn chay'; }).length;

    const r = 56;
    const circ = 2 * Math.PI * r;
    const savoryLen = total ? (savory / total) * circ : 0;
    const vegLen = total ? (veg / total) * circ : 0;

    const estTables = Math.ceil(total / state.seatsPerTable);

    container.innerHTML =
      '<div class="donut-layout">' +
        '<svg class="donut-svg" viewBox="0 0 156 156" role="img" aria-label="Biểu đồ tỷ lệ Ăn mặn và Ăn chay">' +
          '<circle cx="78" cy="78" r="' + r + '" fill="none" stroke="#efe6e3" stroke-width="20"></circle>' +
          (savoryLen > 0
            ? '<circle cx="78" cy="78" r="' + r + '" fill="none" stroke="#9A0F0F" stroke-width="20" ' +
              'stroke-dasharray="' + savoryLen.toFixed(2) + ' ' + circ.toFixed(2) + '" transform="rotate(-90 78 78)"></circle>'
            : '') +
          (vegLen > 0
            ? '<circle cx="78" cy="78" r="' + r + '" fill="none" stroke="#1B7A4B" stroke-width="20" ' +
              'stroke-dasharray="' + vegLen.toFixed(2) + ' ' + circ.toFixed(2) + '" ' +
              'stroke-dashoffset="' + (-savoryLen).toFixed(2) + '" transform="rotate(-90 78 78)"></circle>'
            : '') +
          '<text x="78" y="74" text-anchor="middle" font-size="24" font-weight="800" fill="#1F1717">' + total + '</text>' +
          '<text x="78" y="94" text-anchor="middle" font-size="11" fill="#655757">người tham dự</text>' +
        '</svg>' +
        '<div class="legend-stack">' +
          '<button type="button" class="legend-item" data-menu-pick="Ăn mặn">' +
            '<span class="legend-left"><span class="swatch" style="background:#9A0F0F"></span><strong>Ăn mặn</strong></span>' +
            '<span><strong>' + savory + '</strong> (' + formatPercent(savory, total) + ')</span>' +
          '</button>' +
          '<button type="button" class="legend-item" data-menu-pick="Ăn chay">' +
            '<span class="legend-left"><span class="swatch" style="background:#1B7A4B"></span><strong>Ăn chay</strong></span>' +
            '<span><strong>' + veg + '</strong> (' + formatPercent(veg, total) + ')</span>' +
          '</button>' +
        '</div>' +
      '</div>' +
      '<div class="catering-note">' +
        '<span>Ước tính đặt tiệc (' + state.seatsPerTable + ' khách/bàn):</span>' +
        '<strong>~' + estTables + ' bàn (' + Math.ceil(savory / state.seatsPerTable) + ' mặn · ' + Math.ceil(veg / state.seatsPerTable) + ' chay)</strong>' +
      '</div>';

    container.querySelectorAll('[data-menu-pick]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const menu = btn.getAttribute('data-menu-pick');
        state.filters.menu = state.filters.menu === menu ? '' : menu;
        state.page = 1;
        syncFilterInputs();
        renderTable();
        $('directory-section').scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
  }

  function renderRoleBreakdown(counted) {
    const container = $('role-list');
    const total = counted.length;
    const counts = new Map();
    ORG.ROLES.forEach(function (r) { counts.set(r.value, 0); });

    counted.forEach(function (rec) {
      const k = rec.role || '(Chưa chọn)';
      counts.set(k, (counts.get(k) || 0) + 1);
    });

    const colorMap = {};
    ORG.ROLES.forEach(function (r) { colorMap[r.value] = r.color; });

    const rows = Array.from(counts.entries());
    container.innerHTML = rows.map(function (entry) {
      const roleName = entry[0];
      const count = entry[1];
      const pct = total ? (count / total) * 100 : 0;
      const color = colorMap[roleName] || '#6b7280';

      return '<button type="button" class="role-item" data-role-pick="' + escapeHtml(roleName) + '">' +
        '<div class="role-head">' +
          '<span class="role-label">' + escapeHtml(roleName) + '</span>' +
          '<span class="role-val"><strong>' + count + '</strong> (' + formatPercent(count, total) + ')</span>' +
        '</div>' +
        '<div class="role-bar-bg">' +
          '<div class="role-bar-fill" style="width:' + pct.toFixed(1) + '%;background:' + color + '"></div>' +
        '</div>' +
      '</button>';
    }).join('');

    container.querySelectorAll('[data-role-pick]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const role = btn.getAttribute('data-role-pick');
        state.filters.role = state.filters.role === role ? '' : role;
        state.page = 1;
        syncFilterInputs();
        renderTable();
        $('directory-section').scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
  }

  function renderDailyTrend(counted) {
    const container = $('trend-chart-container');
    const byDate = new Map();
    counted.forEach(function (r) {
      if (!r.dateKey) return;
      byDate.set(r.dateKey, (byDate.get(r.dateKey) || 0) + 1);
    });

    const dates = Array.from(byDate.keys()).sort();
    if (!dates.length) {
      container.innerHTML = '<div class="empty-state">Chưa có dữ liệu đăng ký để vẽ biểu đồ tiến độ.</div>';
      return;
    }

    let running = 0;
    const points = dates.map(function (d) {
      const count = byDate.get(d);
      running += count;
      return { dateKey: d, label: formatShortDate(d), count: count, cumulative: running };
    });

    const maxDaily = Math.max(1, points.reduce(function (m, p) { return Math.max(m, p.count); }, 0));
    const width = Math.max(640, points.length * 76);
    const height = 190;
    const padL = 36;
    const padR = 24;
    const padT = 26;
    const padB = 34;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;
    const slotW = plotW / points.length;
    const barW = Math.min(44, Math.max(18, slotW * 0.52));

    const barsSvg = points.map(function (p, i) {
      const cx = padL + i * slotW + slotW / 2;
      const bh = (p.count / maxDaily) * plotH;
      const bx = cx - barW / 2;
      const by = padT + (plotH - bh);

      return '<g>' +
        '<title>' + p.label + ': +' + p.count + ' đăng ký (Lũy kế: ' + p.cumulative + ')</title>' +
        '<rect x="' + bx.toFixed(1) + '" y="' + by.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + Math.max(2, bh).toFixed(1) + '" rx="6" fill="#9A0F0F" fill-opacity="0.88"></rect>' +
        '<text x="' + cx.toFixed(1) + '" y="' + (by - 6).toFixed(1) + '" text-anchor="middle" font-size="11" font-weight="700" fill="#1F1717">' + p.count + '</text>' +
        '<text x="' + cx.toFixed(1) + '" y="' + (height - 12).toFixed(1) + '" text-anchor="middle" font-size="11" fill="#655757">' + p.label + '</text>' +
      '</g>';
    }).join('');

    $('trend-subtitle').textContent = 'Tổng ' + points.length + ' ngày có phát sinh đăng ký · Lũy kế hiện tại: ' + running + ' người hợp lệ';

    container.innerHTML =
      '<svg class="trend-svg" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="Biểu đồ số lượt đăng ký theo ngày">' +
        '<line x1="' + padL + '" y1="' + (padT + plotH) + '" x2="' + (width - padR) + '" y2="' + (padT + plotH) + '" stroke="#d7c7c1" stroke-width="1"></line>' +
        '<line x1="' + padL + '" y1="' + padT + '" x2="' + (width - padR) + '" y2="' + padT + '" stroke="#efe6e3" stroke-dasharray="4 4"></line>' +
        '<text x="' + (padL - 8) + '" y="' + (padT + 4) + '" text-anchor="end" font-size="10" fill="#8a7b7b">' + maxDaily + '</text>' +
        '<text x="' + (padL - 8) + '" y="' + (padT + plotH + 4) + '" text-anchor="end" font-size="10" fill="#8a7b7b">0</text>' +
        barsSvg +
      '</svg>';
  }

  // ==================== FILTERED & SORTED TABLE ====================
  function getFilteredRecords() {
    const f = state.filters;
    const normQuery = normalizeVi(f.search);

    const list = state.enrichedRecords.filter(function (r) {
      if (normQuery) {
        const hay = r.normName + ' ' + r.normDept + ' ' + normalizeVi(r.role) + ' ' + normalizeVi(r.hrNote);
        if (hay.indexOf(normQuery) === -1) return false;
      }
      if (f.division && r.divisionId !== f.division) return false;
      if (f.department && r.department !== f.department) return false;
      if (f.role && r.role !== f.role) return false;
      if (f.menu && r.menu !== f.menu) return false;

      if (f.status === 'active' && !isRecordCounted(r)) return false;
      if (f.status === 'duplicates' && (r.isExcluded || r.dupType === 'none')) return false;
      if (f.status === 'superseded' && !r.isSuperseded) return false;
      if (f.status === 'excluded' && !r.isExcluded) return false;

      return true;
    });

    const dir = state.sort.dir === 'asc' ? 1 : -1;
    const key = state.sort.key;

    list.sort(function (a, b) {
      if (key === 'timestamp') {
        return ((a.tsMs - b.tsMs) || (a.rowNumber - b.rowNumber)) * dir;
      }
      const va = String(a[key] || '');
      const vb = String(b[key] || '');
      return va.localeCompare(vb, 'vi') * dir;
    });

    return list;
  }

  function renderStatusBadge(r) {
    if (r.isExcluded) {
      return '<span class="badge badge-excluded">HR hủy/bỏ</span>' +
        (r.hrStatus ? '<span class="row-subtext">' + escapeHtml(r.hrStatus) + '</span>' : '');
    }
    if (r.dupType === 'same-dept-older') {
      return '<span class="badge badge-dup-high">Trùng cũ (dòng #' + r.rowNumber + ')</span>' +
        '<span class="row-subtext">' + escapeHtml(r.dupNote) + '</span>';
    }
    if (r.dupType === 'same-dept-latest') {
      return '<span class="badge badge-dup-high">Bản mới nhất</span>' +
        '<span class="row-subtext">' + escapeHtml(r.dupNote) + '</span>';
    }
    if (r.dupType === 'cross-dept') {
      return '<span class="badge badge-dup-name">Nghi trùng tên</span>' +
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

    const hasAnyFilter = Boolean(
      state.filters.search || state.filters.division || state.filters.department ||
      state.filters.role || state.filters.menu || state.filters.status
    );
    $('reset-filters-btn').classList.toggle('hidden', !hasAnyFilter);

    const countedInFiltered = filtered.filter(isRecordCounted).length;
    $('filtered-summary').textContent =
      'Hiển thị ' + filtered.length + ' bản ghi (' + countedInFiltered + ' hợp lệ tính tổng) / ' + state.enrichedRecords.length + ' tổng lượt nộp';
    $('table-caption').textContent =
      'Danh sách nhân sự đăng ký (' + filtered.length + ' kết quả · Trang ' + state.page + '/' + totalPages + ')';

    // Cập nhật icon sắp xếp
    document.querySelectorAll('.sort-btn').forEach(function (btn) {
      const k = btn.getAttribute('data-sort');
      const ind = btn.querySelector('.sort-ind');
      if (k === state.sort.key) {
        ind.textContent = state.sort.dir === 'asc' ? '▲' : '▼';
      } else {
        ind.textContent = '';
      }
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
        if (r.isExcluded || (state.dedupeEnabled && r.isSuperseded)) rowCls = 'row-superseded';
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

    $('page-info').textContent = 'Trang ' + state.page + ' / ' + totalPages + ' (' + filtered.length + ' dòng)';
    $('prev-page-btn').disabled = state.page <= 1;
    $('next-page-btn').disabled = state.page >= totalPages;
  }

  function syncFilterInputs() {
    $('search-input').value = state.filters.search;
    $('filter-division').value = state.filters.division;
    $('filter-dept').value = state.filters.department;
    $('filter-role').value = state.filters.role;
    $('filter-menu').value = state.filters.menu;
    $('filter-status').value = state.filters.status;
  }

  // ==================== ZERO-REGISTRATION MODAL ====================
  function openZeroDialog() {
    const stats = getDepartmentStats(getCountedRecords()).filter(function (d) {
      return d.isOfficial && d.total === 0;
    });

    const intro = $('zero-dialog-intro');
    const list = $('zero-dialog-list');
    const copyBtn = $('copy-reminder-btn');

    if (!stats.length) {
      intro.textContent = 'Tuyệt vời! Toàn bộ 31 bộ phận trong cơ cấu tổ chức đều đã có nhân sự đăng ký.';
      list.innerHTML = '';
      copyBtn.disabled = true;
    } else {
      intro.textContent = 'Hiện còn ' + stats.length + ' / ' + ORG.ALL_DEPARTMENTS.length + ' bộ phận chưa có lượt đăng ký nào tính đến lúc này:';
      list.innerHTML = stats.map(function (d) {
        return '<li><strong>' + escapeHtml(d.department) + '</strong> <span style="color:var(--text-muted)">(' + escapeHtml(d.divisionShort) + ')</span></li>';
      }).join('');
      copyBtn.disabled = false;
    }

    $('zero-dialog').showModal();
  }

  async function copyZeroReminderText() {
    const stats = getDepartmentStats(getCountedRecords()).filter(function (d) {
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
      showToast('Đã sao chép tin nhắn nhắc nhở vào clipboard!');
    } catch (e) {
      window.prompt('Sao chép nội dung nhắc nhở bên dưới:', text);
    }
  }

  // ==================== EXPORTS (CSV & MULTI-SHEET EXCEL .XLS) ====================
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
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return y + m + day;
  }

  function exportFilteredCsv() {
    const rows = getFilteredRecords();
    const header = ['STT', 'Dòng Sheet', 'Thời gian nộp', 'Họ tên', 'Thành phần', 'Bộ phận', 'Khối', 'Thực đơn', 'Tính vào tổng', 'Cảnh báo / Ghi chú'];
    const lines = [header.map(escapeCsv).join(',')];

    rows.forEach(function (r, idx) {
      const note = [r.dupNote, r.hrStatus, r.hrNote].filter(Boolean).join(' | ');
      lines.push([
        idx + 1,
        r.rowNumber,
        formatDateTime(r.timestamp),
        r.fullName,
        r.role,
        r.department,
        r.divisionName,
        r.menu,
        isRecordCounted(r) ? 'Có' : 'Không',
        note,
      ].map(escapeCsv).join(','));
    });

    downloadBlob('\uFEFF' + lines.join('\r\n'), 'NHLH27_DanhSach_' + dateStamp() + '.csv', 'text/csv;charset=utf-8;');
    showToast('Đã xuất ' + rows.length + ' dòng ra file CSV.');
  }

  function exportDeptSummaryCsv() {
    const stats = getDepartmentStats(getCountedRecords());
    const header = ['STT', 'Khối', 'Bộ phận', 'Tổng đăng ký', 'Ăn mặn', 'Ăn chay', 'Định mức', 'Tỷ lệ (%)'];
    const lines = [header.map(escapeCsv).join(',')];

    stats.forEach(function (d, idx) {
      const pct = d.quota > 0 ? Math.round((d.total / d.quota) * 1000) / 10 + '%' : '';
      lines.push([idx + 1, d.divisionName, d.department, d.total, d.savory, d.veg, d.quota || '', pct].map(escapeCsv).join(','));
    });

    downloadBlob('\uFEFF' + lines.join('\r\n'), 'NHLH27_TongHopBoPhan_' + dateStamp() + '.csv', 'text/csv;charset=utf-8;');
    showToast('Đã xuất bảng tổng hợp bộ phận (.csv).');
  }

  function buildXmlSheet(name, headers, rows) {
    const headerCells = headers.map(function (h) {
      return '<Cell ss:StyleID="Header"><Data ss:Type="String">' + escapeXml(h) + '</Data></Cell>';
    }).join('');

    const bodyRows = rows.map(function (row) {
      const cells = row.map(function (val) {
        const isNum = typeof val === 'number' && !isNaN(val);
        const type = isNum ? 'Number' : 'String';
        return '<Cell><Data ss:Type="' + type + '">' + escapeXml(isNum ? val : (val == null ? '' : val)) + '</Data></Cell>';
      }).join('');
      return '<Row>' + cells + '</Row>';
    }).join('');

    return '<Worksheet ss:Name="' + escapeXml(name) + '"><Table>' +
      '<Row>' + headerCells + '</Row>' + bodyRows +
      '</Table></Worksheet>';
  }

  function exportMultiSheetExcel() {
    const counted = getCountedRecords();
    const deptStats = getDepartmentStats(counted);

    const savory = counted.filter(function (r) { return r.menu === 'Ăn mặn'; }).length;
    const veg = counted.filter(function (r) { return r.menu === 'Ăn chay'; }).length;

    const sheet1Rows = counted.map(function (r, idx) {
      return [
        idx + 1,
        r.rowNumber,
        formatDateTime(r.timestamp),
        r.fullName,
        r.role,
        r.department,
        r.divisionName,
        r.menu,
        [r.dupNote, r.hrNote].filter(Boolean).join(' | '),
      ];
    });

    const sheet2Rows = deptStats.map(function (d, idx) {
      return [
        idx + 1,
        d.divisionName,
        d.department,
        d.total,
        d.savory,
        d.veg,
        d.quota || '',
        d.quota > 0 ? Math.round((d.total / d.quota) * 1000) / 10 + '%' : '',
      ];
    });

    const sheet3Rows = [
      ['Ăn mặn', savory, formatPercent(savory, counted.length), Math.ceil(savory / state.seatsPerTable)],
      ['Ăn chay', veg, formatPercent(veg, counted.length), Math.ceil(veg / state.seatsPerTable)],
      ['TỔNG CỘNG', counted.length, '100%', Math.ceil(counted.length / state.seatsPerTable)],
    ];

    const xml =
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<?mso-application progid="Excel.Sheet"?>\n' +
      '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" ' +
      'xmlns:o="urn:schemas-microsoft-com:office:office" ' +
      'xmlns:x="urn:schemas-microsoft-com:office:excel" ' +
      'xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">\n' +
      '<Styles>' +
        '<Style ss:ID="Header"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#9A0F0F" ss:Pattern="Solid"/></Style>' +
      '</Styles>' +
      buildXmlSheet('Danh sach hop le', ['STT', 'Dòng Sheet', 'Thời gian', 'Họ tên', 'Thành phần', 'Bộ phận', 'Khối', 'Thực đơn', 'Ghi chú'], sheet1Rows) +
      buildXmlSheet('Tong hop bo phan', ['STT', 'Khối', 'Bộ phận', 'Tổng ĐK', 'Ăn mặn', 'Ăn chay', 'Định mức', 'Tỷ lệ (%)'], sheet2Rows) +
      buildXmlSheet('Tong hop thuc don', ['Thực đơn', 'Số lượng', 'Tỷ lệ', 'Số bàn ước tính (' + state.seatsPerTable + '/bàn)'], sheet3Rows) +
      '</Workbook>';

    downloadBlob(xml, 'NHLH27_BaoCaoHR_' + dateStamp() + '.xls', 'application/vnd.ms-excel;charset=utf-8;');
    showToast('Đã xuất file Excel 3 sheet (.xls).');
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
      submitBtn.textContent = 'Đang xác thực & tải dữ liệu…';

      try {
        await fetchLiveData(apiUrl, pin, false);
      } catch (err) {
        errBox.textContent = err && err.message ? err.message : 'Không thể kết nối tới Google Apps Script.';
        errBox.classList.remove('hidden');
        if (!apiUrl) {
          $('auth-api-details').open = true;
        }
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Đăng nhập & tải dữ liệu trực tiếp';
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
      btn.disabled = true;
      btn.textContent = 'Đang tải…';
      try {
        await fetchLiveData(state.apiUrl, state.pin, false);
      } catch (err) {
        showToast('Lỗi đồng bộ: ' + (err.message || err));
      } finally {
        btn.disabled = false;
        btn.textContent = '↻ Làm mới';
      }
    });

    $('dedupe-toggle').addEventListener('change', function (e) {
      state.dedupeEnabled = e.target.checked;
      renderAll();
    });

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

    bindClickableCard('kpi-savory-card', function () {
      state.filters.menu = state.filters.menu === 'Ăn mặn' ? '' : 'Ăn mặn';
      state.page = 1;
      syncFilterInputs();
      renderTable();
      $('directory-section').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    bindClickableCard('kpi-veg-card', function () {
      state.filters.menu = state.filters.menu === 'Ăn chay' ? '' : 'Ăn chay';
      state.page = 1;
      syncFilterInputs();
      renderTable();
      $('directory-section').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    bindClickableCard('kpi-coverage-card', openZeroDialog);

    bindClickableCard('kpi-dup-card', function () {
      state.filters.status = state.filters.status === 'duplicates' ? '' : 'duplicates';
      state.page = 1;
      syncFilterInputs();
      renderTable();
      $('directory-section').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    // Modals
    $('open-export-btn').addEventListener('click', function () { $('export-dialog').showModal(); });
    $('open-zero-btn').addEventListener('click', openZeroDialog);
    $('copy-reminder-btn').addEventListener('click', copyZeroReminderText);

    $('open-settings-btn').addEventListener('click', function () {
      $('settings-api-url').value = state.apiUrl;
      $('settings-seats').value = String(state.seatsPerTable);
      $('settings-refresh').value = String(state.refreshMinutes);
      $('settings-dialog').showModal();
    });

    $('settings-form').addEventListener('submit', function (e) {
      e.preventDefault();
      state.apiUrl = $('settings-api-url').value.trim();
      state.seatsPerTable = Math.max(4, Math.min(20, Number($('settings-seats').value) || 10));
      state.refreshMinutes = Math.max(0, Math.min(60, Number($('settings-refresh').value) || 0));

      localStorage.setItem(STORAGE_KEYS.API_URL, state.apiUrl);
      localStorage.setItem(STORAGE_KEYS.SEATS, String(state.seatsPerTable));
      localStorage.setItem(STORAGE_KEYS.REFRESH_MIN, String(state.refreshMinutes));

      $('auth-api-url').value = state.apiUrl;
      updateAutoRefreshTimer();
      renderAll();
      $('settings-dialog').close();
      showToast('Đã lưu cài đặt.');
    });

    // Export buttons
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
      exportDeptSummaryCsv();
      $('export-dialog').close();
    });
    $('do-print-btn').addEventListener('click', function () {
      $('export-dialog').close();
      window.print();
    });

    // Filters & search
    $('search-input').addEventListener('input', function (e) {
      state.filters.search = e.target.value;
      state.page = 1;
      renderTable();
    });

    $('filter-division').addEventListener('change', function (e) {
      state.filters.division = e.target.value;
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
      renderTable();
    });

    $('filter-menu').addEventListener('change', function (e) {
      state.filters.menu = e.target.value;
      state.page = 1;
      renderTable();
    });

    $('filter-status').addEventListener('change', function (e) {
      state.filters.status = e.target.value;
      state.page = 1;
      renderTable();
    });

    $('reset-filters-btn').addEventListener('click', function () {
      state.filters = { search: '', division: '', department: '', role: '', menu: '', status: '' };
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

    // Cập nhật text sự kiện từ config.js
    if (CONFIG.EVENT_TITLE) $('event-title').textContent = CONFIG.EVENT_TITLE;
    if (CONFIG.EVENT_DATE_TEXT) $('event-date-text').textContent = CONFIG.EVENT_DATE_TEXT;
    if (CONFIG.EVENT_VENUE) $('event-venue-text').textContent = CONFIG.EVENT_VENUE;
    if (CONFIG.FORM_URL) {
      $('auth-form-link').href = CONFIG.FORM_URL;
      $('open-form-link').href = CONFIG.FORM_URL;
    }

    $('auth-countdown').textContent = getDeadlineText();
    $('auth-api-url').value = state.apiUrl;
    if (!state.apiUrl) {
      $('auth-api-details').open = true;
    }

    // Khôi phục phiên đăng nhập trong cùng tab nếu có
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
