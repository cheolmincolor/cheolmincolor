package memapps

import (
	"context"
	"errors"
	"os/exec"
	"regexp"
	"strings"
	"time"

	"gcare/internal/clean"
)

// Quit statuses, as GET /api/memory/quit names them.
const (
	StatusIdle         = "idle"          // no quit asked for (or dismissed)
	StatusWaiting      = "waiting"       // asked; the app has not gone yet (or its memory is being measured)
	StatusQuit         = "quit"          // the app is gone
	StatusStillRunning = "still-running" // still there after QuitWindow, or the user cancelled in its save dialog
	StatusDenied       = "denied"        // macOS refused the Apple event (-1743): Automation permission
	StatusFailed       = "failed"        // another error; Error says which
)

// QuitState is the one quit job: the app, how far it got and, once it
// is gone, the memory it gave back. FreedApp is the app's own share as
// last listed (resident sizes, so approximate); FreedSystem is how much
// the system's used memory fell by MeasureAfter after the app was gone
// (0 when it did not fall).
type QuitState struct {
	Status      string `json:"status"`
	Name        string `json:"name"`
	Path        string `json:"path"`
	FreedApp    uint64 `json:"freedApp"`
	FreedSystem uint64 `json:"freedSystem"`
	Error       string `json:"error"`
}

// QuitScript is the AppleScript that asks the app with bundle id id to
// quit: the same request ⌘Q makes, so the app may ask to save first. The
// "is running" test keeps AppleScript from launching an app that has
// quit in the meantime just to quit it again.
func QuitScript(id string) string {
	q := clean.AppleScriptString(id)
	return "if application id " + q + " is running then\n" +
		"tell application id " + q + " to quit\n" +
		"end if"
}

// Quit returns the current quit job, or {status:"idle"}.
func (e *Engine) Quit() QuitState {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.job == nil {
		return QuitState{Status: StatusIdle}
	}
	return *e.job
}

// Dismiss forgets a finished quit job. A job still waiting is not
// dismissed (ErrBusy).
func (e *Engine) Dismiss() error {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.job != nil && e.job.Status == StatusWaiting {
		return ErrBusy
	}
	e.job = nil
	return nil
}

// StartQuit asks the app at path to quit, if it is in the current list
// (ErrNotListed) and may be quit (*NotQuittableError), and if no other
// quit is waiting (ErrBusy). It returns the job as it starts (waiting);
// GET the state with Quit until it is no longer waiting.
func (e *Engine) StartQuit(path string) (QuitState, error) {
	e.mu.Lock()
	if e.starting || (e.job != nil && e.job.Status == StatusWaiting) {
		e.mu.Unlock()
		return QuitState{}, ErrBusy
	}
	if e.ctx.Err() != nil {
		e.mu.Unlock()
		return QuitState{}, context.Canceled
	}
	e.starting = true
	e.mu.Unlock()
	started := false
	defer func() {
		if !started {
			e.mu.Lock()
			e.starting = false
			e.mu.Unlock()
		}
	}()

	all, _, err := e.all()
	if err != nil {
		return QuitState{}, err
	}
	// Only an app GET /api/memory/apps lists: the TopN.
	var app App
	found := false
	for _, a := range all[:min(len(all), TopN)] {
		if a.Path == path {
			app, found = copyApp(a), true
			break
		}
	}
	if !found || path == "" {
		return QuitState{}, ErrNotListed
	}
	// Decided again here rather than trusted from the list.
	if why := e.reason(app); why != "" {
		return QuitState{}, &NotQuittableError{Name: app.Name, Reason: why}
	}
	// The quit is addressed by bundle id: with another copy of the app
	// running (another path, the same id) it could reach the copy the
	// user did not choose.
	for _, a := range all {
		if a.Path != app.Path && strings.EqualFold(strings.TrimSpace(a.ID), app.ID) {
			return QuitState{}, ErrSameID
		}
	}

	var usedBefore uint64
	var haveBefore bool
	if e.fixture == nil && e.opts.Used != nil {
		usedBefore, _, haveBefore = e.opts.Used()
	}
	st := QuitState{Status: StatusWaiting, Name: app.Name, Path: app.Path}
	done := make(chan struct{})
	e.mu.Lock()
	e.job = &st
	e.starting = false
	e.done = done
	started = true
	e.mu.Unlock()
	go func() {
		defer close(done)
		var final QuitState
		if e.fixture != nil {
			final = e.fixtureQuit(app)
		} else {
			final = e.runQuit(app, usedBefore, haveBefore)
		}
		e.forget()
		e.mu.Lock()
		e.job = &final
		e.mu.Unlock()
	}()
	return st, nil
}

// reason is Reason for the engine: on Linux (without the Mac grouping)
// nothing is quit.
func (e *Engine) reason(a App) string {
	if a.Reason == ReasonUnsupported || (e.fixture == nil && e.opts.PS == nil) {
		return ReasonUnsupported
	}
	if e.fixture != nil {
		return a.Reason // the fixture's own rules (fixture.go)
	}
	return Reason(a, e.selfID)
}

// Error codes osascript reports in parentheses at the end of its message.
const (
	errNotAuthorized = "-1743" // the user denied G-Care control of the app (Automation)
	errUserCanceled  = "-128"  // the user pressed Cancel in the app's save dialog
)

// benign are errors that say nothing about whether the app quits: it
// is not running (-600), it went away mid-reply (-609, -1708), or it
// did not answer before the Apple event's timeout (-1712; it may be
// showing a dialog). The process list decides.
var benign = map[string]bool{"-600": true, "-609": true, "-1708": true, "-1712": true}

var codeRe = regexp.MustCompile(`\((-\d+)\)\s*$`)

// errorCode is the AppleScript error number in err's message, or "".
func errorCode(err error) string {
	if err == nil {
		return ""
	}
	if m := codeRe.FindStringSubmatch(strings.TrimSpace(err.Error())); m != nil {
		return m[1]
	}
	if strings.Contains(err.Error(), errNotAuthorized) {
		return errNotAuthorized
	}
	return ""
}

// runQuit sends the quit and watches the app for QuitWindow. The script
// runs on its own: an app showing a save dialog may hold the reply for
// as long as the dialog is open, and the process list decides anyway.
func (e *Engine) runQuit(app App, usedBefore uint64, haveBefore bool) QuitState {
	st := QuitState{Status: StatusWaiting, Name: app.Name, Path: app.Path}
	res := make(chan error, 1)
	go func() { res <- e.opts.Run(e.ctx, QuitScript(app.ID)) }()
	scriptRes := res
	var scriptErr error
	deadline := e.clock.Now().Add(QuitWindow)
	var left Remaining
	// sawMain: the app's own executable ran (as listed, or on a later
	// look). Only then do helpers left at the end mean the app quit; an
	// app of helpers alone (a nested app running without its outer one)
	// got no quit at all.
	sawMain := app.main
	for {
		select {
		case <-e.ctx.Done():
			st.Status, st.Error = StatusFailed, "G-Care is quitting"
			return st
		case err := <-scriptRes:
			scriptRes = nil // answered once
			switch code := errorCode(err); {
			case err == nil || benign[code]:
			case code == errNotAuthorized:
				st.Status, st.Error = StatusDenied, err.Error()
				return st
			case code == errUserCanceled:
				st.Status = StatusStillRunning
				return st
			default:
				scriptErr = err
			}
			continue
		case <-e.clock.After(PollEvery):
		}
		r, err := e.alive(app.Path)
		if err == nil {
			left = r
			sawMain = sawMain || r.Main
			if r.Procs == 0 {
				break
			}
		}
		if !e.clock.Now().Before(deadline) {
			if err == nil && !r.Main && sawMain {
				break // the app quit; helpers it left behind are counted out
			}
			if scriptErr != nil {
				st.Status, st.Error = StatusFailed, scriptErr.Error()
			} else {
				st.Status = StatusStillRunning
			}
			return st
		}
	}
	// Gone.
	if app.Bytes > left.Bytes {
		st.FreedApp = app.Bytes - left.Bytes
	}
	st.FreedSystem = e.measure(usedBefore, haveBefore)
	st.Status = StatusQuit
	return st
}

// measure waits MeasureAfter and returns how much the system's used
// memory fell since usedBefore. The reading must be taken at or after
// that moment; a source that samples slowly is waited for, up to
// QuitWindow more.
func (e *Engine) measure(usedBefore uint64, haveBefore bool) uint64 {
	if !haveBefore || e.opts.Used == nil {
		return 0
	}
	target := e.clock.Now().Add(MeasureAfter)
	wait := MeasureAfter
	limit := target.Add(QuitWindow)
	for {
		select {
		case <-e.ctx.Done():
			return 0
		case <-e.clock.After(wait):
		}
		used, at, ok := e.opts.Used()
		if ok && !at.Before(target) {
			if usedBefore > used {
				return usedBefore - used
			}
			return 0
		}
		if !e.clock.Now().Before(limit) {
			return 0
		}
		wait = PollEvery
	}
}

// alive reads what is left of the app at path.
func (e *Engine) alive(path string) (Remaining, error) {
	if e.opts.Alive != nil {
		return e.opts.Alive(path)
	}
	if e.opts.PS == nil {
		return Remaining{}, errors.New("no process list")
	}
	out, err := e.opts.PS()
	if err != nil {
		return Remaining{}, err
	}
	var r Remaining
	for _, p := range ParsePS(out) {
		if b, ok := BundleOf(p.Comm); ok && b == path {
			r.Procs++
			r.Bytes += p.RSS
			if strings.HasPrefix(p.Comm, path+"/Contents/MacOS/") {
				r.Main = true
			}
		}
	}
	return r, nil
}

// runOsascript runs script with osascript. The error carries what
// osascript printed (its message ends with the error number). Ending
// ctx ends osascript only, never the app it was talking to.
func runOsascript(ctx context.Context, script string) error {
	out, err := exec.CommandContext(ctx, "osascript", "-e", script).CombinedOutput()
	if err != nil {
		msg := strings.TrimSpace(string(out))
		if msg == "" {
			msg = err.Error()
		}
		return errors.New(msg)
	}
	return nil
}

// sleep waits d on the engine's clock; false when the engine closed first.
func (e *Engine) sleep(d time.Duration) bool {
	select {
	case <-e.ctx.Done():
		return false
	case <-e.clock.After(d):
		return true
	}
}
