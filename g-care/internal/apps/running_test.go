package apps

import "testing"

func TestIsRunning(t *testing.T) {
	lines := []string{
		"    1 /sbin/launchd",
		"  412 /Applications/Slack.app/Contents/MacOS/Slack",
		"  413 /Applications/Slack.app/Contents/Frameworks/Slack Helper (GPU).app/Contents/MacOS/Slack Helper (GPU)",
		" 9001 /Applications/Visual Studio Code.app/Contents/MacOS/Electron",
		"  777 /Applications/MailMate.app/Contents/MacOS/MailMate",
		"\t88\t/Users/me/Applications/Tabbed App.app/Contents/MacOS/Tabbed App",
		"",
		"garbage",
	}
	for _, tc := range []struct {
		app  string
		want bool
	}{
		{"/Applications/Slack.app", true},
		{"/Applications/Visual Studio Code.app", true},
		{"/Applications/Mail.app", false}, // MailMate runs, Mail does not
		{"/Applications/MailMate.app", true},
		{"/Applications/Slack.app/Contents/Frameworks/Slack Helper (GPU).app", true},
		{"/Users/me/Applications/Tabbed App.app", true},
		{"/Applications/Zoom.app", false},
		{"/Applications", false},
		{"", false},
	} {
		if got := IsRunning(lines, tc.app); got != tc.want {
			t.Errorf("IsRunning(%q) = %v, want %v", tc.app, got, tc.want)
		}
	}
	if IsRunning(nil, "/Applications/Slack.app") {
		t.Error("no processes, yet running")
	}
	if commOf("12") != "" || commOf("  12 /a b") != "/a b" {
		t.Error("commOf")
	}
}
