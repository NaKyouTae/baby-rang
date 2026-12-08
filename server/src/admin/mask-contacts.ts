/**
 * 어드민 목록에 나가는 연락처를 가린다. 전체 값은 회원 상세(users/:id)에서만 내려준다.
 * 화면에서 가리면 응답에는 원문이 그대로 남으니 서버에서 가려서 보낸다.
 */
const CONTACT_KEYS = new Set(['phone', 'email', 'buyerTel', 'buyerEmail']);

/** 01012345678 → 010-****-5678. 끝 네 자리는 목록 검색에 쓴다. */
export function maskPhone(phone: string): string {
  const d = phone.replace(/\D/g, '');
  if (d.length === 11) return `${d.slice(0, 3)}-****-${d.slice(7)}`;
  if (d.length === 10) return `${d.slice(0, 3)}-***-${d.slice(6)}`;
  return phone.replace(/\d(?=\d{4})/g, '*');
}

/** kim1234@gmail.com → ki*****@gmail.com. 도메인은 남겨 어느 계정인지는 알아보게 한다. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at <= 0) return '*'.repeat(email.length);
  const local = email.slice(0, at);
  const keep = local.length <= 2 ? 1 : 2;
  return `${local.slice(0, keep)}${'*'.repeat(Math.max(local.length - keep, 3))}${email.slice(at)}`;
}

export function maskContacts<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => maskContacts(v)) as T;
  if (value && Object.getPrototypeOf(value) === Object.prototype) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] =
        CONTACT_KEYS.has(k) && typeof v === 'string'
          ? /email/i.test(k)
            ? maskEmail(v)
            : maskPhone(v)
          : maskContacts(v);
    }
    return out as T;
  }
  return value;
}
