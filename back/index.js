const express = require('express');
const cors = require('cors');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');

const app = express();
const PORT = 5000;

// Middleware
app.use(cors());
app.use(express.json());

// SQLite DB 설정
const dbPath = path.join(__dirname, 'database.db');
const db = new sqlite3.Database(dbPath);

// 사용자 테이블 생성
db.serialize(() => {
  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT NOT NULL UNIQUE,
      gender TEXT NOT NULL CHECK(gender IN ('남', '여')),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // 인증 코드 임시 저장 테이블
  db.run(`
    CREATE TABLE IF NOT EXISTS verification_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      phone TEXT NOT NULL,
      code TEXT NOT NULL,
      expires_at DATETIME NOT NULL,
      verified INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);
});

// 인증 코드 생성 (6자리)
function generateVerificationCode() {
  return Math.floor(100000 + Math.random() * 900000).toString();
}

// SMS 발송 API (인증번호 발송)
app.post('/api/send-verification', (req, res) => {
  const { phone } = req.body;

  if (!phone) {
    return res.status(400).json({ success: false, message: '전화번호를 입력해주세요.' });
  }

  // 전화번호 형식 검증
  const phoneRegex = /^01[0-9]{8,9}$/;
  if (!phoneRegex.test(phone.replace(/-/g, ''))) {
    return res.status(400).json({ success: false, message: '올바른 전화번호 형식이 아닙니다.' });
  }

  const code = generateVerificationCode();
  const expiresAt = new Date(Date.now() + 3 * 60 * 1000); // 3분 후 만료

  // 기존 인증 코드 삭제
  db.run('DELETE FROM verification_codes WHERE phone = ?', [phone], (err) => {
    if (err) {
      return res.status(500).json({ success: false, message: '서버 오류가 발생했습니다.' });
    }

    // 새 인증 코드 저장
    db.run(
      'INSERT INTO verification_codes (phone, code, expires_at) VALUES (?, ?, ?)',
      [phone, code, expiresAt.toISOString()],
      (err) => {
        if (err) {
          return res.status(500).json({ success: false, message: '서버 오류가 발생했습니다.' });
        }

        // 실제 서비스에서는 SMS API (CoolSMS, Twilio 등)를 사용하여 발송
        // 개발 환경에서는 콘솔에 출력
        console.log(`[SMS 발송] ${phone}: 인증번호 ${code}`);

        res.json({
          success: true,
          message: '인증번호가 발송되었습니다.',
          // 개발용: 실제 서비스에서는 code를 응답에 포함하면 안됨
          devCode: process.env.NODE_ENV === 'development' ? code : undefined
        });
      }
    );
  });
});

// 인증번호 확인 API
app.post('/api/verify-code', (req, res) => {
  const { phone, code } = req.body;

  if (!phone || !code) {
    return res.status(400).json({ success: false, message: '전화번호와 인증번호를 입력해주세요.' });
  }

  db.get(
    'SELECT * FROM verification_codes WHERE phone = ? AND code = ? AND verified = 0',
    [phone, code],
    (err, row) => {
      if (err) {
        return res.status(500).json({ success: false, message: '서버 오류가 발생했습니다.' });
      }

      if (!row) {
        return res.status(400).json({ success: false, message: '인증번호가 일치하지 않습니다.' });
      }

      // 만료 시간 확인
      if (new Date(row.expires_at) < new Date()) {
        return res.status(400).json({ success: false, message: '인증번호가 만료되었습니다.' });
      }

      // 인증 완료 처리
      db.run('UPDATE verification_codes SET verified = 1 WHERE id = ?', [row.id], (err) => {
        if (err) {
          return res.status(500).json({ success: false, message: '서버 오류가 발생했습니다.' });
        }

        res.json({ success: true, message: '인증이 완료되었습니다.' });
      });
    }
  );
});

// 회원가입 API
app.post('/api/register', (req, res) => {
  const { name, phone, gender } = req.body;

  // 입력 검증
  if (!name || !phone || !gender) {
    return res.status(400).json({ success: false, message: '모든 필드를 입력해주세요.' });
  }

  if (!['남', '여'].includes(gender)) {
    return res.status(400).json({ success: false, message: '성별을 선택해주세요.' });
  }

  // 인증 완료 여부 확인
  db.get(
    'SELECT * FROM verification_codes WHERE phone = ? AND verified = 1',
    [phone],
    (err, row) => {
      if (err) {
        return res.status(500).json({ success: false, message: '서버 오류가 발생했습니다.' });
      }

      if (!row) {
        return res.status(400).json({ success: false, message: '전화번호 인증을 먼저 완료해주세요.' });
      }

      // 사용자 등록
      db.run(
        'INSERT INTO users (name, phone, gender) VALUES (?, ?, ?)',
        [name, phone, gender],
        function(err) {
          if (err) {
            if (err.message.includes('UNIQUE constraint failed')) {
              return res.status(400).json({ success: false, message: '이미 등록된 전화번호입니다.' });
            }
            return res.status(500).json({ success: false, message: '서버 오류가 발생했습니다.' });
          }

          // 사용된 인증 코드 삭제
          db.run('DELETE FROM verification_codes WHERE phone = ?', [phone]);

          res.json({
            success: true,
            message: '회원가입이 완료되었습니다.',
            userId: this.lastID
          });
        }
      );
    }
  );
});

// 회원 목록 조회 API (테스트용)
app.get('/api/users', (req, res) => {
  db.all('SELECT id, name, phone, gender, created_at FROM users', [], (err, rows) => {
    if (err) {
      return res.status(500).json({ success: false, message: '서버 오류가 발생했습니다.' });
    }
    res.json({ success: true, users: rows });
  });
});

app.listen(PORT, () => {
  console.log(`서버가 http://localhost:${PORT} 에서 실행중입니다.`);
});
