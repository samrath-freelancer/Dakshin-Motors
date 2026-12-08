import {env} from './env.ts';
import {logger} from './logger.ts';

interface SendEmailInput {
  to: string | string[];
  subject: string;
  html: string;
  text: string;
}

export interface SendEmailResult {
  sent: boolean;
  provider: 'resend' | 'preview';
  id?: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const RESEND_FALLBACK_FROM = 'Dakshin Motors <onboarding@resend.dev>';
let useOnboardingFallback = false;

async function postResendEmail(fromAddress: string, input: SendEmailInput): Promise<Response> {
  return fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: fromAddress,
      to: Array.isArray(input.to) ? input.to : [input.to],
      subject: input.subject,
      html: input.html,
      text: input.text,
    }),
  });
}

export async function sendEmail(input: SendEmailInput): Promise<SendEmailResult> {
  if (!env.RESEND_API_KEY) {
    return {sent: false, provider: 'preview'};
  }

  try {
    const preferredFrom = useOnboardingFallback ? RESEND_FALLBACK_FROM : env.EMAIL_FROM;
    let res = await postResendEmail(preferredFrom, input);

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      const isUnverifiedDomain = res.status === 403 && /domain is not verified/i.test(errText);

      if (isUnverifiedDomain && !preferredFrom.includes('onboarding@resend.dev')) {
        useOnboardingFallback = true;
        logger.info('Configured EMAIL_FROM domain is not verified on Resend; using onboarding@resend.dev fallback');
        res = await postResendEmail(RESEND_FALLBACK_FROM, input);
        if (res.ok) {
          const data = (await res.json().catch(() => ({}))) as {id?: string};
          logger.info({emailId: data.id}, 'Transactional email sent via Resend fallback sender');
          return {sent: true, provider: 'resend', id: data.id};
        }
        const retryErr = await res.text().catch(() => '');
        logger.info({status: res.status, reason: retryErr.slice(0, 160)}, 'Resend fallback email skipped');
        return {sent: false, provider: 'resend'};
      }

      if (res.status === 403 && /only send testing emails/i.test(errText)) {
        logger.info('Resend sandbox mode only delivers to verified owner email; skipping external recipient');
        return {sent: false, provider: 'resend'};
      }

      logger.warn({status: res.status, body: errText.slice(0, 200)}, 'Resend email delivery returned non-OK status');
      return {sent: false, provider: 'resend'};
    }

    const data = (await res.json().catch(() => ({}))) as {id?: string};
    logger.info({emailId: data.id}, 'Transactional email sent via Resend');
    return {sent: true, provider: 'resend', id: data.id};
  } catch (err) {
    logger.warn({err: err instanceof Error ? err.message : String(err)}, 'Resend email request failed');
    return {sent: false, provider: 'resend'};
  }
}

export async function sendVerificationOtpEmail(
  to: string,
  name: string,
  otp: string,
  businessName = 'Dakshin Motors'
): Promise<SendEmailResult> {
  const safeName = escapeHtml(name || 'Rider');
  const safeBusiness = escapeHtml(businessName);
  const safeOtp = escapeHtml(otp);
  return sendEmail({
    to,
    subject: `${otp} is your ${businessName} verification code`,
    text: `Hi ${name || 'Rider'},\n\nYour ${businessName} verification code is: ${otp}\nThis code expires in 5 minutes.\n`,
    html: `<div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#111317;">
      <h2 style="margin:0 0 12px;">${safeBusiness}</h2>
      <p>Hi ${safeName},</p>
      <p>Use the verification code below to confirm your email address (valid for 5 minutes):</p>
      <div style="font-size:28px;font-weight:700;letter-spacing:6px;padding:14px 18px;background:#F4F4F1;border-radius:8px;display:inline-block;margin:12px 0;">${safeOtp}</div>
      <p style="font-size:12px;color:#666;">If you did not request this code, you can safely ignore this email.</p>
    </div>`,
  });
}

export async function sendPasswordResetEmail(
  to: string,
  token: string,
  businessName = 'Dakshin Motors'
): Promise<SendEmailResult> {
  const safeBusiness = escapeHtml(businessName);
  const safeToken = escapeHtml(token);
  const resetUrl = `${env.APP_URL.replace(/\/$/, '')}/account?resetToken=${encodeURIComponent(token)}`;
  return sendEmail({
    to,
    subject: `${businessName} password reset request`,
    text: `Use this single-use reset token within 30 minutes:\n\n${token}\n\nOr open: ${resetUrl}\n`,
    html: `<div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#111317;">
      <h2 style="margin:0 0 12px;">${safeBusiness}</h2>
      <p>A password reset was requested for your account. Copy this single-use token (valid for 30 minutes):</p>
      <div style="font-family:monospace;font-size:14px;padding:12px;background:#F4F4F1;border-radius:8px;word-break:break-all;margin:12px 0;">${safeToken}</div>
      <p><a href="${escapeHtml(resetUrl)}" style="color:#C84B16;font-weight:600;">Reset Password</a></p>
      <p style="font-size:12px;color:#666;">If you did not request a reset, no changes were made.</p>
    </div>`,
  });
}

export async function sendLeadAlertEmail(
  dealerEmail: string,
  title: string,
  summary: string,
  businessName = 'Dakshin Motors'
): Promise<SendEmailResult> {
  if (!dealerEmail) return {sent: false, provider: 'preview'};
  return sendEmail({
    to: dealerEmail,
    subject: `[${businessName}] ${title}`,
    text: `${title}\n\n${summary}\n\nOpen Dealer Console: ${env.APP_URL.replace(/\/$/, '')}/admin\n`,
    html: `<div style="font-family:sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#111317;">
      <h3 style="margin:0 0 8px;color:#C84B16;">${escapeHtml(title)}</h3>
      <p style="margin:0 0 16px;">${escapeHtml(summary)}</p>
      <a href="${escapeHtml(env.APP_URL.replace(/\/$/, ''))}/admin" style="display:inline-block;padding:10px 16px;background:#C84B16;color:#fff;text-decoration:none;border-radius:6px;font-weight:600;">Open Dealer Console</a>
    </div>`,
  });
}
