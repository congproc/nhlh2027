/**
 * Danh mục chính thức khớp 100% với Google Form trực tuyến
 * (https://docs.google.com/forms/d/1mSncF4gbgye3qZUzjmEuC658jJvw6r6cjonDN-lAX9k/viewform)
 * cùng bộ dữ liệu mẫu để HR kiểm thử giao diện trước khi nối Google Sheet thật.
 */
window.NHLH27_ORG = (function () {
  const DIVISIONS = [
    {
      id: 'ban-lanh-dao',
      name: 'Ban Lãnh đạo',
      shortName: 'Ban LĐ',
      color: '#9A0F0F',
      departments: [
        'Ban Lãnh đạo',
      ],
    },
    {
      id: 'phong-tgd',
      name: 'Phòng trực thuộc Ban TGĐ',
      shortName: 'Khối Phòng ban',
      color: '#B85D19',
      departments: [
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
      ],
    },
    {
      id: 'khoi-dlnn',
      name: 'Khối Du lịch nước ngoài (DLNN)',
      shortName: 'Khối DLNN',
      color: '#1E5A8A',
      departments: [
        'Khối DLNN - Ban Giám đốc',
        'Khối DLNN - Phòng Kinh doanh khách lẻ',
        'Khối DLNN - Phòng Kinh doanh khách đoàn',
        'Khối DLNN - Phòng Điều hành khách lẻ',
        'Khối DLNN - Phòng Điều hành khách đoàn',
        'Khối DLNN - Phòng Thị thực',
      ],
    },
    {
      id: 'khoi-dlnd',
      name: 'Khối Du lịch nội địa (DLNĐ)',
      shortName: 'Khối DLNĐ',
      color: '#2B7A5B',
      departments: [
        'Khối DLNĐ - Ban Giám đốc',
        'Khối DLNĐ - Phòng Kinh doanh khách lẻ',
        'Khối DLNĐ - Phòng Kinh doanh khách đoàn',
        'Khối DLNĐ - Phòng Điều hành khách lẻ',
        'Khối DLNĐ - Phòng Điều hành khách đoàn',
        'Khối DLNĐ - Phòng Vé máy bay',
        'Khối DLNĐ - Phòng Hướng dẫn nội địa',
      ],
    },
    {
      id: 'khoi-dlqt',
      name: 'Khối Du lịch quốc tế (DLQT)',
      shortName: 'Khối DLQT',
      color: '#6C3F8C',
      departments: [
        'Khối DLQT - Ban Giám đốc',
        'Khối DLQT - Phòng Kinh doanh khách đoàn',
        'Khối DLQT - Phòng Điều hành',
        'Khối DLQT - Phòng Kinh doanh khách lẻ & Trực tuyến',
        'Khối DLQT - Phòng Du lịch tàu biển & Đại lý hàng hải',
      ],
    },
  ];

  const ROLES = [
    {
      value: 'Cán bộ, nhân viên Công ty',
      shortLabel: 'CBNV Công ty',
      color: '#9A0F0F',
    },
    {
      value: 'Cán bộ hưu trí Công ty',
      shortLabel: 'Cán bộ hưu trí',
      color: '#B87D1E',
    },
    {
      value: 'Cộng tác viên thường xuyên của Công ty',
      shortLabel: 'Cộng tác viên',
      color: '#1E5A8A',
    },
    {
      value: 'Nhân viên đang trong thời gian thử việc',
      shortLabel: 'Thử việc',
      color: '#2B7A5B',
    },
  ];

  const MENUS = [
    { value: 'Ăn mặn', color: '#9A0F0F' },
    { value: 'Ăn chay', color: '#1F7A4D' },
  ];

  const ALL_DEPARTMENTS = [];
  const DEPT_TO_DIVISION = {};

  DIVISIONS.forEach(function (div) {
    div.departments.forEach(function (dept) {
      ALL_DEPARTMENTS.push(dept);
      DEPT_TO_DIVISION[dept] = div;
    });
  });

  function getDivisionForDepartment(dept) {
    if (DEPT_TO_DIVISION[dept]) {
      return DEPT_TO_DIVISION[dept];
    }
    return {
      id: 'khac',
      name: 'Đơn vị khác / Chưa phân nhóm',
      shortName: 'Khác',
      color: '#6B7280',
      departments: [],
    };
  }

  /**
   * Tạo dữ liệu mẫu thực tế (có vài bản trùng lặp & bộ phận chưa đăng ký)
   * để HR trải nghiệm đầy đủ tính năng trước khi nối Sheet thật.
   */
  function generateDemoPayload() {
    const firstNames = [
      'Nguyễn Minh Tuấn', 'Trần Thị Thu Hà', 'Lê Hoàng Nam', 'Phạm Ngọc Lan',
      'Huỳnh Quốc Bảo', 'Võ Thị Kim Anh', 'Đặng Thanh Tùng', 'Bùi Phương Thảo',
      'Đỗ Hữu Phước', 'Ngô Thị Mỹ Duyên', 'Dương Gia Huy', 'Lý Ngọc Hân',
      'Phan Anh Khoa', 'Trương Thị Bích Ngọc', 'Vũ Đức Mạnh', 'Hồ Thị Thanh Trúc',
      'Mai Xuân Trường', 'Lâm Nhật Quang', 'Tạ Thị Hồng Nhung', 'Châu Vĩnh Khang',
      'Nguyễn Thị Yến Nhi', 'Trần Quốc Khánh', 'Lê Thị Cẩm Tú', 'Phạm Văn Hùng',
      'Nguyễn Hoàng Phúc', 'Võ Minh Trí', 'Đinh Thị Ngọc Mai', 'Cao Tiến Dũng',
    ];

    // Giữ lại 3 bộ phận cố tình có 0 lượt đăng ký để minh họa cảnh báo HR
    const zeroDepts = new Set([
      'Phòng Du học và Việc làm ngoài nước',
      'Khối DLNN - Ban Giám đốc',
      'Khối DLQT - Phòng Du lịch tàu biển & Đại lý hàng hải',
    ]);

    const activeDepts = ALL_DEPARTMENTS.filter(function (d) { return !zeroDepts.has(d); });
    const records = [];
    const baseTime = new Date('2026-11-30T08:30:00+07:00').getTime();

    // Tạo 112 lượt đăng ký rải đều 5 ngày
    let seed = 42;
    function rand() {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    }

    const totalBase = 112;
    for (let i = 0; i < totalBase; i++) {
      const dept = activeDepts[i % activeDepts.length];
      const baseName = firstNames[i % firstNames.length];
      const suffix = i >= firstNames.length ? ' ' + ['A', 'B', 'C', 'D'][Math.floor(i / firstNames.length) % 4] : '';
      const fullName = (baseName + suffix).trim();

      const rRole = rand();
      let role = ROLES[0].value;
      if (rRole > 0.90) role = ROLES[1].value;
      else if (rRole > 0.80) role = ROLES[2].value;
      else if (rRole > 0.72) role = ROLES[3].value;

      const menu = rand() < 0.17 ? 'Ăn chay' : 'Ăn mặn';
      const dayOffset = Math.floor(rand() * 4);
      const minuteOffset = Math.floor(rand() * 540);
      const ts = new Date(baseTime + dayOffset * 86400000 + minuteOffset * 60000);

      records.push({
        rowNumber: i + 2,
        timestamp: ts.toISOString(),
        fullName: fullName,
        role: role,
        department: dept,
        menu: menu,
        hrStatus: '',
        hrNote: '',
      });
    }

    // Thêm 3 lượt nộp trùng thực tế (nhân viên nộp lại để đổi món hoặc nộp nhầm 2 lần)
    records.push({
      rowNumber: 114,
      timestamp: new Date('2026-12-03T09:12:00+07:00').toISOString(),
      fullName: 'Nguyễn Minh Tuấn',
      role: ROLES[0].value,
      department: activeDepts[0],
      menu: 'Ăn chay', // Đổi từ Ăn mặn sang Ăn chay
      hrStatus: '',
      hrNote: '',
    });
    records.push({
      rowNumber: 115,
      timestamp: new Date('2026-12-03T09:40:00+07:00').toISOString(),
      fullName: 'tran thi thu ha', // Không dấu + chữ thường
      role: ROLES[0].value,
      department: activeDepts[1],
      menu: 'Ăn mặn',
      hrStatus: '',
      hrNote: '',
    });
    records.push({
      rowNumber: 116,
      timestamp: new Date('2026-12-03T10:15:00+07:00').toISOString(),
      fullName: 'Lê Hoàng Nam',
      role: ROLES[0].value,
      department: 'Phòng Công nghệ thông tin', // Trùng tên khác bộ phận
      menu: 'Ăn mặn',
      hrStatus: '',
      hrNote: '',
    });

    // Sắp xếp theo thời gian giống Google Sheets
    records.sort(function (a, b) {
      return new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime();
    });
    records.forEach(function (rec, idx) {
      rec.rowNumber = idx + 2;
    });

    // Định mức mẫu cho một số bộ phận
    const quotas = {};
    ALL_DEPARTMENTS.forEach(function (dept, idx) {
      quotas[dept] = dept.indexOf('Ban ') !== -1 ? 4 : 6 + (idx % 5) * 2;
    });

    return {
      ok: true,
      demo: true,
      generatedAt: new Date().toISOString(),
      meta: {
        eventTitle: 'Ngày hội Lữ hành Saigontourist Travel 2027',
        spreadsheetName: 'Dữ liệu mẫu (Demo Mode)',
        responseSheetName: 'Form Responses 1',
        formUrl: (window.NHLH27_CONFIG && window.NHLH27_CONFIG.FORM_URL) || '',
        totalRows: records.length,
        hasQuotas: true,
      },
      quotas: quotas,
      records: records,
    };
  }

  return {
    DIVISIONS: DIVISIONS,
    ROLES: ROLES,
    MENUS: MENUS,
    ALL_DEPARTMENTS: ALL_DEPARTMENTS,
    getDivisionForDepartment: getDivisionForDepartment,
    generateDemoPayload: generateDemoPayload,
  };
})();
