import { Resend } from "resend";
import type { Env } from "./env";
import type { SupportedLanguage } from "./lib/languages";

type Mail = [subject: string, text: string];

// Development logs the mail instead, so its link can be opened without a mail
// account; production without a configuration is an error, never a lost mail.
export async function sendMail(env: Env, to: string, subject: string, text: string): Promise<void> {
  if (!env.RESEND_API_KEY || !env.MAIL_FROM) {
    if (env.APP_ENV === "production") throw new Error("Authentication email delivery is not configured");
    console.info(`[filo] mail to ${to}: ${subject}\n${text}`);
    return;
  }
  const result = await new Resend(env.RESEND_API_KEY).emails.send({ from: env.MAIL_FROM, to, subject, text });
  if (result.error) {
    console.error(`auth email delivery failed subject=${subject}`, result.error);
    throw result.error;
  }
}

const EMAIL_CHANGE: Record<SupportedLanguage, (url: string) => Mail> = {
  ja: (url) => [
    "Filo メールアドレスの確認",
    `Filo のメールアドレスをこのアドレスに変更するには、1 時間以内に次のリンクを開いてください。\n\n${url}\n\n心当たりがない場合は、このメールを無視してください。メールアドレスは変わりません。\n`,
  ],
  en: (url) => [
    "Filo: confirm your email address",
    `To change your Filo email address to this one, open the following link within 1 hour.\n\n${url}\n\nIf you did not request this, ignore this email. Your address will not change.\n`,
  ],
  zh: (url) => [
    "Filo 邮箱地址确认",
    `要将 Filo 的邮箱更改为此地址，请在 1 小时内打开以下链接。\n\n${url}\n\n如果这不是您本人的操作，请忽略此邮件，邮箱地址不会更改。\n`,
  ],
  ko: (url) => [
    "Filo 이메일 주소 확인",
    `Filo 이메일 주소를 이 주소로 변경하려면 1시간 이내에 다음 링크를 여세요.\n\n${url}\n\n요청한 적이 없다면 이 메일을 무시하세요. 이메일 주소는 변경되지 않습니다.\n`,
  ],
  es: (url) => [
    "Filo: confirma tu correo electrónico",
    `Para cambiar el correo electrónico de Filo a esta dirección, abre el siguiente enlace antes de 1 hora.\n\n${url}\n\nSi no lo has solicitado, ignora este mensaje. Tu correo no cambiará.\n`,
  ],
};

export const emailChangeMail = (language: SupportedLanguage, url: string): Mail => EMAIL_CHANGE[language](url);

// Sent to the current address, so a hijacked session cannot move it unseen.
const EMAIL_CHANGE_NOTICE: Record<SupportedLanguage, Mail> = {
  ja: [
    "Filo メールアドレスの変更を受け付けました",
    "Filo のアカウントで、メールアドレスを変更する操作がありました。新しいアドレスに届いた確認メールのリンクを開くと、変更が完了します。\n\n心当たりがない場合は、サインイン画面の「パスワードをお忘れですか？」からすぐにパスワードを再設定してください。すべての端末からサインアウトされます。\n",
  ],
  en: [
    "Filo: email address change requested",
    "Someone asked to change the email address of your Filo account. The change completes when the link sent to the new address is opened.\n\nIf this was not you, reset your password right away from “Forgot your password?” on the sign-in screen. Every device will be signed out.\n",
  ],
  zh: [
    "Filo 已收到更改邮箱的请求",
    "您的 Filo 账户收到了更改邮箱地址的请求。打开发送到新地址的确认链接后，更改即完成。\n\n如果这不是您本人的操作，请立即通过登录页面的“忘记密码？”重置密码。所有设备都将退出登录。\n",
  ],
  ko: [
    "Filo 이메일 주소 변경 요청이 접수되었습니다",
    "Filo 계정의 이메일 주소를 변경하는 요청이 있었습니다. 새 주소로 보낸 확인 링크를 열면 변경이 완료됩니다.\n\n본인이 요청하지 않았다면 로그인 화면의 ‘비밀번호를 잊으셨나요?’에서 즉시 비밀번호를 재설정하세요. 모든 기기에서 로그아웃됩니다.\n",
  ],
  es: [
    "Filo: solicitud de cambio de correo",
    "Se ha solicitado cambiar el correo electrónico de tu cuenta de Filo. El cambio se completa al abrir el enlace enviado a la nueva dirección.\n\nSi no has sido tú, restablece tu contraseña ahora desde «¿Olvidaste tu contraseña?» en la pantalla de inicio de sesión. Se cerrará la sesión en todos los dispositivos.\n",
  ],
};

export const emailChangeNotice = (language: SupportedLanguage): Mail => EMAIL_CHANGE_NOTICE[language];
