import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
} from 'node:crypto';

/**
 * 회원 연락처(전화번호·이메일)를 DB 에 암호문으로 둔다.
 *
 * AES-256-GCM 으로 암호화하고 앞에 버전 표시를 붙인다(enc:v1:...).
 * 표시가 있으면 암호문, 없으면 이관 전 평문이라 읽을 때 둘 다 받아 준다.
 *
 * 암호문은 매번 달라 검색이 안 된다. 전화번호로 회원을 찾는 곳(소셜 계정 연결)은
 * 같은 번호면 늘 같은 값이 나오는 HMAC(phoneHash)으로 찾는다.
 */
const PREFIX = 'enc:v1:';
const IV_BYTES = 12;
const TAG_BYTES = 16;

let encKey: Buffer | null = null;
let hashKey: Buffer | null = null;

function keyFrom(name: string): Buffer {
  const raw = process.env[name];
  if (!raw)
    throw new Error(`${name} 환경변수가 없다. 회원 연락처를 암호화할 수 없다.`);
  const key = Buffer.from(raw, 'base64');
  if (key.length !== 32) {
    throw new Error(`${name} 는 32바이트를 base64 로 적은 값이어야 한다.`);
  }
  return key;
}

/** 서버가 뜰 때 키를 미리 읽어, 키가 없으면 첫 로그인이 아니라 기동에서 멈추게 한다. */
export function loadFieldKeys() {
  encKey = keyFrom('FIELD_ENCRYPTION_KEY');
  hashKey = keyFrom('FIELD_HASH_KEY');
}

export function isEncrypted(value: string) {
  return value.startsWith(PREFIX);
}

export function encryptField(value: string): string {
  if (isEncrypted(value)) return value;
  encKey ??= keyFrom('FIELD_ENCRYPTION_KEY');
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', encKey, iv);
  const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return (
    PREFIX + Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')
  );
}

export function decryptField(value: string): string {
  if (!isEncrypted(value)) return value;
  encKey ??= keyFrom('FIELD_ENCRYPTION_KEY');
  const buf = Buffer.from(value.slice(PREFIX.length), 'base64');
  const decipher = createDecipheriv(
    'aes-256-gcm',
    encKey,
    buf.subarray(0, IV_BYTES),
  );
  decipher.setAuthTag(buf.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  return Buffer.concat([
    decipher.update(buf.subarray(IV_BYTES + TAG_BYTES)),
    decipher.final(),
  ]).toString('utf8');
}

/** 전화번호 검색용 값. 숫자만 남겨 표기가 달라도 같은 번호면 같은 값이 나온다. */
export function phoneHash(phone: string): string {
  hashKey ??= keyFrom('FIELD_HASH_KEY');
  return createHmac('sha256', hashKey)
    .update(phone.replace(/\D/g, ''))
    .digest('hex');
}

/**
 * 조회 결과 어디에 있든(include·select 로 딸려 온 회원까지) 암호문을 풀어 준다.
 * 날짜·Decimal 같은 객체는 건드리지 않게 일반 객체와 배열만 따라 들어간다.
 */
export function decryptDeep<T>(value: T): T {
  if (typeof value === 'string') {
    return (isEncrypted(value) ? decryptField(value) : value) as T;
  }
  if (Array.isArray(value)) {
    return value.map((v) => decryptDeep(v)) as T;
  }
  if (value && Object.getPrototypeOf(value) === Object.prototype) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = decryptDeep(v);
    return out as T;
  }
  return value;
}

/** 회원 쓰기 데이터의 연락처를 암호화하고, 전화번호가 바뀌면 검색값도 함께 바꾼다. */
export function encryptUserData(data: unknown): unknown {
  if (Array.isArray(data)) return data.map(encryptUserData);
  if (!data || typeof data !== 'object') return data;
  const out = { ...(data as Record<string, unknown>) };
  if ('phone' in out) {
    const phone = plainOf(out.phone);
    if (typeof phone === 'string') {
      out.phone = encryptField(phone);
      out.phoneHash = phoneHash(phone);
    } else if (phone === null) {
      out.phoneHash = null;
    }
  }
  if ('email' in out) {
    const email = plainOf(out.email);
    if (typeof email === 'string') out.email = encryptField(email);
  }
  return out;
}

// update 는 값을 { set: '...' } 로도 받는다.
function plainOf(v: unknown): unknown {
  if (v && typeof v === 'object' && 'set' in v)
    return (v as { set: unknown }).set;
  return v;
}

/** where 의 전화번호 일치 조건을 검색값 조건으로 바꾼다. 암호문은 직접 비교가 안 된다. */
export function rewriteUserWhere(where: unknown): unknown {
  if (!where || typeof where !== 'object') return where;
  const w = where as Record<string, unknown>;
  const phone = plainEquals(w.phone);
  if (typeof phone !== 'string') return where;
  const rest = { ...w };
  delete rest.phone;
  return { ...rest, phoneHash: phoneHash(phone) };
}

function plainEquals(v: unknown): unknown {
  if (v && typeof v === 'object' && 'equals' in v) {
    return (v as { equals: unknown }).equals;
  }
  return v;
}
