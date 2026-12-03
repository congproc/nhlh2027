/**
 * Cấu hình HR Dashboard - Ngày hội Lữ hành Saigontourist Travel 2027.
 * Sau khi deploy Apps Script Web App (apps-script/dashboardApi.gs),
 * dán URL Web App vào API_URL bên dưới rồi commit lên GitHub.
 */
window.NHLH27_CONFIG = {
  // Dán Web App URL từ Google Apps Script (dạng: https://script.google.com/macros/s/AKfycb.../exec)
  API_URL: 'https://script.google.com/macros/s/AKfycbyC-mfUM0YxT2dnsriCaAdH6giZYvbC-K-dFfNPyzqjhR-PUOIthiUYbxdAJwWtJ4D8/exec',

  // Link Google Form công khai để HR mở nhanh hoặc chia sẻ
  FORM_URL: 'https://docs.google.com/forms/d/1mSncF4gbgye3qZUzjmEuC658jJvw6r6cjonDN-lAX9k/viewform',

  // Thông tin sự kiện (khớp với Google Form)
  EVENT_TITLE: 'Ngày hội Lữ hành Saigontourist Travel 2027',
  EVENT_SUBTITLE: 'Chào đón Xuân Đinh Mùi 2027',
  EVENT_DATE_TEXT: 'Thứ Sáu, 29/01/2027 (17g30 – 21g30)',
  EVENT_VENUE: 'Khu Du lịch Văn Thánh, TP. Hồ Chí Minh',

  // Hạn đăng ký: trước ngày 10/12/2026 (tính hết ngày 09/12/2026 23:59:59 giờ VN)
  DEADLINE_ISO: '2026-12-09T23:59:59+07:00',
  DEADLINE_TEXT: 'Trước ngày 10/12/2026',

  // Số khách ước tính mỗi bàn tiệc (dùng để ước tính số bàn cho BTC)
  SEATS_PER_TABLE: 10,

  // Tự động làm mới dữ liệu (phút). Đặt 0 để tắt tự động làm mới.
  AUTO_REFRESH_MINUTES: 5,
};
