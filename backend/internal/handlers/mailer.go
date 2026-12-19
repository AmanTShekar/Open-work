package handlers

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"html"
	"net"
	"net/mail"
	"net/smtp"
	"strings"
	"time"
)

// SMTPConfig holds resolved mail transport credentials (from org DB config or env fallback).
type SMTPConfig struct {
	Host     string `json:"host"`
	Port     string `json:"port"`
	Username string `json:"username"`
	Password string `json:"password"`
	From     string `json:"from"`
}

func (c SMTPConfig) Configured() bool {
	return strings.TrimSpace(c.Host) != "" && strings.TrimSpace(c.From) != ""
}

func sanitizeHeaderVal(v string) string {
	return strings.NewReplacer("\r", "", "\n", "").Replace(strings.TrimSpace(v))
}

// validateEmailSyntax enforces strict RFC 5322 single-address email checks without display names or typos.
func validateEmailSyntax(raw string) (string, error) {
	trimmed := strings.ToLower(strings.TrimSpace(raw))
	if trimmed == "" || len(trimmed) > 254 || strings.ContainsAny(trimmed, " \t\r\n,;<>()[]\\\"") {
		return "", errors.New("enter a valid email address (e.g. name@company.com)")
	}
	parsed, err := mail.ParseAddress(trimmed)
	if err != nil || parsed == nil || !strings.EqualFold(parsed.Address, trimmed) {
		return "", errors.New("invalid email address format")
	}
	at := strings.IndexByte(trimmed, '@')
	if at <= 0 || at >= len(trimmed)-1 {
		return "", errors.New("invalid email address format")
	}
	local := trimmed[:at]
	domain := trimmed[at+1:]
	if len(local) > 64 || strings.HasPrefix(local, ".") || strings.HasSuffix(local, ".") || strings.Contains(local, "..") {
		return "", errors.New("invalid email local part")
	}
	if !strings.Contains(domain, ".") || strings.HasPrefix(domain, ".") || strings.HasSuffix(domain, ".") || strings.Contains(domain, "..") {
		return "", errors.New("email domain must include a valid domain suffix")
	}
	parts := strings.Split(domain, ".")
	tld := parts[len(parts)-1]
	if len(tld) < 2 {
		return "", errors.New("email domain top-level suffix is invalid")
	}
	return trimmed, nil
}

// checkEmailDeliverable checks email syntax and runs a quick DNS MX/A check to catch domain typos.
func checkEmailDeliverable(ctx context.Context, raw string) (normalized string, mxValid bool, reason string) {
	norm, err := validateEmailSyntax(raw)
	if err != nil {
		return "", false, err.Error()
	}
	at := strings.IndexByte(norm, '@')
	domain := norm[at+1:]

	lookupCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()

	if mxs, merr := net.DefaultResolver.LookupMX(lookupCtx, domain); merr == nil && len(mxs) > 0 {
		return norm, true, "Domain MX records verified"
	}
	if addrs, aerr := net.DefaultResolver.LookupHost(lookupCtx, domain); aerr == nil && len(addrs) > 0 {
		return norm, true, "Domain DNS verified (no explicit MX, A record resolved)"
	}
	return norm, false, "Domain has no active mail (MX) record — check spelling"
}

func sendSMTPMultipart(cfg SMTPConfig, toEmail, subject, plainBody, htmlBody string) error {
	if !cfg.Configured() {
		return errors.New("mail service is not configured")
	}
	to, err := validateEmailSyntax(toEmail)
	if err != nil {
		return err
	}
	fromAddr := sanitizeHeaderVal(cfg.From)
	envelopeFrom := fromAddr
	if parsed, perr := mail.ParseAddress(fromAddr); perr == nil && parsed != nil {
		envelopeFrom = parsed.Address
	}

	host := strings.TrimSpace(cfg.Host)
	port := strings.TrimSpace(cfg.Port)
	if port == "" {
		port = "587"
	}
	addr := net.JoinHostPort(host, port)
	cleanSubj := sanitizeHeaderVal(subject)
	boundary := "openwork-mail-part-boundary"

	var msg strings.Builder
	msg.WriteString("From: " + fromAddr + "\r\n")
	msg.WriteString("To: " + to + "\r\n")
	msg.WriteString("Subject: " + cleanSubj + "\r\n")
	msg.WriteString("MIME-Version: 1.0\r\n")
	msg.WriteString("Content-Type: multipart/alternative; boundary=" + boundary + "\r\n\r\n")
	msg.WriteString("--" + boundary + "\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n" + plainBody + "\r\n")
	msg.WriteString("--" + boundary + "\r\nContent-Type: text/html; charset=UTF-8\r\n\r\n" + htmlBody + "\r\n")
	msg.WriteString("--" + boundary + "--\r\n")

	var auth smtp.Auth
	if strings.TrimSpace(cfg.Username) != "" {
		auth = smtp.PlainAuth("", strings.TrimSpace(cfg.Username), cfg.Password, host)
	}

	if port == "465" {
		conn, err := tls.Dial("tcp", addr, &tls.Config{ServerName: host, MinVersion: tls.VersionTLS12})
		if err != nil {
			return err
		}
		defer conn.Close()
		client, err := smtp.NewClient(conn, host)
		if err != nil {
			return err
		}
		defer client.Close()
		if auth != nil {
			if err := client.Auth(auth); err != nil {
				return err
			}
		}
		if err := client.Mail(envelopeFrom); err != nil {
			return err
		}
		if err := client.Rcpt(to); err != nil {
			return err
		}
		w, err := client.Data()
		if err != nil {
			return err
		}
		if _, err := w.Write([]byte(msg.String())); err != nil {
			return err
		}
		return w.Close()
	}

	return smtp.SendMail(addr, auth, envelopeFrom, []string{to}, []byte(msg.String()))
}

func wrapEmailCard(orgName, title, bodyHTML string) string {
	return fmt.Sprintf(`<!doctype html><html><body style="font-family:Inter,system-ui,sans-serif;background:#09090b;color:#f4f4f5;padding:24px;">
<div style="max-width:540px;margin:0 auto;background:#111114;border:1px solid #27272a;border-radius:14px;padding:24px;">
<p style="margin:0 0 8px 0;font-size:12px;letter-spacing:0.06em;text-transform:uppercase;color:#a1a1aa;">%s · OpenWork</p>
<h2 style="margin:0 0 10px 0;font-size:20px;color:#ffffff;">%s</h2>
%s
</div></body></html>`, html.EscapeString(orgName), html.EscapeString(title), bodyHTML)
}

func sendInviteEmailWithSMTP(cfg SMTPConfig, toEmail, orgName, groupName, roleName, inviterName, inviteURL, customNote string) error {
	orgLabel := sanitizeHeaderVal(orgName)
	if orgLabel == "" {
		orgLabel = "OpenWork"
	}
	subject := fmt.Sprintf("You're invited to join %s on OpenWork", orgLabel)
	noteBlock := ""
	noteHTML := ""
	if strings.TrimSpace(customNote) != "" {
		noteBlock = "\nMessage from " + sanitizeHeaderVal(inviterName) + ":\n" + strings.TrimSpace(customNote) + "\n"
		noteHTML = fmt.Sprintf(`<p style="margin:12px 0;padding:10px 12px;background:#18181b;border-left:3px solid #6366f1;color:#e4e4e7;font-size:13px;">%s</p>`, html.EscapeString(strings.TrimSpace(customNote)))
	}
	roleLine := ""
	if strings.TrimSpace(roleName) != "" {
		roleLine = fmt.Sprintf("Role: %s\n", roleName)
	}
	groupLine := ""
	if strings.TrimSpace(groupName) != "" {
		groupLine = fmt.Sprintf("Workspace: %s\n", groupName)
	}
	plain := fmt.Sprintf(
		"%s invited you to join %s on OpenWork.\n\n%s%s%sAccept invite & create account:\n%s\n",
		sanitizeHeaderVal(inviterName), orgLabel, groupLine, roleLine, noteBlock, inviteURL,
	)
	htmlBody := wrapEmailCard(
		orgLabel,
		"Join "+orgLabel,
		fmt.Sprintf(`<p style="margin:0 0 14px 0;color:#a1a1aa;font-size:14px;"><strong>%s</strong> invited you to collaborate%s%s.</p>%s
<a href="%s" style="display:inline-block;margin-top:8px;background:#ffffff;color:#09090b;text-decoration:none;font-weight:600;padding:10px 18px;border-radius:10px;font-size:14px;">Accept Invite &amp; Join</a>
<p style="margin:16px 0 0 0;color:#71717a;font-size:12px;word-break:break-all;">Or open: %s</p>`,
			html.EscapeString(sanitizeHeaderVal(inviterName)),
			func() string {
				if groupName != "" {
					return " in " + html.EscapeString(groupName)
				}
				return ""
			}(),
			func() string {
				if roleName != "" {
					return " as " + html.EscapeString(roleName)
				}
				return ""
			}(),
			noteHTML,
			html.EscapeString(inviteURL),
			html.EscapeString(inviteURL),
		),
	)
	return sendSMTPMultipart(cfg, toEmail, subject, plain, htmlBody)
}

func sendPasswordResetEmailWithSMTP(cfg SMTPConfig, toEmail, orgName, displayName, otpCode, resetURL string) error {
	orgLabel := sanitizeHeaderVal(orgName)
	if orgLabel == "" {
		orgLabel = "OpenWork"
	}
	subject := fmt.Sprintf("[%s] Password reset code: %s", orgLabel, otpCode)
	plain := fmt.Sprintf(
		"Hi %s,\n\nUse this 6-digit code to reset your %s password (valid for 15 minutes):\n\n  %s\n\nOr open the direct reset link:\n%s\n\nIf you did not request this reset, you can safely ignore this email.\n",
		sanitizeHeaderVal(displayName), orgLabel, otpCode, resetURL,
	)
	htmlBody := wrapEmailCard(
		orgLabel,
		"Reset Your Password",
		fmt.Sprintf(`<p style="margin:0 0 12px 0;color:#a1a1aa;font-size:14px;">Hi <strong>%s</strong>, enter this 6-digit verification code (valid for 15 minutes):</p>
<div style="margin:14px 0;padding:14px 18px;background:#18181b;border:1px solid #3f3f46;border-radius:10px;font-family:monospace;font-size:26px;font-weight:700;letter-spacing:0.25em;text-align:center;color:#ffffff;">%s</div>
<a href="%s" style="display:inline-block;margin-top:6px;background:#ffffff;color:#09090b;text-decoration:none;font-weight:600;padding:10px 18px;border-radius:10px;font-size:14px;">Reset Password Now</a>
<p style="margin:16px 0 0 0;color:#71717a;font-size:12px;word-break:break-all;">Direct link: %s</p>`,
			html.EscapeString(sanitizeHeaderVal(displayName)),
			html.EscapeString(otpCode),
			html.EscapeString(resetURL),
			html.EscapeString(resetURL),
		),
	)
	return sendSMTPMultipart(cfg, toEmail, subject, plain, htmlBody)
}

func sendVerificationOTPEmailWithSMTP(cfg SMTPConfig, toEmail, orgName, displayName, otpCode string) error {
	orgLabel := sanitizeHeaderVal(orgName)
	if orgLabel == "" {
		orgLabel = "OpenWork"
	}
	subject := fmt.Sprintf("[%s] Verify your email: %s", orgLabel, otpCode)
	plain := fmt.Sprintf(
		"Hi %s,\n\nEnter this 6-digit code to verify your email address in %s (valid for 15 minutes):\n\n  %s\n",
		sanitizeHeaderVal(displayName), orgLabel, otpCode,
	)
	htmlBody := wrapEmailCard(
		orgLabel,
		"Verify Your Email Address",
		fmt.Sprintf(`<p style="margin:0 0 12px 0;color:#a1a1aa;font-size:14px;">Hi <strong>%s</strong>, enter this 6-digit code in OpenWork to confirm your inbox (valid for 15 minutes):</p>
<div style="margin:14px 0;padding:14px 18px;background:#18181b;border:1px solid #3f3f46;border-radius:10px;font-family:monospace;font-size:26px;font-weight:700;letter-spacing:0.25em;text-align:center;color:#ffffff;">%s</div>`,
			html.EscapeString(sanitizeHeaderVal(displayName)),
			html.EscapeString(otpCode),
		),
	)
	return sendSMTPMultipart(cfg, toEmail, subject, plain, htmlBody)
}

func sendTestEmailWithSMTP(cfg SMTPConfig, toEmail, orgName string) error {
	orgLabel := sanitizeHeaderVal(orgName)
	if orgLabel == "" {
		orgLabel = "OpenWork"
	}
	subject := fmt.Sprintf("[%s] Mail Service Test Successful", orgLabel)
	plain := fmt.Sprintf("This confirms %s SMTP email delivery via %s:%s is working cleanly.\n", orgLabel, cfg.Host, cfg.Port)
	htmlBody := wrapEmailCard(
		orgLabel,
		"Mail Service Verified",
		fmt.Sprintf(`<p style="margin:0;color:#a1a1aa;font-size:14px;">Your SMTP transport (<code style="color:#fff;">%s:%s</code>) is working cleanly for team invites, email verification codes, and password resets.</p>`,
			html.EscapeString(cfg.Host),
			html.EscapeString(cfg.Port),
		),
	)
	return sendSMTPMultipart(cfg, toEmail, subject, plain, htmlBody)
}
