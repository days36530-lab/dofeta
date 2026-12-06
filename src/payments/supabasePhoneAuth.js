const PHONE_PATTERN = /^\+[1-9]\d{7,14}$/;
const OTP_PATTERN = /^\d{4,10}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const isE164Phone = value => typeof value === 'string' && PHONE_PATTERN.test(value);
export const isSmsOtp = value => typeof value === 'string' && OTP_PATTERN.test(value);

export class SupabasePhoneAuth {
  constructor({ url, anonKey, fetchImpl = globalThis.fetch }) {
    this.url = String(url).replace(/\/+$/, '');
    this.anonKey = String(anonKey);
    this.fetchImpl = fetchImpl;
  }

  async sendOtp(phone) {
    if (!isE164Phone(phone)) throw new Error('PHONE_INVALID');
    await this.post('otp', { phone, create_user: true });
  }

  async verifyOtp(phone, token) {
    if (!isE164Phone(phone) || !isSmsOtp(token)) throw new Error('OTP_INVALID');
    const result = await this.post('verify', { phone, token, type: 'sms' });
    const user = result.user;
    if (!user || !UUID_PATTERN.test(String(user.id || '')) || user.phone !== phone) {
      throw new Error('SUPABASE_AUTH_RESPONSE_INVALID');
    }
    return { id: user.id, phone: user.phone };
  }

  async post(endpoint, payload) {
    let response;
    try {
      response = await this.fetchImpl(`${this.url}/auth/v1/${endpoint}`, {
        method: 'POST',
        headers: {
          apikey: this.anonKey,
          'content-type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      throw new Error('SUPABASE_AUTH_UNAVAILABLE');
    }

    if (!response.ok) {
      if (response.status === 429) throw new Error('SUPABASE_RATE_LIMIT');
      if (endpoint === 'verify' && [400, 401, 422].includes(response.status)) throw new Error('OTP_INVALID');
      if (endpoint === 'otp' && [400, 422].includes(response.status)) throw new Error('OTP_SEND_FAILED');
      throw new Error('SUPABASE_AUTH_UNAVAILABLE');
    }
    try {
      return await response.json();
    } catch {
      throw new Error('SUPABASE_AUTH_RESPONSE_INVALID');
    }
  }
}
