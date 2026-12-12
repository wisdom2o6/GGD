import { isEmail, isPassword, isUsername, type RegistrationFields } from '../../shared/authFields.ts';
import { AuthRequestError } from '../network/AuthClient.ts';

export const usernameHint = '4–32 ký tự gồm chữ cái Latin, chữ số hoặc dấu gạch dưới.';
export const passwordHint = '15–128 ký tự Unicode, bao gồm khoảng trắng.';

export function validateLogin(identifier: string, password: string) {
  return {
    identifier: (identifier.includes('@') ? isEmail(identifier) : isUsername(identifier))
      ? '' : 'Nhập tên đăng nhập hoặc email hợp lệ.',
    password: isPassword(password) ? '' : 'Nhập mật khẩu có từ 15 đến 128 ký tự Unicode.',
  };
}

export function validateRegistration(fields: RegistrationFields) {
  return {
    username: isUsername(fields.username) ? '' : 'Tên đăng nhập cần có 4–32 chữ cái Latin, chữ số hoặc dấu gạch dưới.',
    email: isEmail(fields.email) ? '' : 'Nhập địa chỉ email hợp lệ.',
    password: isPassword(fields.password) ? '' : 'Nhập mật khẩu có từ 15 đến 128 ký tự Unicode.',
    confirmPassword: fields.confirmPassword && fields.confirmPassword === fields.password
      ? '' : 'Nhập lại mật khẩu giống hệt mật khẩu đã nhập.',
  };
}

const messages: Record<string, string> = {
  INVALID_FIELDS: 'Thông tin chưa hợp lệ. Hãy kiểm tra các trường và thử lại.',
  INVALID_CREDENTIALS: 'Tên đăng nhập, email hoặc mật khẩu không đúng.',
  ACCOUNT_CONFLICT: 'Không thể tạo tài khoản với thông tin đã nhập. Thử đăng nhập nếu bạn đã có tài khoản.',
  INVALID_ORIGIN: 'Không thể xác thực từ địa chỉ trang này.',
  UNAUTHORIZED: 'Phiên không còn hiệu lực. Hãy đăng nhập lại.',
  RATE_LIMITED: 'Bạn đã gửi quá nhiều yêu cầu.',
  DB_BUSY: 'Dịch vụ đang bận. Hãy thử lại sau.',
  AUTH_HTTP_BUSY: 'Dịch vụ đang bận. Hãy thử lại sau.',
  AUTH_HASH_BUSY: 'Dịch vụ đang bận. Hãy thử lại sau.',
  DATABASE_UNAVAILABLE: 'Dịch vụ xác thực tạm thời gián đoạn.',
  AUTH_UNAVAILABLE: 'Dịch vụ xác thực tạm thời gián đoạn.',
  REQUEST_TIMEOUT: 'Yêu cầu quá thời gian chờ. Hãy kiểm tra kết nối.',
  NETWORK_FAILURE: 'Không thể kết nối với dịch vụ xác thực.',
};

export function authFeedback(error: unknown) {
  const code = error instanceof AuthRequestError ? error.code : '';
  const message = Object.hasOwn(messages, code) ? messages[code] : 'Dịch vụ xác thực gặp lỗi. Hãy thử lại sau.';
  return { message, retryAt: error instanceof AuthRequestError ? error.retryAt : undefined };
}
