# HR Dashboard — Ngày hội Lữ hành Saigontourist Travel 2027

Cổng theo dõi đăng ký nhân sự trực tuyến (lưu trữ miễn phí trên **GitHub Pages**), kết nối dữ liệu thời gian thực từ **Google Form / Google Sheets** qua **Google Apps Script** có bảo vệ bằng **mã PIN HR**.

## Tính năng chính
- **Bảo vệ danh sách nhân sự bằng mã PIN**: Dữ liệu chỉ được trả về khi Google Apps Script xác thực đúng mã PIN (hash SHA-256 + tự khóa tạm nếu nhập sai nhiều lần).
- **Phân tích chuyên sâu 3 trường dữ liệu cho Ban Tổ Chức (`Bộ phận`, `Thành phần`, `Thực đơn`)**:
  - **5 Khối & 31 Bộ phận**: Thanh tổng hợp nhanh theo 5 Khối, chuyển đổi linh hoạt giữa **Biểu đồ ngang (Ăn mặn / Ăn chay)** và **Ma trận BTC** (`Tổng | CBNV | CTV | Thử việc | Hưu trí | Ăn mặn | Ăn chay | Bàn ước tính`).
  - **Cơ cấu Thành phần**: Phân bổ 4 nhóm đối tượng kèm ghi chú đơn vị tập trung CTV, Thử việc và Cán bộ hưu trí cho công tác đón tiếp.
  - **Phân bổ Thực đơn & Đặt tiệc**: Bộ tính nhanh số bàn tiệc theo số khách/bàn (`6–16 khách/bàn`) và danh sách vị trí **từng bộ phận có suất Ăn chay** (nhấn để xem ngay tên nhân sự).
  - **Đơn vị chưa đăng ký**: Đánh dấu các phòng chưa có đăng ký (`0`) kèm nút sao chép tin nhắn nhắc nhở 1 chạm.
- **Tự động phát hiện và lọc trùng tiếng Việt không dấu**: Tự giữ lần nộp mới nhất của cùng nhân sự trong bộ phận và tách riêng tab **Cần rà soát** để HR đối chiếu.
- **Xuất báo cáo BTC**: File **Excel 3 sheet (`.xls`)** (*Danh sách hợp lệ*, *Ma trận 31 bộ phận*, *Tổng hợp đặt tiệc & vị trí ăn chay*), CSV UTF-8 mở thẳng Excel, và bố cục in chuẩn PDF.

---

## Cấu trúc thư mục
- `index.html`, `config.js`, `assets/`: Ứng dụng Dashboard tĩnh cho GitHub Pages (không cần build).
- `apps-script/dashboardApi.gs`: Mã nguồn JSON API dán vào Google Sheet kết quả của Form.
- `createForm.gs` & `ref/Final.drawio`: Script tạo Form ban đầu và sơ đồ tổ chức tham chiếu (chỉ giữ cục bộ, không đưa lên repo công khai).

---

## Hướng dẫn triển khai (5 phút)

### Bước 1: Triển khai Google Apps Script API trên Google Sheet kết quả
1. Mở Google Form > tab **Responses (Câu trả lời)** > nhấn biểu tượng **Google Sheets** để mở bảng kết quả (*Đăng ký NHLH 2027 (Kết quả)*).
2. Trên thanh menu Google Sheets, chọn **Extensions (Tiện ích mở rộng) → Apps Script**.
3. Xóa mã mặc định, dán toàn bộ nội dung file [`apps-script/dashboardApi.gs`](apps-script/dashboardApi.gs) vào và bấm **Lưu (Ctrl+S)**.
4. Sửa dòng `const DEFAULT_HR_PIN = 'ST2027HR';` thành mã PIN nội bộ của phòng HR (tối thiểu 4 ký tự).
5. Trên thanh công cụ Apps Script, chọn hàm **`setupHrPin`** và nhấn **Run** (cấp quyền cho script ở lần chạy đầu tiên).
6. *(Tùy chọn)* Nếu muốn theo dõi `% đăng ký / tổng quân số` từng phòng, chọn hàm **`createQuotaTemplateSheet`** và nhấn **Run** — script sẽ tạo sẵn tab **`Định mức`** với đủ 31 bộ phận để HR điền số lượng nhân sự.
7. Nhấn **Deploy → New deployment**:
   - **Select type**: `Web app`
   - **Execute as**: `Me`
   - **Who has access**: `Anyone` *(bắt buộc chọn đúng "Anyone" — KHÔNG chọn "Only myself" hay "Anyone with a Google account", nếu không trình duyệt sẽ báo lỗi "Load failed" / 401; dữ liệu vẫn được bảo vệ bằng mã PIN HR ở phía máy chủ)*
8. Nhấn **Deploy** và sao chép **Web app URL** (dạng `https://script.google.com/macros/s/.../exec`).

### Bước 2: Gắn API URL vào `config.js`
Mở file [`config.js`](config.js) và dán Web App URL vừa sao chép vào `API_URL`:

```js
API_URL: 'https://script.google.com/macros/s/AKfycb.../exec',
```

*(Bạn không bao giờ đưa mã PIN vào `config.js` hay GitHub repo.)*

### Bước 3: Xuất bản lên GitHub Pages
1. Push thư mục này lên repository GitHub (nhánh `main`).
2. Vào **Settings → Pages** của repository:
   - Mục **Build and deployment → Source**: chọn **Deploy from a branch** → chọn nhánh **`main`** và thư mục **`/ (root)`** → nhấn **Save**.
3. Chờ ~30 giây, truy cập link `https://<username>.github.io/<repo-name>/`, nhập mã PIN HR đã đặt ở Bước 1 để sử dụng.

---

## Lưu ý đổi mã PIN hoặc cập nhật Apps Script sau này
- **Đổi mã PIN**: Mở Apps Script → sửa `DEFAULT_HR_PIN` → chạy lại `setupHrPin()` (không cần tạo deployment mới).
- **Cập nhật code `dashboardApi.gs`**: Vào **Deploy → Manage deployments → nút cây bút (Edit) → Version: New version → Deploy** để giữ nguyên Web App URL cũ.
