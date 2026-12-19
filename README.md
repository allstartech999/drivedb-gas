# DriveDB (for Google Apps Script)

ฐานข้อมูลแบบ **Plug & Play** สำหรับ **Google Apps Script (V8)** ล้วนๆ ที่เก็บข้อมูลและ Index ไว้บน **Google Drive** รองรับการใช้งานทั้งแบบ:
- **Single-File Drop-In** (`dist/DriveDB.gs`) — วางไฟล์เดียวจบ
- **GAS Library** (`src/`) — แชร์ `Script ID` ให้โปรเจกต์อื่นเอาไปใช้ทันที

> **Zero-Config:** ถ้าเปิด Advanced Drive Service (`Drive v3`) ระบบจะใช้โหมดความเร็วสูงให้อัตโนมัติ แต่ถ้าไม่ได้เปิดจะ fallback ไปใช้ `DriveApp` โดยไม่ error

---

## โครงสร้างโปรเจกต์

```text
drivedb-gas/
├── src/
│   ├── appsscript.json       # เปิด Drive API v3 (optional แต่แนะนำ)
│   ├── Constants.gs          # Config, Error Codes, Helpers
│   ├── StorageAdapter.gs     # Auto-fallback Drive v3 / DriveApp
│   ├── CacheLayer.gs         # L1 RAM + L2 Chunked CacheService (<= 80 KB/chunk)
│   ├── IndexEngine.gs        # PK / Unique / Inverted / Range Index
│   ├── Table.gs              # CRUD, Sharding, Lock, Tombstone, Compact, Repair
│   ├── SheetBridge.gs        # importFromSheet / exportToSheet
│   ├── DriveDB.gs            # Public Factory API (สำหรับ GAS Library)
│   └── Test.gs               # Smoke test สำหรับรันใน GAS Editor
├── dist/
│   └── DriveDB.gs            # ไฟล์เดียวพร้อม copy-paste ใช้งานทันที
├── test/
│   └── run_tests.mjs         # Unit tests (Node.js mock GAS)
└── build.mjs                 # สคริปต์รวม src/*.gs -> dist/DriveDB.gs
```

---

## วิธีติดตั้ง

### วิธีที่ 1: Single-File Drop-In (เร็วที่สุด)
1. Copy เนื้อหาจาก [dist/DriveDB.gs](./dist/DriveDB.gs)
2. ในโปรเจกต์ GAS ของคุณ กด `+` → **Script** → ตั้งชื่อ `DriveDB` → วางโค้ดลงไป
3. *(แนะนำ)* เพิ่ม **Services** → **Drive API** (`v3`) เพื่อความเร็วสูงสุด
4. เรียกใช้ `DriveDB.connect()` ได้ทันที!

### วิธีที่ 2: Deploy เป็น GAS Library (แชร์ให้คนอื่น)
1. สร้างโปรเจกต์ GAS ใหม่ แล้ววางไฟล์ทั้งหมดจาก `src/` (หรือใช้ `clasp push` จากโฟลเดอร์ `src/`)
2. กด **Deploy → New deployment → Versioned library** (หรือสร้าง Version)
3. ตั้ง Share โปรเจกต์เป็น *Anyone with the link can view* (หรือภายในองค์กร)
4. คนอื่นแค่กด **`+` ที่ Libraries** → วาง `Script ID` → ตั้งชื่อ `DriveDB` → เรียกใช้ `DriveDB.connect()` ได้เลย

---

## ตัวอย่างการใช้งาน

```javascript
// 1. เชื่อมต่อแบบ Zero-Config (สร้าง/จำโฟลเดอร์ DriveDB อัตโนมัติ)
const db = DriveDB.connect();

// หรือระบุชื่อ / Folder ID เอง
// const db = DriveDB.create('SchoolDB');
// const db = DriveDB.openById('YOUR_FOLDER_ID');

// 2. กำหนดตาราง + Index (ทำซ้ำได้, เพิ่ม index ใหม่จะ auto-rebuild ให้)
db.defineTable('students', {
  primaryKey: 'id',
  autoId: 'seq',               // 'uuid' | 'seq'
  unique: ['code'],            // ห้ามซ้ำ + ค้นหา O(1)
  indexes: ['grade', 'room', 'status'],
  rangeIndexes: ['score'],     // รองรับ gt/gte/lt/lte แบบ binary search
  shardSize: 1500,             // records ต่อไฟล์
  required: ['name'],
  defaults: { status: 'active' }
});

const students = db.table('students');

// 3. เพิ่มข้อมูล (รองรับทั้งทีละแถวและ batch)
students.insert({ code: '67001', name: 'สมชาย', grade: 'M1', room: '1', score: 85 });
students.insertMany([
  { code: '67002', name: 'สมหญิง', grade: 'M1', room: '1', score: 92 },
  { code: '67003', name: 'กิตติ', grade: 'M1', room: '2', score: 70 }
]);

// 4. ค้นหา
const s1 = students.findById('1');
const s2 = students.findUnique('code', '67002');
const list = students.where(
  { grade: 'M1', score: { gte: 80 } },
  { orderBy: 'score', order: 'desc', limit: 20, select: ['id', 'name', 'score'] }
);

// Operators ที่รองรับใน where():
// eq, ne, in, gt, gte, lt, lte, contains, startsWith

// 5. แก้ไข (รองรับ Optimistic Locking ด้วย expectedVersion)
students.update('1', { room: '2', score: 95 }, { expectedVersion: s1._v });
students.upsert({ id: '4', code: '67004', name: 'มานะ', grade: 'M2', room: '1', score: 78 });

// 6. ลบ (Soft delete / Tombstone)
students.delete('4');

// 7. บำรุงรักษา & ตรวจสอบสุขภาพ
students.healthCheck();
students.compact();            // เคลียร์ข้อมูลที่ลบแล้ว + จัด shard ใหม่
students.rebuildIndex();       // สร้าง index ใหม่จาก shards

// 8. Import / Export กับ Google Sheets
db.importFromSheet('students', 'SPREADSHEET_ID', 'Sheet1');
db.exportToSheet('students', 'SPREADSHEET_ID', 'Exported', { status: 'active' });
```

---

## Build & Test (สำหรับผู้พัฒนา)

```bash
node build.mjs            # รวม src/*.gs -> dist/DriveDB.gs
node test/run_tests.mjs   # รันชุดทดสอบจำลองทั้ง DriveApp และ Drive v3
```

---

## Error Codes มาตรฐาน

| Code | ความหมาย |
| :--- | :--- |
| `LOCK_TIMEOUT` | รอ `LockService` นานเกินกำหนด |
| `UNIQUE_VIOLATION` | Primary Key หรือ Unique field ซ้ำ |
| `NOT_FOUND` | ไม่พบ record / sheet |
| `VALIDATION_ERROR` | ขาด required field หรือรูปแบบ record ไม่ถูกต้อง |
| `VERSION_CONFLICT` | `_v` ไม่ตรงกับค่าปัจจุบัน (optimistic lock) |
| `INVALID_ARGUMENT` | ส่ง parameter ไม่ถูกต้อง |
