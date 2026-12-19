package handlers

import (
	"crypto/tls"
	"errors"
	"fmt"
	"html"
	"net/smtp"
	"strings"

	"github.com/nexus-collab/backend/internal/config"
)

func sanitizeHeaderVal(v string) string {
	return strings.NewReplacer("\r", "", "\n", "").Replace(strings.TrimSpace(v))
}

func sendInviteEmail(cfg *config.Config, toEmail, orgName, groupName, roleName, inviterName, inviteURL, customNote string) error {
	if cfg == nil || !cfg.SMTPConfigured() {
		return errors.New("smtp not configured")
	}
	to := sanitizeHeaderVal(toEmail)
	if to == "" || !strings.Contains(to, "@") {
		return errors.New("invalid recipient email")
	}
	from := sanitizeHeaderVal(cfg.SMTPFrom)
	host := strings.TrimSpace(cfg.SMTPHost)
	port := strings.TrimSpace(cfg.SMTPPort)
	if port == "" {
		port = "587"
	}
	addr := host + ":" + port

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

	boundary := "openwork-invite-part-boundary"
	plainBody := fmt.Sprintf(
		"%s invited you to join %s on OpenWork.\n\n%s%s%sAccept invite & create account:\n%s\n",
		sanitizeHeaderVal(inviterName), orgLabel, groupLine, roleLine, noteBlock, inviteURL,
	)
	htmlBody := fmt.Sprintf(`<!doctype html><html><body style="font-family:Inter,system-ui,sans-serif;background:#09090b;color:#f4f4f5;padding:24px;">
<div style="max-width:520px;margin:0 auto;background:#111114;border:1px solid #27272a;border-radius:14px;padding:24px;">
<h2 style="margin:0 0 8px 0;font-size:20px;color:#ffffff;">Join %s on OpenWork</h2>
<p style="margin:0 0 14px 0;color:#a1a1aa;font-size:14px;"><strong>%s</strong> invited you to collaborate%s%s.</p>
%s
<a href="%s" style="display:inline-block;margin-top:10px;background:#ffffff;color:#09090b;text-decoration:none;font-weight:600;padding:10px 18px;border-radius:10px;font-size:14px;">Accept Invite &amp; Join</a>
<p style="margin:16px 0 0 0;color:#71717a;font-size:12px;word-break:break-all;">Or open: %s</p>
</div></body></html>`,
		html.EscapeString(orgLabel),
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
	)

	var msg strings.Builder
	msg.WriteString("From: " + from + "\r\n")
	msg.WriteString("To: " + to + "\r\n")
	msg.WriteString("Subject: " + subject + "\r\n")
	msg.WriteString("MIME-Version: 1.0\r\n")
	msg.WriteString("Content-Type: multipart/alternative; boundary=" + boundary + "\r\n\r\n")
	msg.WriteString("--" + boundary + "\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n" + plainBody + "\r\n")
	msg.WriteString("--" + boundary + "\r\nContent-Type: text/html; charset=UTF-8\r\n\r\n" + htmlBody + "\r\n")
	msg.WriteString("--" + boundary + "--\r\n")

	var auth smtp.Auth
	if cfg.SMTPUser != "" {
		auth = smtp.PlainAuth("", cfg.SMTPUser, cfg.SMTPPass, host)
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
		if err := client.Mail(from); err != nil {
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

	return smtp.SendMail(addr, auth, from, []string{to}, []byte(msg.String()))
}
