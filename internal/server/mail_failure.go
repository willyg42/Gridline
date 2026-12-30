package server

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"net"
	"net/textproto"
	"strings"
	"syscall"
)

// mailFailure is why a message was not sent, in words for whoever set up the
// mail server: the reason names the server and port that were tried, and fix
// says what to check. What the network or the server itself said is in err,
// for the server's log alone.
type mailFailure struct {
	reason string
	fix    string
	err    error
}

func (failure *mailFailure) Error() string {
	if failure.err == nil {
		return failure.reason
	}
	return failure.reason + ": " + failure.err.Error()
}

func (failure *mailFailure) Unwrap() error { return failure.err }

// plain is the failure as the page and a schedule's last run say it.
func (failure *mailFailure) plain() string { return failure.reason + ". " + failure.fix }

// where names the server and port a message was sent through.
func (settings mailSettings) where() string {
	return fmt.Sprintf("%s on port %d", settings.Host, settings.Port)
}

// Windows' own numbers for a refused connection and one that timed out, which
// the syscall package does not name.
const (
	windowsAccessDenied      syscall.Errno = 10013
	windowsConnectionRefused syscall.Errno = 10061
	windowsTimedOut          syscall.Errno = 10060
)

func connectionRefused(err error) bool {
	var number syscall.Errno
	return errors.As(err, &number) && (number == syscall.ECONNREFUSED || number == windowsConnectionRefused)
}

func timedOut(err error) bool {
	var number syscall.Errno
	if errors.As(err, &number) && number == windowsTimedOut {
		return true
	}
	var network net.Error
	return errors.Is(err, context.DeadlineExceeded) || errors.As(err, &network) && network.Timeout()
}

// blocked says this computer itself would not let the connection out, as a
// firewall or security program does.
func blocked(err error) bool {
	var number syscall.Errno
	return errors.As(err, &number) && (number == syscall.EACCES || number == windowsAccessDenied)
}

// otherPort is what else to try when a port does not get through: home and
// guest networks often block one of the two that mail is sent on.
func (settings mailSettings) otherPort() string {
	switch {
	case loopbackHost(settings.Host):
		return ""
	case settings.Security == "starttls" && settings.Port == 587:
		return ". Your network may block port 587: try TLS on port 465 if the server takes it, or another network"
	case settings.Security == "tls" && settings.Port == 465:
		return ". Your network may block port 465: try STARTTLS on port 587 if the server takes it, or another network"
	}
	return ""
}

// appPasswordFix is what a common provider wants in place of the password
// signed in with, or "" for any other server.
func appPasswordFix(host string) string {
	switch strings.ToLower(host) {
	case "smtp.gmail.com":
		return "Gmail does not take your usual password here. Turn on 2-Step Verification, make an app password at myaccount.google.com/apppasswords, and enter it as Password with your full address as User name"
	case "smtp.mail.yahoo.com":
		return "Yahoo does not take your usual password here. Make an app password in your account's security page (login.yahoo.com/account/security), and enter it as Password with your full address as User name"
	case "smtp.mail.me.com":
		return "iCloud does not take your usual password here. Make an app-specific password at account.apple.com, and enter it as Password with your full address as User name"
	case "smtp-mail.outlook.com", "smtp.office365.com":
		return "Microsoft accounts often take no password from apps such as this, only a sign-in Gridline does not have. Send from a Gmail, Yahoo or iCloud account, or ask your IT team for a mail relay"
	}
	return ""
}

// replyCode is the mail server's own answer when that is what err is, else 0.
func replyCode(err error) int {
	var reply *textproto.Error
	if errors.As(err, &reply) {
		return reply.Code
	}
	return 0
}

// unreachable is why no connection could be made.
func (settings mailSettings) unreachable(err error) error {
	var name *net.DNSError
	switch {
	case errors.As(err, &name) && name.IsNotFound:
		return &mailFailure{fmt.Sprintf("no server named %s was found (tried port %d)", settings.Host, settings.Port), "Check the spelling of Mail server, and that this computer is online and on your company's network or VPN if the server needs it", err}
	case errors.As(err, &name):
		return &mailFailure{fmt.Sprintf("the name %s could not be looked up (tried port %d)", settings.Host, settings.Port), "Check that this computer is online, then try again", err}
	case connectionRefused(err):
		return &mailFailure{settings.where() + " refused the connection", "Check the port, and that the mail server is running and takes mail from this computer" + settings.otherPort(), err}
	case blocked(err):
		return &mailFailure{"this computer would not let a connection out to " + settings.where(), "Allow Gridline in your firewall or security program" + settings.otherPort(), err}
	case timedOut(err):
		return &mailFailure{settings.where() + " did not answer in time", "Check the server's name and port. A firewall can block the port, or the server may need your company's network or VPN" + settings.otherPort(), err}
	}
	return &mailFailure{settings.where() + " could not be reached", "Check the server's name and port, and that this computer is online", err}
}

// noGreeting is why a server that was reached did not begin as a mail server
// does. One that waits for encryption says nothing, or hangs up.
func (settings mailSettings) noGreeting(err error) error {
	switch {
	case replyCode(err) != 0:
		return &mailFailure{settings.where() + " turned this computer away", "Ask your IT team whether it takes mail from this computer", err}
	case settings.Security == "tls":
		return &mailFailure{settings.where() + " did not answer as a mail server", "Check the port: TLS is usually port 465", err}
	}
	return &mailFailure{settings.where() + " was reached but did not answer as a mail server", "It may expect encryption from the start: under Security choose TLS, usually port 465. Otherwise check the port", err}
}

// notEncrypted is why encryption could not be started: the wrong kind of
// security for the port, a certificate that does not check out, or neither.
func (settings mailSettings) notEncrypted(err error) error {
	var plainAnswer tls.RecordHeaderError
	var wrongName x509.HostnameError
	var untrusted x509.UnknownAuthorityError
	var invalid x509.CertificateInvalidError
	var certificate *tls.CertificateVerificationError
	switch {
	case errors.As(err, &wrongName):
		return &mailFailure{settings.where() + " has a certificate for another name", "Enter the mail server's name exactly as your IT team gives it", err}
	case errors.As(err, &invalid) && invalid.Reason == x509.Expired:
		return &mailFailure{settings.where() + " has a certificate that has expired or is not valid yet", "Check this computer's date, then ask your IT team to renew the certificate", err}
	case errors.As(err, &untrusted), errors.As(err, &invalid), errors.As(err, &certificate):
		return &mailFailure{settings.where() + " has a certificate this computer does not trust", "Check the server's name, and ask your IT team to have this computer trust its certificate", err}
	case settings.Security == "tls" && errors.As(err, &plainAnswer):
		return &mailFailure{settings.where() + " does not use TLS from the start", "Under Security choose STARTTLS, usually port 587", err}
	case settings.Security == "tls":
		return &mailFailure{settings.where() + " was reached, but its encryption could not be started", "Check Security and the port together: TLS is usually port 465, and STARTTLS port 587", err}
	}
	return &mailFailure{settings.where() + " offers STARTTLS, but its encryption could not be started", "Ask your IT team whether it takes TLS 1.2 or later", err}
}

// notSignedIn is why the server did not accept the user name and password.
func (settings mailSettings) notSignedIn(password string, err error) error {
	switch code := replyCode(err); {
	case code == 0:
		return settings.lost(err)
	case code >= 500 && code <= 504:
		return &mailFailure{settings.where() + " does not take a user name and password", "Leave both empty if it needs no sign-in, or ask your IT team how to sign in", err}
	case code < 500:
		return &mailFailure{settings.where() + " could not sign you in just now", "Try again in a few minutes", err}
	case password == "":
		return &mailFailure{settings.where() + " refused the sign-in, and no password was given", "Enter the password, or clear User name if the server needs no sign-in", err}
	case appPasswordFix(settings.Host) != "":
		return &mailFailure{settings.where() + " refused the user name or password", appPasswordFix(settings.Host), err}
	}
	return &mailFailure{settings.where() + " refused the user name or password", "Check both. If the account asks for a code or an approval when you sign in, use an app password, or ask your IT team for a mail relay", err}
}

// refused is why the server turned away the sender, a recipient or the
// message (`what`) once it was talking.
func (settings mailSettings) refused(what, fix string, err error) error {
	switch code := replyCode(err); {
	case code == 0:
		return settings.lost(err)
	case code == 530:
		fix := "Enter User name and Password"
		if advice := appPasswordFix(settings.Host); advice != "" {
			fix = advice
		}
		return &mailFailure{settings.where() + " wants a sign-in before it takes mail", fix, err}
	case code < 500:
		return &mailFailure{settings.where() + " put off " + what, "Try again in a few minutes", err}
	}
	return &mailFailure{settings.where() + " refused " + what, fix, err}
}

// lost is a connection that ended, or went quiet, part way.
func (settings mailSettings) lost(err error) error {
	if timedOut(err) {
		return &mailFailure{settings.where() + " stopped answering", "Try again; if it goes on, ask your IT team", err}
	}
	return &mailFailure{"the connection to " + settings.where() + " was lost", "Try again; if it goes on, ask your IT team", err}
}
