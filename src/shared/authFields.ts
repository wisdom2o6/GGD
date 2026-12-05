export const isUsername = (value: string) => /^[A-Za-z0-9_]{4,32}$/.test(value);

export function isEmail(value: string) {
  const [local, domain, extra] = value.split('@');
  return !(value.length > 254 || !local || local.length > 64 || !domain || extra !== undefined ||
      !/^[A-Za-z0-9!#$%&'*+\/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+\/=?^_`{|}~-]+)*$/.test(local) ||
      !domain.includes('.') || !domain.split('.').every(label => /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(label)));
}

export function isPassword(value: string) {
  if (value.length < 15 || value.length > 256 || /[\uD800-\uDFFF]/u.test(value)) return false;
  const length = [...value].length;
  return length >= 15 && length <= 128;
}

export interface RegistrationFields {
  username: string;
  email: string;
  password: string;
  confirmPassword: string;
}
