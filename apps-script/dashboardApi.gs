/**
 * HR Dashboard JSON API cho Ngày hội Lữ hành Saigontourist Travel 2027.
 *
 * CÁCH TRIỂN KHAI (5 phút):
 * 1. Mở Google Sheet kết quả của Form ("Đăng ký NHLH 2027 (Kết quả)").
 * 2. Vào menu: Extensions (Tiện ích mở rộng) > Apps Script.
 * 3. Xóa mã mặc định, dán toàn bộ file này vào và nhấn Lưu (Ctrl+S).
 * 4. Chạy hàm `setupHrPin` MỘT LẦN (chọn hàm ở thanh công cụ > Run) để lưu mã PIN HR
 *    (sửa giá trị DEFAULT_HR_PIN bên dưới trước khi chạy, hoặc cài trực tiếp trong
 *    Project Settings > Script Properties với key `HR_PIN`).
 * 5. (Tùy chọn) Chạy hàm `createQuotaTemplateSheet` để tạo sẵn tab "Định mức" gồm 31 bộ phận
 *    nếu HR muốn theo dõi tỷ lệ % đăng ký theo định biên nhân sự từng phòng.
 * 6. Nhấn Deploy > New deployment > Type: Web app:
 *    - Execute as: Me (chủ sở hữu Sheet)
 *    - Who has access: Anyone (để trình duyệt GitHub Pages gọi API; dữ liệu được bảo vệ bởi HR_PIN)
 * 7. Copy Web App URL (dạng https://script.google.com/macros/s/.../exec)
 *    và dán vào file `config.js` trong repo GitHub Pages.
 */

const DEFAULT_HR_PIN = 'ST2027HR'; // ĐỔI MÃ PIN NÀY TRƯỚC KHI CHẠY setupHrPin()
const FORM_VIEW_URL = 'https://docs.google.com/forms/d/1mSncF4gbgye3qZUzjmEuC658jJvw6r6cjonDN-lAX9k/viewform';
const QUOTA_SHEET_NAME = 'Định mức';

const LIVE_DEPARTMENTS = [
  'Ban Lãnh đạo',
  'Phòng Nhân sự - Hành chánh',
  'Phòng Kế toán',
  'Phòng Kế hoạch và Phát triển kinh doanh',
  'Phòng Tiếp thị Truyền thông',
  'Phòng Vé máy bay',
  'Phòng Du học và Việc làm ngoài nước',
  'Phòng Vận chuyển',
  'Phòng Hướng dẫn quốc tế',
  'Phòng Công nghệ thông tin',
  'Phòng Kinh doanh thương mại điện tử',
  'Phòng Chăm sóc khách hàng & Quản lý chất lượng',
  'Phòng Cung ứng dịch vụ và Sản phẩm',
  'Khối DLNN - Ban Giám đốc',
  'Khối DLNN - Phòng Kinh doanh khách lẻ',
  'Khối DLNN - Phòng Kinh doanh khách đoàn',
  'Khối DLNN - Phòng Điều hành khách lẻ',
  'Khối DLNN - Phòng Điều hành khách đoàn',
  'Khối DLNN - Phòng Thị thực',
  'Khối DLNĐ - Ban Giám đốc',
  'Khối DLNĐ - Phòng Kinh doanh khách lẻ',
  'Khối DLNĐ - Phòng Kinh doanh khách đoàn',
  'Khối DLNĐ - Phòng Điều hành khách lẻ',
  'Khối DLNĐ - Phòng Điều hành khách đoàn',
  'Khối DLNĐ - Phòng Vé máy bay',
  'Khối DLNĐ - Phòng Hướng dẫn nội địa',
  'Khối DLQT - Ban Giám đốc',
  'Khối DLQT - Phòng Kinh doanh khách đoàn',
  'Khối DLQT - Phòng Điều hành',
  'Khối DLQT - Phòng Kinh doanh khách lẻ & Trực tuyến',
  'Khối DLQT - Phòng Du lịch tàu biển & Đại lý hàng hải',
];

/**
 * Chạy 1 lần để lưu hash SHA-256 của mã PIN vào Script Properties.
 * Có thể đổi mã PIN bất kỳ lúc nào bằng cách sửa DEFAULT_HR_PIN và chạy lại,
 * hoặc đặt trực tiếp property `HR_PIN` (plain text) trong Project Settings.
 */
function setupHrPin() {
  const pin = String(DEFAULT_HR_PIN || '').trim();
  if (!pin || pin.length < 4) {
    throw new Error('Mã PIN cần tối thiểu 4 ký tự.');
  }
  const props = PropertiesService.getScriptProperties();
  props.setProperty('HR_PIN_HASH', sha256Hex_(pin));
  props.deleteProperty('HR_PIN');
  Logger.log('Đã lưu hash mã PIN HR thành công. Hãy xóa/đổi giá trị mẫu nếu cần và Deploy Web App.');
}

/**
 * (Tùy chọn) Tạo sẵn sheet "Định mức" gồm 31 bộ phận để HR nhập tổng quân số mỗi phòng.
 */
function createQuotaTemplateSheet() {
  const ss = getTargetSpreadsheet_();
  let sheet = ss.getSheetByName(QUOTA_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(QUOTA_SHEET_NAME);
  }
  sheet.clearContents();
  const rows = [['Bộ phận', 'Định mức nhân sự']];
  LIVE_DEPARTMENTS.forEach(function (dept) {
    rows.push([dept, '']);
  });
  sheet.getRange(1, 1, rows.length, 2).setValues(rows);
  sheet.getRange(1, 1, 1, 2).setFontWeight('bold');
  sheet.autoResizeColumns(1, 2);
  Logger.log('Đã tạo tab "' + QUOTA_SHEET_NAME + '" với ' + LIVE_DEPARTMENTS.length + ' bộ phận.');
}

/**
 * GET endpoint chỉ trả về trạng thái dịch vụ (KHÔNG trả dữ liệu nhân sự).
 */
function doGet(e) {
  return jsonOutput_({
    ok: true,
    service: 'NHLH27 HR Dashboard API',
    authRequired: true,
    message: 'Sử dụng POST với mã PIN HR để tải dữ liệu đăng ký.',
    serverTime: new Date().toISOString(),
  });
}

/**
 * POST endpoint: nhận JSON dưới dạng text/plain để tránh CORS preflight trên GitHub Pages.
 * Body mẫu: { "action": "dashboard", "pin": "..." }
 */
function doPost(e) {
  try {
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    let payload = {};
    try {
      payload = JSON.parse(raw);
    } catch (parseErr) {
      return jsonOutput_({ ok: false, error: 'BAD_REQUEST', message: 'Dữ liệu gửi lên không hợp lệ.' });
    }

    const pin = String(payload.pin || '').trim();
    const rateCheck = checkRateLimit_();
    if (!rateCheck.allowed) {
      return jsonOutput_({
        ok: false,
        error: 'RATE_LIMITED',
        message: 'Nhập sai quá nhiều lần. Vui lòng thử lại sau ' + rateCheck.retryAfterSec + ' giây.',
      });
    }

    if (!verifyPin_(pin)) {
      recordFailedAttempt_();
      return jsonOutput_({
        ok: false,
        error: 'UNAUTHORIZED',
        message: 'Mã PIN HR không chính xác.',
      });
    }

    clearFailedAttempts_();

    const data = buildDashboardPayload_();
    return jsonOutput_(data);
  } catch (err) {
    return jsonOutput_({
      ok: false,
      error: 'SERVER_ERROR',
      message: 'Lỗi hệ thống Apps Script: ' + (err && err.message ? err.message : String(err)),
    });
  }
}

function buildDashboardPayload_() {
  const ss = getTargetSpreadsheet_();
  const responseSheet = findResponseSheet_(ss);
  const values = responseSheet.getDataRange().getValues();

  const records = [];
  if (values.length > 1) {
    const headers = values[0].map(function (h) {
      return normalizeHeader_(h);
    });

    const idxTime = findColumnIndex_(headers, ['dau thoi gian', 'timestamp', 'thoi gian']);
    const idxName = findColumnIndex_(headers, ['ho ten', 'ho va ten', 'full name', 'name']);
    const idxRole = findColumnIndex_(headers, ['thanh phan', 'doi tuong', 'category']);
    const idxDept = findColumnIndex_(headers, ['bo phan', 'phong ban', 'don vi', 'department']);
    const idxMenu = findColumnIndex_(headers, ['thuc don', 'menu', 'an uong']);
    const idxStatus = findColumnIndex_(headers, ['trang thai', 'status', 'hr status']);
    const idxNote = findColumnIndex_(headers, ['ghi chu', 'note', 'hr note']);

    for (var r = 1; r < values.length; r++) {
      var row = values[r];
      var fullName = idxName >= 0 ? String(row[idxName] || '').trim() : '';
      var dept = idxDept >= 0 ? String(row[idxDept] || '').trim() : '';
      var role = idxRole >= 0 ? String(row[idxRole] || '').trim() : '';
      var menu = idxMenu >= 0 ? String(row[idxMenu] || '').trim() : '';
      var status = idxStatus >= 0 ? String(row[idxStatus] || '').trim() : '';
      var note = idxNote >= 0 ? String(row[idxNote] || '').trim() : '';

      if (!fullName && !dept && !role && !menu) {
        continue; // Bỏ qua dòng trống
      }

      var tsValue = idxTime >= 0 ? row[idxTime] : '';
      var isoTime = '';
      if (tsValue instanceof Date && !isNaN(tsValue.getTime())) {
        isoTime = tsValue.toISOString();
      } else if (tsValue) {
        var parsed = new Date(tsValue);
        isoTime = isNaN(parsed.getTime()) ? String(tsValue) : parsed.toISOString();
      }

      records.push({
        rowNumber: r + 1,
        timestamp: isoTime,
        fullName: fullName,
        role: role,
        department: dept,
        menu: menu,
        hrStatus: status,
        hrNote: note,
      });
    }
  }

  const quotas = readQuotas_(ss);

  return {
    ok: true,
    generatedAt: new Date().toISOString(),
    meta: {
      eventTitle: 'Ngày hội Lữ hành Saigontourist Travel 2027',
      spreadsheetName: ss.getName(),
      responseSheetName: responseSheet.getName(),
      formUrl: FORM_VIEW_URL,
      totalRows: records.length,
      hasQuotas: Object.keys(quotas).length > 0,
    },
    quotas: quotas,
    records: records,
  };
}

function getTargetSpreadsheet_() {
  const props = PropertiesService.getScriptProperties();
  const explicitId = props.getProperty('SPREADSHEET_ID');
  if (explicitId) {
    return SpreadsheetApp.openById(explicitId.trim());
  }
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (!active) {
    throw new Error('Không tìm thấy Google Sheet. Hãy gắn script vào Sheet kết quả hoặc cài Script Property SPREADSHEET_ID.');
  }
  return active;
}

function findResponseSheet_(ss) {
  const sheets = ss.getSheets();
  for (var i = 0; i < sheets.length; i++) {
    var s = sheets[i];
    if (s.getName() === QUOTA_SHEET_NAME) continue;
    var firstRow = s.getRange(1, 1, 1, Math.max(1, s.getLastColumn())).getValues()[0];
    var normalized = firstRow.map(normalizeHeader_);
    if (findColumnIndex_(normalized, ['ho ten', 'ho va ten']) >= 0) {
      return s;
    }
  }
  return sheets[0];
}

function readQuotas_(ss) {
  const sheet = ss.getSheetByName(QUOTA_SHEET_NAME);
  if (!sheet || sheet.getLastRow() < 2) {
    return {};
  }
  const values = sheet.getDataRange().getValues();
  const quotas = {};
  for (var r = 1; r < values.length; r++) {
    var dept = String(values[r][0] || '').trim();
    var rawNum = values[r][1];
    var count = Number(rawNum);
    if (dept && !isNaN(count) && count > 0) {
      quotas[dept] = Math.round(count);
    }
  }
  return quotas;
}

function verifyPin_(inputPin) {
  if (!inputPin) return false;
  const props = PropertiesService.getScriptProperties();
  const storedHash = props.getProperty('HR_PIN_HASH');
  const storedPlain = props.getProperty('HR_PIN');

  if (storedHash) {
    return constantTimeEqual_(sha256Hex_(inputPin), storedHash.trim().toLowerCase());
  }
  if (storedPlain) {
    return constantTimeEqual_(inputPin, storedPlain.trim());
  }
  // Fallback nếu người dùng chưa chạy setupHrPin()
  return constantTimeEqual_(inputPin, String(DEFAULT_HR_PIN).trim());
}

function checkRateLimit_() {
  const cache = CacheService.getScriptCache();
  const lockUntil = Number(cache.get('PIN_LOCK_UNTIL') || '0');
  const now = Date.now();
  if (lockUntil > now) {
    return { allowed: false, retryAfterSec: Math.ceil((lockUntil - now) / 1000) };
  }
  return { allowed: true, retryAfterSec: 0 };
}

function recordFailedAttempt_() {
  const cache = CacheService.getScriptCache();
  const attempts = Number(cache.get('PIN_FAIL_COUNT') || '0') + 1;
  cache.put('PIN_FAIL_COUNT', String(attempts), 300);
  if (attempts >= 10) {
    cache.put('PIN_LOCK_UNTIL', String(Date.now() + 180000), 180);
    cache.remove('PIN_FAIL_COUNT');
  }
}

function clearFailedAttempts_() {
  const cache = CacheService.getScriptCache();
  cache.remove('PIN_FAIL_COUNT');
  cache.remove('PIN_LOCK_UNTIL');
}

function sha256Hex_(str) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, str, Utilities.Charset.UTF_8);
  return bytes
    .map(function (b) {
      const hex = (b < 0 ? b + 256 : b).toString(16);
      return hex.length === 1 ? '0' + hex : hex;
    })
    .join('');
}

function constantTimeEqual_(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function normalizeHeader_(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/\s+/g, ' ');
}

function findColumnIndex_(headers, candidates) {
  for (var i = 0; i < headers.length; i++) {
    for (var j = 0; j < candidates.length; j++) {
      if (headers[i] === candidates[j] || headers[i].indexOf(candidates[j]) !== -1) {
        return i;
      }
    }
  }
  return -1;
}

function jsonOutput_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
