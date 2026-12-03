(function () {
  'use strict';

  const CONFIG = window.NHLH27_CONFIG || {};
  const ORG = window.NHLH27_ORG;

  const STORAGE_KEYS = {
    SEATS: 'nhlh27_seats_per_table',
    PIN_PERSIST: 'nhlh27_hr_pin_device',
    PIN_SESSION: 'nhlh27_hr_pin',
    MODE_SESSION: 'nhlh27_mode',
  };

  const ROLE_KEYS = {
    CBNV: 'Cán bộ, nhân viên Công ty',
    CTV: 'Cộng tác viên thường xuyên của Công ty',
    THUVIEC: 'Nhân viên đang trong thời gian thử việc',
    HUUTRI: 'Cán bộ hưu trí Công ty',
  };

  const CROSS_DEPT_WINDOW_MS = 24 * 60 * 60 * 1000; // 24 giờ
  const PROXIMITY_CLUSTER_MS = 3 * 60 * 1000;       // 3 phút
  const PAGE_SIZE = 30;

  const state = {
    mode: null,
    pin: '',
    apiUrl: '',
    seatsPerTable: Number(CONFIG.SEATS_PER_TABLE) || 10,
    refreshMinutes: Number(CONFIG.AUTO_REFRESH_MINUTES) || 5,
    rawPayload: null,
    enrichedRecords: [],
    derived: {
      valid: [],
      deptStats: [],
      seatingPlan: [],
    },
    activeTab: 'overview',      // 'overview' | 'directory' | 'seating'
    deptMode: 'divisions',      // 'divisions' | 'top10' | 'all'
    drillDivision: null,        // divisionId when drilling into 1 Khối
    filters: {
      search: '',
      department: '',
      role: '',
      menu: '',
      status: 'active',
    },
    seatingFilters: {
      search: '',
      division: '',
      role: '',
      vegOnly: false,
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
  function toVietnameseTitleCase(str) {
    const clean = String(str || '').trim().replace(/\s+/g, ' ');
    if (!clean) return '';
    return clean
      .toLocaleLowerCase('vi-VN')
      .split(' ')
      .map(function (word) {
        if (!word) return '';
        return word.replace(/(^|[-/(])(\p{L})/gu, function (m, prefix, letter) {
          return prefix + letter.toLocaleUpperCase('vi-VN');
        });
      })
      .join(' ');
  }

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

  function formatShortTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return new Intl.DateTimeFormat('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(d);
  }

  function formatGap(ms) {
    const mins = Math.round(ms / 60000);
    if (mins < 1) return '<1 phút';
    if (mins < 60) return mins + ' phút';
    const hrs = Math.round((mins / 60) * 10) / 10;
    return hrs + ' giờ';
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

  function prefersReducedMotion() {
    return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function animateCounter(el, targetValue, formatter) {
    if (!el) return;
    if (el._rafId && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(el._rafId);
      el._rafId = null;
    }
    const target = Number(targetValue) || 0;
    const prev = el.dataset && el.dataset.numVal !== undefined ? Number(el.dataset.numVal) : 0;
    if (el.dataset) el.dataset.numVal = String(target);

    if (prefersReducedMotion() || typeof window.requestAnimationFrame !== 'function' || prev === target) {
      el.textContent = formatter(target);
      return;
    }

    const duration = 380;
    const startTime = performance.now();
    function step(now) {
      const progress = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      const current = Math.round(prev + (target - prev) * eased);
      el.textContent = formatter(current);
      if (progress < 1) {
        el._rafId = window.requestAnimationFrame(step);
      } else {
        el._rafId = null;
        el.textContent = formatter(target);
      }
    }
    el._rafId = window.requestAnimationFrame(step);
  }

  function debounce(fn, delayMs) {
    let timer = null;
    return function () {
      const ctx = this;
      const args = arguments;
      clearTimeout(timer);
      timer = setTimeout(function () { fn.apply(ctx, args); }, delayMs);
    };
  }

  function recomputeDerived() {
    const valid = getValidRecords();
    const deptStats = getDepartmentStats(valid);
    const seatingPlan = buildSeatingPlan(valid, state.seatsPerTable);
    state.derived = { valid: valid, deptStats: deptStats, seatingPlan: seatingPlan };
    return state.derived;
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

  // ==================== ENRICH, TITLE CASE & 24H CROSS-DEPT DEDUPE ====================
  function isHrExcluded(hrStatus) {
    const norm = normalizeVi(hrStatus);
    return Boolean(norm && /(huy|trung|bo qua|xoa|khong tham gia|cancel|exclude|skip|invalid|dup)/.test(norm));
  }

  function isHrKeepSeparate(hrStatus) {
    const norm = normalizeVi(hrStatus);
    return Boolean(norm && /(khac nguoi|giu|keep|separate|hop le)/.test(norm));
  }

  function enrichRecords(rawRecords) {
    const list = (rawRecords || []).map(function (rec, idx) {
      const rawName = String(rec.fullName || '').trim();
      const fullName = toVietnameseTitleCase(rawName);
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
        rawFullName: rawName,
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
        isKeepSeparate: isHrKeepSeparate(hrStatus),
        isSuperseded: false,
        dupType: 'none', // 'none' | 'same-dept-latest' | 'same-dept-older' | 'dept-changed-latest' | 'dept-changed-older' | 'cross-dept'
        dupNote: '',
      };
    });

    const candidates = list.filter(function (r) {
      return !r.isExcluded && !r.isKeepSeparate && r.normName;
    });

    // Pass 1: Cùng Họ tên + Cùng Bộ phận -> luôn giữ lần nộp mới nhất
    const sameDeptGroups = new Map();
    candidates.forEach(function (r) {
      const key = r.normName + '||' + r.normDept;
      if (!sameDeptGroups.has(key)) sameDeptGroups.set(key, []);
      sameDeptGroups.get(key).push(r);
    });

    sameDeptGroups.forEach(function (group) {
      if (group.length <= 1) return;
      group.sort(function (a, b) { return (a.tsMs - b.tsMs) || (a.rowNumber - b.rowNumber); });
      const latest = group[group.length - 1];
      latest.dupType = 'same-dept-latest';
      latest.dupNote = 'Nộp ' + group.length + ' lần cùng phòng (giữ bản mới nhất)';

      for (let i = 0; i < group.length - 1; i++) {
        group[i].isSuperseded = true;
        group[i].dupType = 'same-dept-older';
        group[i].dupNote = 'Trùng cũ dòng #' + latest.rowNumber + (group[i].menu !== latest.menu ? ' (đổi sang ' + latest.menu + ')' : '');
      }
    });

    // Pass 2: Cùng Họ tên + KHÁC Bộ phận (xử lý trường hợp chọn nhầm bộ phận rồi nộp lại)
    const byName = new Map();
    candidates.forEach(function (r) {
      if (r.isSuperseded) return;
      if (!byName.has(r.normName)) byName.set(r.normName, []);
      byName.get(r.normName).push(r);
    });

    byName.forEach(function (group) {
      const distinctDepts = new Set(group.map(function (r) { return r.normDept; }));
      if (distinctDepts.size <= 1) return;
      group.sort(function (a, b) { return (a.tsMs - b.tsMs) || (a.rowNumber - b.rowNumber); });

      let anyReplaced = false;
      for (let i = 0; i < group.length - 1; i++) {
        const prev = group[i];
        const next = group[i + 1];
        const gapMs = (next.tsMs && prev.tsMs) ? Math.abs(next.tsMs - prev.tsMs) : Infinity;

        if (gapMs <= CROSS_DEPT_WINDOW_MS) {
          prev.isSuperseded = true;
          prev.dupType = 'dept-changed-older';
          prev.dupNote = 'Đổi sang ' + next.department + ' sau ' + formatGap(gapMs) + ' (dòng #' + next.rowNumber + ')';

          next.dupType = 'dept-changed-latest';
          next.dupNote = 'Đổi từ ' + prev.department + ' (giữ bản mới nhất)';
          anyReplaced = true;
        }
      }

      // Nếu còn >= 2 bản sống khác phòng cách nhau > 24 giờ -> giữ cả 2 nhưng gắn cảnh báo nhẹ
      const survivors = group.filter(function (r) { return !r.isSuperseded; });
      if (survivors.length > 1) {
        survivors.forEach(function (r) {
          if (r.dupType === 'none') {
            r.dupType = 'cross-dept';
            r.dupNote = 'Trùng tên khác phòng (>24 giờ, giữ cả ' + survivors.length + ')';
          }
        });
      } else if (!anyReplaced && group.length > 1) {
        group.forEach(function (r) {
          if (r.dupType === 'none') {
            r.dupType = 'cross-dept';
            r.dupNote = 'Trùng tên khác phòng';
          }
        });
      }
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
        total: 0, savory: 0, veg: 0,
        cbnv: 0, ctv: 0, thuviec: 0, huutri: 0,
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
          total: 0, savory: 0, veg: 0,
          cbnv: 0, ctv: 0, thuviec: 0, huutri: 0,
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

  // ==================== PROXIMITY & ROLE-AWARE TABLE SEATING ====================
  function annotateProximityClusters(list, keyPrefix) {
    const sorted = list.slice().sort(function (a, b) {
      return (a.tsMs - b.tsMs) || (a.rowNumber - b.rowNumber);
    });
    let clusterIdx = 0;
    const tagged = sorted.map(function (person, i) {
      const prev = i > 0 ? sorted[i - 1] : null;
      const gapPrev = (prev && person.tsMs && prev.tsMs) ? Math.abs(person.tsMs - prev.tsMs) : Infinity;
      if (gapPrev > PROXIMITY_CLUSTER_MS) clusterIdx += 1;
      return { person: person, clusterKey: keyPrefix + '#' + clusterIdx };
    });
    const sizes = {};
    tagged.forEach(function (t) { sizes[t.clusterKey] = (sizes[t.clusterKey] || 0) + 1; });
    return tagged.map(function (t) {
      return {
        person: t.person,
        inCluster: sizes[t.clusterKey] >= 2,
        clusterSize: sizes[t.clusterKey],
      };
    });
  }

  function buildSeatingPlan(validRecords, seatsPerTable) {
    const capacity = Math.max(6, Math.min(16, Number(seatsPerTable) || 10));
    const divOrder = {};
    ORG.DIVISIONS.forEach(function (d, idx) { divOrder[d.id] = idx; });

    const fullTables = [];
    const remaindersByDiv = new Map();

    // 1. Cán bộ hưu trí: luôn xếp chung bàn riêng (Bàn Cán bộ hưu trí, ưu tiên đầu sảnh sau Ban Lãnh đạo).
    const retirees = validRecords.filter(function (r) { return r.role === ROLE_KEYS.HUUTRI; });
    const pool = validRecords.filter(function (r) { return r.role !== ROLE_KEYS.HUUTRI; });

    if (retirees.length > 0) {
      const annotatedRetirees = annotateProximityClusters(retirees, 'huutri');
      for (let i = 0; i < annotatedRetirees.length; i += capacity) {
        const chunk = annotatedRetirees.slice(i, i + capacity);
        fullTables.push({
          divisionId: 'ban-lanh-dao',
          divisionShort: 'Cán bộ hưu trí',
          divisionOrder: 0.5,
          primaryDept: 'Cán bộ hưu trí Công ty',
          cohortTag: 'Hưu trí',
          deptPart: Math.floor(i / capacity) + 1,
          isMixed: true,
          members: chunk,
        });
      }
    }

    // 2. Gom theo Bộ phận, sau đó xét Thành phần:
    //    - Bộ phận có >= 4 Cộng tác viên -> tách thành 2 nhóm tự nhiên: (CBNV + Thử việc) và (CTV)
    //    - Bộ phận có 1-3 CTV -> giữ ngồi chung cùng đơn vị (gắn nhãn CTV)
    //    - Nhân viên thử việc luôn đi cùng CBNV của phòng để dễ hòa nhập
    const byDept = new Map();
    pool.forEach(function (r) {
      const key = r.department || '(Chưa chọn)';
      if (!byDept.has(key)) byDept.set(key, []);
      byDept.get(key).push(r);
    });

    function pushCohort(deptName, div, members, cohortKey, cohortLabel) {
      const annotated = annotateProximityClusters(members, deptName + '|' + cohortKey);
      let cursor = 0;
      let part = 1;
      const displayDept = cohortLabel ? deptName + ' (' + cohortLabel + ')' : deptName;

      while (annotated.length - cursor >= capacity) {
        fullTables.push({
          divisionId: div.id,
          divisionShort: div.shortName,
          divisionOrder: divOrder[div.id] != null ? divOrder[div.id] : 99,
          primaryDept: displayDept,
          cohortKey: cohortKey,
          cohortTag: cohortLabel || '',
          deptPart: part,
          isMixed: false,
          members: annotated.slice(cursor, cursor + capacity),
        });
        cursor += capacity;
        part += 1;
      }

      if (cursor < annotated.length) {
        const rem = annotated.slice(cursor);
        if (!remaindersByDiv.has(div.id)) remaindersByDiv.set(div.id, []);
        remaindersByDiv.get(div.id).push({
          divisionId: div.id,
          divisionShort: div.shortName,
          divisionOrder: divOrder[div.id] != null ? divOrder[div.id] : 99,
          department: displayDept,
          cohortKey: cohortKey,
          cohortTag: cohortLabel || '',
          members: rem,
        });
      }
    }

    byDept.forEach(function (members, deptName) {
      const div = ORG.getDivisionForDepartment(deptName);
      const ctvMembers = members.filter(function (r) { return r.role === ROLE_KEYS.CTV; });
      const coreMembers = members.filter(function (r) { return r.role !== ROLE_KEYS.CTV; });

      if (ctvMembers.length >= 4 && coreMembers.length > 0) {
        pushCohort(deptName, div, coreMembers, 'core', '');
        pushCohort(deptName, div, ctvMembers, 'ctv', 'CTV');
      } else if (ctvMembers.length >= 4 && coreMembers.length === 0) {
        pushCohort(deptName, div, ctvMembers, 'ctv', 'CTV');
      } else {
        pushCohort(deptName, div, members, 'core', '');
      }
    });

    // 3. Ghép phần dư trong CÙNG KHỐI: ưu tiên ghép cùng Thành phần (CTV với CTV, CBNV với CBNV) trước
    const divPackedTables = [];
    remaindersByDiv.forEach(function (chunks, divId) {
      chunks.sort(function (a, b) { return b.members.length - a.members.length; });
      const bins = [];

      chunks.forEach(function (chunk) {
        let bestIdx = -1;
        // Ưu tiên 1: cùng cohortKey (CTV với CTV, CBNV với CBNV)
        for (let i = 0; i < bins.length; i++) {
          if (bins[i].cohortKey === chunk.cohortKey && bins[i].members.length + chunk.members.length <= capacity) {
            bestIdx = i;
            break;
          }
        }
        // Ưu tiên 2: cùng Khối nếu không có bin cùng cohortKey vừa chỗ
        if (bestIdx === -1) {
          for (let i = 0; i < bins.length; i++) {
            if (bins[i].members.length + chunk.members.length <= capacity) {
              bestIdx = i;
              break;
            }
          }
        }
        if (bestIdx >= 0) {
          bins[bestIdx].members = bins[bestIdx].members.concat(chunk.members);
          bins[bestIdx].depts.push(chunk.department);
          if (bins[bestIdx].cohortKey !== chunk.cohortKey) bins[bestIdx].cohortKey = 'mixed';
        } else {
          bins.push({
            divisionId: divId,
            divisionShort: chunk.divisionShort,
            divisionOrder: chunk.divisionOrder,
            cohortKey: chunk.cohortKey,
            depts: [chunk.department],
            members: chunk.members.slice(),
          });
        }
      });

      bins.forEach(function (b) { divPackedTables.push(b); });
    });

    // 4. Ghép các bàn lẻ nhỏ (<= nửa bàn) giữa các Khối, ưu tiên cùng Thành phần (VD: CTV dư giữa các phòng HDV)
    const finalizedPartial = [];
    const tinyBins = [];
    divPackedTables.forEach(function (b) {
      if (b.members.length <= Math.floor(capacity / 2)) tinyBins.push(b);
      else finalizedPartial.push(b);
    });

    tinyBins.sort(function (a, b) { return b.members.length - a.members.length; });
    const crossBins = [];
    tinyBins.forEach(function (tb) {
      let bestIdx = -1;
      for (let i = 0; i < crossBins.length; i++) {
        if (crossBins[i].cohortKey === tb.cohortKey && crossBins[i].members.length + tb.members.length <= capacity) {
          bestIdx = i;
          break;
        }
      }
      if (bestIdx === -1) {
        for (let i = 0; i < crossBins.length; i++) {
          if (crossBins[i].members.length + tb.members.length <= capacity) {
            bestIdx = i;
            break;
          }
        }
      }
      if (bestIdx >= 0) {
        crossBins[bestIdx].members = crossBins[bestIdx].members.concat(tb.members);
        crossBins[bestIdx].depts = crossBins[bestIdx].depts.concat(tb.depts);
        if (crossBins[bestIdx].divisionId !== tb.divisionId) {
          crossBins[bestIdx].divisionShort = crossBins[bestIdx].cohortKey === 'ctv' && tb.cohortKey === 'ctv'
            ? 'Cộng tác viên'
            : 'Ghép liên khối';
        }
      } else {
        crossBins.push(tb);
      }
    });

    const allTables = fullTables.concat(
      finalizedPartial.concat(crossBins).map(function (b) {
        const uniqueDepts = Array.from(new Set(b.depts));
        return {
          divisionId: b.divisionId,
          divisionShort: b.divisionShort,
          divisionOrder: b.divisionOrder,
          primaryDept: uniqueDepts.length === 1 ? uniqueDepts[0] : uniqueDepts.join(' + '),
          cohortTag: b.cohortKey === 'ctv' ? 'CTV' : '',
          isMixed: uniqueDepts.length > 1,
          members: b.members,
        };
      })
    );

    allTables.sort(function (a, b) {
      if (a.divisionOrder !== b.divisionOrder) return a.divisionOrder - b.divisionOrder;
      if (a.isMixed !== b.isMixed) return a.isMixed ? 1 : -1;
      const cmp = a.primaryDept.localeCompare(b.primaryDept, 'vi');
      if (cmp !== 0) return cmp;
      return (a.deptPart || 0) - (b.deptPart || 0);
    });

    return allTables.map(function (t, idx) {
      const vegCount = t.members.filter(function (m) { return m.person.menu === 'Ăn chay'; }).length;
      const savoryCount = t.members.length - vegCount;
      const roleSet = new Set(t.members.map(function (m) { return m.person.role; }));
      const ctvCount = t.members.filter(function (m) { return m.person.role === ROLE_KEYS.CTV; }).length;
      const huutriCount = t.members.filter(function (m) { return m.person.role === ROLE_KEYS.HUUTRI; }).length;
      const thuviecCount = t.members.filter(function (m) { return m.person.role === ROLE_KEYS.THUVIEC; }).length;

      return {
        tableNo: idx + 1,
        label: 'Bàn ' + String(idx + 1).padStart(2, '0'),
        divisionId: t.divisionId,
        divisionShort: t.divisionShort,
        title: t.primaryDept,
        isMixed: t.isMixed,
        capacity: capacity,
        savoryCount: savoryCount,
        vegCount: vegCount,
        ctvCount: ctvCount,
        huutriCount: huutriCount,
        thuviecCount: thuviecCount,
        roles: Array.from(roleSet),
        members: t.members,
      };
    });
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

  async function fetchLiveData(apiUrl, pin, silent, rememberDevice) {
    const cleanUrl = String(apiUrl || '').trim();
    const cleanPin = String(pin || '').trim();
    if (!cleanUrl) throw new Error('Chưa cấu hình Apps Script Web App URL trong config.js.');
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
    sessionStorage.setItem(STORAGE_KEYS.PIN_SESSION, cleanPin);
    sessionStorage.setItem(STORAGE_KEYS.MODE_SESSION, 'live');
    if (rememberDevice === true) {
      localStorage.setItem(STORAGE_KEYS.PIN_PERSIST, cleanPin);
    } else if (rememberDevice === false) {
      localStorage.removeItem(STORAGE_KEYS.PIN_PERSIST);
    }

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
    recomputeDerived();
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
    state.derived = { valid: [], deptStats: [], seatingPlan: [] };
    sessionStorage.removeItem(STORAGE_KEYS.PIN_SESSION);
    sessionStorage.removeItem(STORAGE_KEYS.MODE_SESSION);
    localStorage.removeItem(STORAGE_KEYS.PIN_PERSIST);

    $('dashboard-screen').classList.add('hidden');
    $('auth-screen').classList.remove('hidden');
    $('pin-input').value = '';
    $('auth-error').classList.add('hidden');
    $('pin-input').focus();
  }

  // ==================== NAVIGATION & DROPDOWNS ====================
  function switchMainTab(tabName) {
    state.activeTab = tabName;
    ['overview', 'directory', 'seating'].forEach(function (t) {
      const btn = $('nav-' + t);
      const panel = $('panel-' + t);
      const active = t === tabName;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
      panel.classList.toggle('hidden', !active);
    });
  }

  function populateFilterDropdowns() {
    const deptSel = $('filter-dept');
    const roleSel = $('filter-role');
    const seatDivSel = $('seating-division');
    const seatRoleSel = $('seating-role');
    const prevDept = state.filters.department;
    const prevRole = state.filters.role;
    const prevSeatDiv = state.seatingFilters.division;
    const prevSeatRole = state.seatingFilters.role;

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
    const roleOptionsHtml = '<option value="">Tất cả Thành phần</option>' +
      allRoles.map(function (name) {
        return '<option value="' + escapeHtml(name) + '">' + escapeHtml(name) + '</option>';
      }).join('');
    roleSel.innerHTML = roleOptionsHtml;
    seatRoleSel.innerHTML = roleOptionsHtml;

    seatDivSel.innerHTML = '<option value="">Tất cả Khối</option>' +
      ORG.DIVISIONS.map(function (d) {
        return '<option value="' + escapeHtml(d.id) + '">' + escapeHtml(d.name) + '</option>';
      }).join('');

    deptSel.value = prevDept;
    roleSel.value = prevRole;
    seatDivSel.value = prevSeatDiv;
    seatRoleSel.value = prevSeatRole;
  }

  // ==================== RENDER PIPELINE ====================
  function renderAll() {
    const d = state.derived;
    renderHeader();
    renderSummaryStrip(d.valid, d.deptStats, d.seatingPlan);
    renderPlot1Departments(d.valid, d.deptStats);
    renderPlot2Roles(d.valid);
    renderPlot3Menu(d.valid, d.deptStats);
    renderStatusTabs();
    renderTable();
    renderSeatingPlan(d.seatingPlan);
  }

  function renderHeader() {
    const isDemo = state.mode === 'demo';
    $('demo-ribbon').classList.toggle('hidden', !isDemo);
    $('source-pill').className = 'status-pill ' + (isDemo ? 'is-demo' : 'is-live');
    $('source-pill-text').textContent = isDemo ? 'Bản mẫu' : 'Trực tiếp';
    $('deadline-pill').textContent = getDeadlineText();
    $('last-sync-text').textContent = formatDateTime(state.rawPayload && state.rawPayload.generatedAt);
  }

  function renderSummaryStrip(valid, deptStats, seatingPlan) {
    const total = valid.length;
    const rawTotal = state.enrichedRecords.length;
    const savory = valid.filter(function (r) { return r.menu === 'Ăn mặn'; }).length;
    const veg = valid.filter(function (r) { return r.menu === 'Ăn chay'; }).length;

    const official = deptStats.filter(function (d) { return d.isOfficial; });
    const covered = official.filter(function (d) { return d.total > 0; }).length;
    const zeroCount = official.length - covered;

    const dupRows = state.enrichedRecords.filter(function (r) { return !r.isExcluded && r.dupType !== 'none'; }).length;
    const superseded = state.enrichedRecords.filter(function (r) { return !r.isExcluded && r.isSuperseded; }).length;

    animateCounter($('stat-total'), total, function (v) { return v.toLocaleString('vi-VN'); });
    $('stat-total-sub').textContent = rawTotal + ' lượt gốc' + (superseded > 0 ? ' · Đã lọc ' + superseded + ' bản trùng/đổi phòng' : '');

    animateCounter($('stat-tables'), seatingPlan.length, function (v) { return v + ' bàn'; });
    $('stat-menu-sub').textContent = savory + ' mặn · ' + veg + ' chay (' + state.seatsPerTable + '/bàn)';

    animateCounter($('stat-coverage'), covered, function (v) { return v + ' / ' + official.length; });
    $('stat-zero-sub').textContent = zeroCount > 0 ? zeroCount + ' đơn vị chưa đăng ký' : '100% đơn vị đã ĐK';
    $('zero-count-badge').textContent = String(zeroCount);

    animateCounter($('stat-dup'), dupRows, function (v) { return String(v); });
    $('stat-dup-sub').textContent = dupRows > 0 ? 'Nhấn mở mục rà soát trùng' : 'Không có trùng lặp';

    $('nav-count-valid').textContent = String(total);
    $('nav-count-tables').textContent = seatingPlan.length + ' bàn';
  }

  // ==================== PLOT 1: BỘ PHẬN (5 KHỐI / TOP 10 / 31) ====================
  function renderPlot1Departments(valid, deptStats) {
    const container = $('dept-plot');
    const drillBar = $('dept-drill-bar');
    const hintEl = $('dept-view-hint');
    const grandTotal = valid.length;

    // Cập nhật trạng thái nút chế độ
    document.querySelectorAll('[data-dept-mode]').forEach(function (btn) {
      const active = !state.drillDivision && state.deptMode === btn.getAttribute('data-dept-mode');
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    // Chế độ mặc định: 5 Khối (gọn, thoáng, không bị quá tải thị giác)
    if (state.deptMode === 'divisions' && !state.drillDivision) {
      drillBar.classList.add('hidden');
      container.classList.remove('is-two-col');
      hintEl.textContent = 'Tổng hợp theo 5 Khối · Nhấn vào từng Khối để xem chi tiết các phòng trực thuộc';

      const divRows = ORG.DIVISIONS.map(function (div) {
        const depts = deptStats.filter(function (d) { return d.divisionId === div.id; });
        return {
          id: div.id,
          name: div.name,
          total: depts.reduce(function (s, d) { return s + d.total; }, 0),
          savory: depts.reduce(function (s, d) { return s + d.savory; }, 0),
          veg: depts.reduce(function (s, d) { return s + d.veg; }, 0),
          activeRooms: depts.filter(function (d) { return d.total > 0; }).length,
          totalRooms: depts.length,
        };
      }).sort(function (a, b) { return b.total - a.total; });

      const maxVal = Math.max(1, divRows.reduce(function (m, d) { return Math.max(m, d.total); }, 0));

      container.innerHTML = divRows.map(function (d, idx) {
        const sW = (d.savory / maxVal) * 100;
        const vW = (d.veg / maxVal) * 100;
        const delay = Math.min(idx * 35, 160);
        const meta = d.activeRooms + '/' + d.totalRooms + ' bộ phận có ĐK · ' + d.savory + ' mặn' + (d.veg > 0 ? ', ' + d.veg + ' chay' : '');
        return '<button type="button" class="dept-row" style="--stagger:' + delay + 'ms" data-drill-div="' + escapeHtml(d.id) + '">' +
          '<span class="dept-name-wrap">' +
            '<span class="dept-name">' + escapeHtml(d.name) + '</span>' +
            '<span class="dept-meta">' + escapeHtml(meta) + '</span>' +
          '</span>' +
          '<span class="bar-track" aria-hidden="true">' +
            '<span class="bar-seg-savory" style="width:' + sW.toFixed(1) + '%"></span>' +
            '<span class="bar-seg-veg" style="width:' + vW.toFixed(1) + '%"></span>' +
          '</span>' +
          '<span class="dept-val-group">' +
            '<span class="dept-count">' + d.total + '</span>' +
            '<span class="dept-pct">' + formatPercent(d.total, grandTotal) + '</span>' +
          '</span>' +
        '</button>';
      }).join('');

      container.querySelectorAll('[data-drill-div]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          state.drillDivision = btn.getAttribute('data-drill-div');
          renderPlot1Departments(state.derived.valid, state.derived.deptStats);
        });
      });
      return;
    }

    // Chế độ phòng ban: drill-down 1 Khối, Top 10, hoặc Tất cả 31
    let visible = deptStats.slice();
    if (state.drillDivision) {
      const divObj = ORG.DIVISIONS.find(function (d) { return d.id === state.drillDivision; });
      visible = visible.filter(function (d) { return d.divisionId === state.drillDivision; });
      drillBar.classList.remove('hidden');
      $('dept-drill-label').textContent = (divObj ? divObj.name : '') + ' (' + visible.length + ' bộ phận)';
      container.classList.remove('is-two-col');
      hintEl.textContent = 'Nhấn vào bất kỳ bộ phận nào để mở danh sách nhân sự tương ứng';
    } else {
      drillBar.classList.add('hidden');
      visible.sort(function (a, b) { return (b.total - a.total) || a.department.localeCompare(b.department, 'vi'); });
      if (state.deptMode === 'top10') {
        visible = visible.filter(function (d) { return d.total > 0; }).slice(0, 10);
        container.classList.remove('is-two-col');
        hintEl.textContent = '10 bộ phận có số lượng đăng ký cao nhất · Nhấn để xem danh sách nhân sự';
      } else {
        container.classList.add('is-two-col');
        hintEl.textContent = 'Toàn bộ ' + visible.length + ' bộ phận (ô vàng là đơn vị chưa có đăng ký)';
      }
    }

    visible.sort(function (a, b) { return (b.total - a.total) || a.department.localeCompare(b.department, 'vi'); });
    const maxCount = Math.max(1, visible.reduce(function (m, d) { return Math.max(m, d.total); }, 0));

    container.innerHTML = visible.map(function (d, idx) {
      const isZero = d.total === 0;
      const sW = (d.savory / maxCount) * 100;
      const vW = (d.veg / maxCount) * 100;
      const delay = Math.min(idx * 22, 160);
      const meta = d.total > 0
        ? d.divisionShort + ' · ' + d.savory + ' mặn' + (d.veg > 0 ? ', ' + d.veg + ' chay' : '')
        : d.divisionShort;

      return '<button type="button" class="dept-row' + (isZero ? ' is-zero' : '') + '" style="--stagger:' + delay + 'ms" data-dept-open="' + escapeHtml(d.department) + '">' +
        '<span class="dept-name-wrap">' +
          '<span class="dept-name">' + escapeHtml(d.department) + '</span>' +
          '<span class="dept-meta">' + escapeHtml(meta) + '</span>' +
        '</span>' +
        '<span class="bar-track" aria-hidden="true">' +
          '<span class="bar-seg-savory" style="width:' + sW.toFixed(1) + '%"></span>' +
          '<span class="bar-seg-veg" style="width:' + vW.toFixed(1) + '%"></span>' +
        '</span>' +
        '<span class="dept-val-group">' +
          (isZero
            ? '<span class="dept-zero-pill">Chưa ĐK</span>'
            : '<span class="dept-count">' + d.total + '</span><span class="dept-pct">' + formatPercent(d.total, grandTotal) + '</span>') +
        '</span>' +
      '</button>';
    }).join('');

    container.querySelectorAll('[data-dept-open]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.filters.department = btn.getAttribute('data-dept-open');
        state.filters.role = '';
        state.filters.menu = '';
        state.filters.status = 'active';
        state.page = 1;
        syncFilterInputs();
        renderStatusTabs();
        renderTable();
        switchMainTab('directory');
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

    container.innerHTML = rows.map(function (item, idx) {
      const pct = total ? (item.count / total) * 100 : 0;
      const delay = Math.min(idx * 45, 160);
      return '<button type="button" class="role-row" style="--stagger:' + delay + 'ms" data-role-open="' + escapeHtml(item.name) + '">' +
        '<div class="role-top">' +
          '<span class="role-name">' + escapeHtml(item.name) + '</span>' +
          '<span class="role-stats"><strong>' + item.count + '</strong> (' + formatPercent(item.count, total) + ')</span>' +
        '</div>' +
        '<div class="role-track"><div class="role-fill" style="width:' + pct.toFixed(1) + '%;background:' + item.color + '"></div></div>' +
      '</button>';
    }).join('');

    container.querySelectorAll('[data-role-open]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.filters.role = btn.getAttribute('data-role-open');
        state.filters.department = '';
        state.filters.menu = '';
        state.filters.status = 'active';
        state.page = 1;
        syncFilterInputs();
        renderStatusTabs();
        renderTable();
        switchMainTab('directory');
      });
    });
  }

  // ==================== PLOT 3: THỰC ĐƠN ====================
  function renderPlot3Menu(valid, deptStats) {
    const container = $('menu-plot');
    const total = valid.length;
    const savory = valid.filter(function (r) { return r.menu === 'Ăn mặn'; }).length;
    const veg = valid.filter(function (r) { return r.menu === 'Ăn chay'; }).length;

    const r = 56;
    const circ = 2 * Math.PI * r;
    const savoryLen = total ? (savory / total) * circ : 0;
    const vegLen = total ? (veg / total) * circ : 0;

    const vegDepts = deptStats.filter(function (d) { return d.veg > 0; }).sort(function (a, b) { return b.veg - a.veg; });
    const vegStripHtml = vegDepts.length
      ? '<div class="veg-strip">' +
          '<span>Đơn vị có ăn chay:</span>' +
          vegDepts.map(function (d) {
            return '<button type="button" class="veg-chip" data-veg-dept="' + escapeHtml(d.department) + '">' +
              '<span>' + escapeHtml(d.department) + '</span><strong>' + d.veg + '</strong>' +
            '</button>';
          }).join('') +
        '</div>'
      : '';

    container.innerHTML =
      '<div class="menu-donut-wrap">' +
        '<svg class="donut-svg" viewBox="0 0 152 152" role="img" aria-label="Biểu đồ tỷ lệ Ăn mặn và Ăn chay">' +
          '<circle cx="76" cy="76" r="' + r + '" fill="none" stroke="#ece9e3" stroke-width="18"></circle>' +
          (savoryLen > 0
            ? '<circle cx="76" cy="76" r="' + r + '" fill="none" stroke="#9b1c1c" stroke-width="18" ' +
              'stroke-dasharray="' + savoryLen.toFixed(2) + ' ' + circ.toFixed(2) + '" transform="rotate(-90 76 76)"></circle>'
            : '') +
          (vegLen > 0
            ? '<circle cx="76" cy="76" r="' + r + '" fill="none" stroke="#157347" stroke-width="18" ' +
              'stroke-dasharray="' + vegLen.toFixed(2) + ' ' + circ.toFixed(2) + '" ' +
              'stroke-dashoffset="' + (-savoryLen).toFixed(2) + '" transform="rotate(-90 76 76)"></circle>'
            : '') +
          '<text x="76" y="72" text-anchor="middle" font-size="22" font-weight="700" fill="#18181b">' + total + '</text>' +
          '<text x="76" y="90" text-anchor="middle" font-size="11" fill="#71717a">người</text>' +
        '</svg>' +
        '<div class="menu-legend">' +
          '<button type="button" class="menu-item" data-menu-open="Ăn mặn">' +
            '<span class="menu-item-left"><span class="swatch is-savory"></span><span><span class="menu-item-title">Ăn mặn</span><span class="menu-item-sub">Phục vụ tiêu chuẩn</span></span></span>' +
            '<span class="menu-item-right"><span class="menu-item-count">' + savory + '</span><span class="menu-item-pct">' + formatPercent(savory, total) + '</span></span>' +
          '</button>' +
          '<button type="button" class="menu-item" data-menu-open="Ăn chay">' +
            '<span class="menu-item-left"><span class="swatch is-veg"></span><span><span class="menu-item-title text-veg">Ăn chay</span><span class="menu-item-sub">' + (veg > 0 ? 'Ngồi cùng đơn vị (' + vegDepts.length + ' phòng)' : 'Chưa có đăng ký') + '</span></span></span>' +
            '<span class="menu-item-right"><span class="menu-item-count text-veg">' + veg + '</span><span class="menu-item-pct">' + formatPercent(veg, total) + '</span></span>' +
          '</button>' +
        '</div>' +
      '</div>' +
      vegStripHtml;

    container.querySelectorAll('[data-menu-open]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.filters.menu = btn.getAttribute('data-menu-open');
        state.filters.department = '';
        state.filters.role = '';
        state.filters.status = 'active';
        state.page = 1;
        syncFilterInputs();
        renderStatusTabs();
        renderTable();
        switchMainTab('directory');
      });
    });

    container.querySelectorAll('[data-veg-dept]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.filters.department = btn.getAttribute('data-veg-dept');
        state.filters.menu = 'Ăn chay';
        state.filters.role = '';
        state.filters.status = 'active';
        state.page = 1;
        syncFilterInputs();
        renderStatusTabs();
        renderTable();
        switchMainTab('directory');
      });
    });
  }

  // ==================== TAB 2: DETAIL TABLE ====================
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
    if (r.dupType === 'dept-changed-older') {
      return '<span class="badge badge-dup-high">Đổi bộ phận (bản cũ)</span><span class="row-subtext">' + escapeHtml(r.dupNote) + '</span>';
    }
    if (r.dupType === 'dept-changed-latest') {
      return '<span class="badge badge-dup-high">Đổi bộ phận (giữ mới)</span><span class="row-subtext">' + escapeHtml(r.dupNote) + '</span>';
    }
    if (r.dupType === 'same-dept-older') {
      return '<span class="badge badge-dup-high">Trùng cũ (đã loại)</span><span class="row-subtext">' + escapeHtml(r.dupNote) + '</span>';
    }
    if (r.dupType === 'same-dept-latest') {
      return '<span class="badge badge-dup-high">Bản mới nhất</span><span class="row-subtext">' + escapeHtml(r.dupNote) + '</span>';
    }
    if (r.dupType === 'cross-dept') {
      return '<span class="badge badge-dup-name">Trùng tên khác phòng</span><span class="row-subtext">' + escapeHtml(r.dupNote) + '</span>';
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

  // ==================== TAB 3: PROXIMITY & ROLE-AWARE SEATING ====================
  function renderSeatRoleTag(role) {
    if (role === ROLE_KEYS.CTV) return '<span class="seat-role-tag seat-role-ctv">CTV</span>';
    if (role === ROLE_KEYS.HUUTRI) return '<span class="seat-role-tag seat-role-huutri">Hưu trí</span>';
    if (role === ROLE_KEYS.THUVIEC) return '<span class="seat-role-tag seat-role-thuviec">Thử việc</span>';
    return '';
  }

  function renderSeatingPlan(allTables) {
    const sf = state.seatingFilters;
    const q = normalizeVi(sf.search);

    const visible = allTables.filter(function (t) {
      if (sf.division && t.divisionId !== sf.division) return false;
      if (sf.role && t.roles.indexOf(sf.role) === -1) return false;
      if (sf.vegOnly && t.vegCount === 0) return false;
      if (q) {
        const tableHay = normalizeVi(t.label + ' ' + t.title + ' ' + t.divisionShort);
        const memberMatch = t.members.some(function (m) {
          return m.person.normName.indexOf(q) !== -1 || m.person.normDept.indexOf(q) !== -1 || normalizeVi(m.person.role).indexOf(q) !== -1;
        });
        if (tableHay.indexOf(q) === -1 && !memberMatch) return false;
      }
      return true;
    });

    const totalVegTables = allTables.filter(function (t) { return t.vegCount > 0; }).length;
    $('seating-meta').innerHTML =
      '<span>Hiển thị <strong>' + visible.length + '</strong> / ' + allTables.length + ' bàn (' + state.seatsPerTable + ' khách/bàn)</span>' +
      '<span class="seating-meta-right">' +
        '<span class="seating-legend"><span><span class="cluster-legend-mark"></span>Nhóm nộp sát giờ (&le; 3 phút)</span></span>' +
        '<button id="toggle-veg-tables-btn" type="button" class="veg-toggle-btn' + (sf.vegOnly ? ' is-active' : '') + '" aria-pressed="' + sf.vegOnly + '">' +
          'Chỉ bàn có Ăn chay (' + totalVegTables + ')' +
        '</button>' +
      '</span>';

    const vegBtn = $('toggle-veg-tables-btn');
    if (vegBtn) {
      vegBtn.addEventListener('click', function () {
        state.seatingFilters.vegOnly = !state.seatingFilters.vegOnly;
        renderSeatingPlan(state.derived.seatingPlan);
      });
    }

    const grid = $('seating-grid');
    if (!visible.length) {
      grid.innerHTML = '<div class="empty-state" style="grid-column:1/-1">Không có bàn nào khớp điều kiện lọc hiện tại.</div>';
      return;
    }

    grid.innerHTML = visible.map(function (t, cardIdx) {
      const cardDelay = Math.min(cardIdx * 20, 140);
      const itemsHtml = t.members.map(function (m, idx) {
        const p = m.person;
        const isVeg = p.menu === 'Ăn chay';
        const isMatch = (q && (p.normName.indexOf(q) !== -1 || p.normDept.indexOf(q) !== -1)) || (sf.role && p.role === sf.role);
        const cls = 'seat-item' + (m.inCluster ? ' is-cluster' : '') + (isMatch ? ' is-match' : '');
        return '<li class="' + cls + '">' +
          '<span class="seat-person">' +
            '<span class="seat-num">' + String(idx + 1).padStart(2, '0') + '</span>' +
            '<span class="seat-name-wrap">' +
              '<span class="seat-name">' + escapeHtml(p.fullName) + '</span>' +
              (t.isMixed ? '<span class="seat-dept-mini">' + escapeHtml(p.department) + '</span>' : '') +
            '</span>' +
          '</span>' +
          '<span class="seat-right">' +
            renderSeatRoleTag(p.role) +
            (isVeg ? '<span class="seat-veg-dot">Ăn chay</span>' : '') +
            '<span class="seat-time" title="Giờ nộp biểu mẫu">' + escapeHtml(formatShortTime(p.timestamp)) + '</span>' +
          '</span>' +
        '</li>';
      }).join('');

      const roleBadges = [];
      if (t.huutriCount > 0) roleBadges.push('<span class="seat-role-tag seat-role-huutri">' + t.huutriCount + ' Hưu trí</span>');
      if (t.ctvCount > 0 && t.ctvCount === t.members.length) roleBadges.push('<span class="seat-role-tag seat-role-ctv">Bàn CTV</span>');
      else if (t.ctvCount > 0) roleBadges.push('<span class="seat-role-tag seat-role-ctv">' + t.ctvCount + ' CTV</span>');
      if (t.thuviecCount > 0) roleBadges.push('<span class="seat-role-tag seat-role-thuviec">' + t.thuviecCount + ' Thử việc</span>');

      return '<article class="seat-card' + (t.vegCount > 0 ? ' has-veg' : '') + '" style="--stagger:' + cardDelay + 'ms">' +
        '<div class="seat-card-head">' +
          '<div>' +
            '<h3 class="seat-card-title">' + escapeHtml(t.label) + ' · ' + escapeHtml(t.divisionShort) + '</h3>' +
            '<p class="seat-card-dept">' + escapeHtml(t.title) + '</p>' +
          '</div>' +
          '<div class="seat-card-badges">' +
            '<span class="seat-count-tag">' + t.members.length + '/' + t.capacity + '</span>' +
            (t.vegCount > 0 ? '<span class="seat-veg-tag">' + t.savoryCount + ' mặn · ' + t.vegCount + ' chay</span>' : '') +
            roleBadges.join('') +
          '</div>' +
        '</div>' +
        '<ol class="seat-list">' + itemsHtml + '</ol>' +
      '</article>';
    }).join('');
  }

  // ==================== ZERO-REGISTRATION MODAL ====================
  function openZeroDialog() {
    const stats = state.derived.deptStats.filter(function (d) { return d.isOfficial && d.total === 0; });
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
    const stats = state.derived.deptStats.filter(function (d) { return d.isOfficial && d.total === 0; });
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

  function exportSeatingCsv() {
    const tables = state.derived.seatingPlan;
    const header = ['Số bàn', 'Khu vực / Khối', 'Ghế', 'Họ tên', 'Thành phần', 'Bộ phận', 'Thực đơn', 'Thời gian nộp', 'Nhóm nộp sát giờ'];
    const lines = [header.map(escapeCsv).join(',')];
    tables.forEach(function (t) {
      t.members.forEach(function (m, idx) {
        const p = m.person;
        lines.push([
          t.label, t.divisionShort, idx + 1, p.fullName, p.role, p.department,
          p.menu, formatDateTime(p.timestamp), m.inCluster ? 'Nhóm ' + m.clusterSize + ' người' : '',
        ].map(escapeCsv).join(','));
      });
    });
    downloadBlob('\uFEFF' + lines.join('\r\n'), 'NHLH27_SoDoXepBan_' + dateStamp() + '.csv', 'text/csv;charset=utf-8;');
    showToast('Đã xuất sơ đồ ' + tables.length + ' bàn (.csv).');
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
    const valid = state.derived.valid;
    const deptStats = state.derived.deptStats;
    const tables = state.derived.seatingPlan;
    const savory = valid.filter(function (r) { return r.menu === 'Ăn mặn'; }).length;
    const veg = valid.filter(function (r) { return r.menu === 'Ăn chay'; }).length;

    const sheet1 = valid.map(function (r, idx) {
      return [idx + 1, r.rowNumber, formatDateTime(r.timestamp), r.fullName, r.role, r.department, r.divisionName, r.menu, [r.dupNote, r.hrNote].filter(Boolean).join(' | ')];
    });
    const sheet2 = deptStats.map(function (d, idx) {
      return [idx + 1, d.divisionName, d.department, d.total, d.cbnv, d.ctv, d.thuviec, d.huutri, d.savory, d.veg];
    });
    const sheet3 = [
      ['Ăn mặn', savory, formatPercent(savory, valid.length)],
      ['Ăn chay', veg, formatPercent(veg, valid.length)],
      ['TỔNG CỘNG', valid.length, '100%'],
      ['Tổng số bàn đề xuất (' + state.seatsPerTable + ' khách/bàn)', tables.length, ''],
      ['', '', ''],
      ['CHI TIẾT BÀN CÓ SUẤT ĂN CHAY', 'Số suất chay', 'Đơn vị'],
    ];
    tables.filter(function (t) { return t.vegCount > 0; }).forEach(function (t) {
      sheet3.push([t.label, t.vegCount, t.title]);
    });

    const sheet4 = [];
    tables.forEach(function (t) {
      t.members.forEach(function (m, idx) {
        const p = m.person;
        sheet4.push([t.label, idx + 1, p.fullName, p.role, p.department, p.divisionShort, p.menu, formatDateTime(p.timestamp), m.inCluster ? 'Cùng nhóm (' + m.clusterSize + ')' : '']);
      });
    });

    const xml =
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<?mso-application progid="Excel.Sheet"?>\n' +
      '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">\n' +
      '<Styles><Style ss:ID="Header"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#9B1C1C" ss:Pattern="Solid"/></Style></Styles>' +
      buildXmlSheet('Danh sach hop le', ['STT', 'Dòng Sheet', 'Thời gian', 'Họ tên', 'Thành phần', 'Bộ phận', 'Khối', 'Thực đơn', 'Ghi chú'], sheet1) +
      buildXmlSheet('Ma tran 31 bo phan', ['STT', 'Khối', 'Bộ phận', 'Tổng ĐK', 'CBNV', 'CTV', 'Thử việc', 'Hưu trí', 'Ăn mặn', 'Ăn chay'], sheet2) +
      buildXmlSheet('Tong hop dat tiec', ['Hạng mục', 'Số lượng', 'Ghi chú'], sheet3) +
      buildXmlSheet('So do xep ban', ['Bàn', 'Ghế', 'Họ tên', 'Thành phần', 'Bộ phận', 'Khối', 'Thực đơn', 'Thời gian nộp', 'Gần nhau'], sheet4) +
      '</Workbook>';

    downloadBlob(xml, 'NHLH27_BaoCaoBTC_' + dateStamp() + '.xls', 'application/vnd.ms-excel;charset=utf-8;');
    showToast('Đã xuất file Excel 4 sheet (gồm Sơ đồ xếp bàn).');
  }

  // ==================== EVENTS ====================
  function bindEvents() {
    $('auth-form').addEventListener('submit', async function (e) {
      e.preventDefault();
      const errBox = $('auth-error');
      const submitBtn = $('auth-submit-btn');
      const pin = $('pin-input').value.trim();
      const remember = Boolean($('remember-device') && $('remember-device').checked);

      errBox.classList.add('hidden');
      submitBtn.disabled = true;
      submitBtn.querySelector('span').textContent = 'Đang tải...';
      try {
        await fetchLiveData(state.apiUrl, pin, false, remember);
      } catch (err) {
        errBox.textContent = err && err.message ? err.message : 'Không thể kết nối tới Apps Script.';
        errBox.classList.remove('hidden');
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
      btn.classList.add('is-loading');
      label.textContent = 'Đang tải...';
      try {
        await fetchLiveData(state.apiUrl, state.pin, false);
      } catch (err) {
        showToast('Lỗi cập nhật: ' + (err.message || err));
      } finally {
        btn.disabled = false;
        btn.classList.remove('is-loading');
        label.textContent = 'Làm mới';
      }
    });

    // Primary 3-tab navigation
    document.querySelectorAll('[data-main-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        switchMainTab(btn.getAttribute('data-main-tab'));
      });
    });

    // Summary strip quick shortcuts
    $('stat-seating-btn').addEventListener('click', function () { switchMainTab('seating'); });
    $('stat-coverage-btn').addEventListener('click', openZeroDialog);
    $('open-zero-btn').addEventListener('click', openZeroDialog);
    $('copy-reminder-btn').addEventListener('click', copyZeroReminderText);
    $('stat-dup-btn').addEventListener('click', function () {
      state.filters.status = 'duplicates';
      state.page = 1;
      renderStatusTabs();
      renderTable();
      switchMainTab('directory');
    });

    // Plot 1 mode switch & drill back
    document.querySelectorAll('[data-dept-mode]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.deptMode = btn.getAttribute('data-dept-mode');
        state.drillDivision = null;
        renderPlot1Departments(state.derived.valid, state.derived.deptStats);
      });
    });
    $('dept-drill-back').addEventListener('click', function () {
      state.drillDivision = null;
      renderPlot1Departments(state.derived.valid, state.derived.deptStats);
    });

    // Exports
    $('open-export-btn').addEventListener('click', function () { $('export-dialog').showModal(); });
    $('export-filtered-csv-btn').addEventListener('click', exportFilteredCsv);
    $('export-seating-csv-btn').addEventListener('click', exportSeatingCsv);
    $('do-export-excel-btn').addEventListener('click', function () { exportMultiSheetExcel(); $('export-dialog').close(); });
    $('do-export-csv-filtered-btn').addEventListener('click', function () { exportFilteredCsv(); $('export-dialog').close(); });
    $('do-export-csv-seating-btn').addEventListener('click', function () { exportSeatingCsv(); $('export-dialog').close(); });
    $('do-print-btn').addEventListener('click', function () { $('export-dialog').close(); window.print(); });

    // Directory status tabs & filters
    document.querySelectorAll('[data-status-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.filters.status = btn.getAttribute('data-status-tab');
        state.page = 1;
        renderStatusTabs();
        renderTable();
      });
    });

    const debouncedTableSearch = debounce(function (val) {
      state.filters.search = val;
      state.page = 1;
      renderTable();
    }, 90);
    $('search-input').addEventListener('input', function (e) { debouncedTableSearch(e.target.value); });
    $('filter-dept').addEventListener('change', function (e) { state.filters.department = e.target.value; state.page = 1; renderTable(); });
    $('filter-role').addEventListener('change', function (e) { state.filters.role = e.target.value; state.page = 1; renderTable(); });
    $('filter-menu').addEventListener('change', function (e) { state.filters.menu = e.target.value; state.page = 1; renderTable(); });

    $('reset-filters-btn').addEventListener('click', function () {
      state.filters.search = '';
      state.filters.department = '';
      state.filters.role = '';
      state.filters.menu = '';
      state.page = 1;
      syncFilterInputs();
      renderTable();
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

    // Seating controls (uses cached seatingPlan for instant 60fps filtering)
    const debouncedSeatingSearch = debounce(function (val) {
      state.seatingFilters.search = val;
      renderSeatingPlan(state.derived.seatingPlan);
    }, 90);
    $('seating-search').addEventListener('input', function (e) { debouncedSeatingSearch(e.target.value); });
    $('seating-division').addEventListener('change', function (e) {
      state.seatingFilters.division = e.target.value;
      renderSeatingPlan(state.derived.seatingPlan);
    });
    $('seating-role').addEventListener('change', function (e) {
      state.seatingFilters.role = e.target.value;
      renderSeatingPlan(state.derived.seatingPlan);
    });
    $('seating-size').addEventListener('change', function (e) {
      state.seatsPerTable = Number(e.target.value) || 10;
      localStorage.setItem(STORAGE_KEYS.SEATS, String(state.seatsPerTable));
      recomputeDerived();
      renderAll();
    });
  }

  // ==================== INIT ====================
  async function init() {
    state.apiUrl = String(CONFIG.API_URL || '').trim();

    const savedSeats = Number(localStorage.getItem(STORAGE_KEYS.SEATS));
    if (savedSeats === 8 || savedSeats === 10 || savedSeats === 12) {
      state.seatsPerTable = savedSeats;
    }
    $('seating-size').value = String(state.seatsPerTable);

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

    // Tự động đăng nhập lại nếu thiết bị đã ghi nhớ PIN hoặc đang trong phiên mở
    const persistedPin = localStorage.getItem(STORAGE_KEYS.PIN_PERSIST);
    const sessionPin = sessionStorage.getItem(STORAGE_KEYS.PIN_SESSION);
    const savedMode = sessionStorage.getItem(STORAGE_KEYS.MODE_SESSION);
    const autoPin = persistedPin || (savedMode === 'live' ? sessionPin : '');

    if (autoPin && state.apiUrl) {
      const submitBtn = $('auth-submit-btn');
      submitBtn.disabled = true;
      submitBtn.querySelector('span').textContent = 'Đang tự động đăng nhập...';
      try {
        await fetchLiveData(state.apiUrl, autoPin, true);
        return;
      } catch (e) {
        localStorage.removeItem(STORAGE_KEYS.PIN_PERSIST);
        sessionStorage.removeItem(STORAGE_KEYS.PIN_SESSION);
      } finally {
        submitBtn.disabled = false;
        submitBtn.querySelector('span').textContent = 'Đăng nhập';
      }
    } else if (savedMode === 'demo') {
      enterDemoMode();
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
