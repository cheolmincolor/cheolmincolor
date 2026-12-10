package server

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"time"

	"gcare/internal/clean"
	"gcare/internal/sys"
)

// Settings are kept by the engine, not by the browser: the desktop app's
// window gets a new address at every launch, so anything stored on the
// browser side would be forgotten.
type Settings struct {
	DiskWarn      int             `json:"diskWarn"`      // percent used that raises a warning (50–95)
	DiskBad       int             `json:"diskBad"`       // percent used that is bad (> DiskWarn, ≤ 99)
	MemoryAlerts  bool            `json:"memoryAlerts"`  // alert on memory pressure
	SampleSec     int             `json:"sampleSec"`     // monitor interval (15–3600)
	MenuBar       string          `json:"menuBar"`       // "disk" | "cpu" | "memory" | "none"
	InstallerDays int             `json:"installerDays"` // installers older than this are listed (1–365)
	Permanent     map[string]bool `json:"permanent"`     // module id → delete for good (PermanentAllowed modules only)
	ModulesOn     map[string]bool `json:"modulesOn"`     // module id → scanned by default
	UpdateShown   string          `json:"updateShown"`   // the update version the user has seen the notice for
	Language      string          `json:"language"`      // "system" | "en" | "ko"
	LiveSec       int             `json:"liveSec"`       // live monitor interval (1–10)
	MenuBarItems  menuBarItems    `json:"menuBarItems"`  // menu bar item → shown (menuBarItemKeys)
	WatchNetwork  bool            `json:"watchNetwork"`  // apply the disk thresholds to mounted network volumes
	MenuBarGraphs bool            `json:"menuBarGraphs"` // v0.4: draw a mini graph in each menu bar item
	MenuBarText   bool            `json:"menuBarText"`   // v0.4: show the value next to it (both off: icon only)
	PopoverMode   string          `json:"popoverMode"`   // v0.5: what a menu bar item opens, "item" (that item) | "all" (the v0.4 popover)
	Rev           int             `json:"rev"`           // settings file revision: see loadSettings
}

// settingsRev is the revision this version writes. A file with a lower
// revision is migrated when loaded:
//   - < 1 (v0.1–v0.2): MenuBarItems is reset to the defaults (all
//     shown), since v0.2 shipped with only the storage item on.
//
// v0.6's gpu item needs no new revision: a file without it reads it as
// on (normalize) and is not rewritten.
const settingsRev = 1

// menuBarItemKeys are the menu bar items, in the order they appear. The
// "storage" item shows what MenuBar says; the others show live values.
// v0.6 added gpu after cpu.
var menuBarItemKeys = []string{"storage", "cpu", "gpu", "memory", "network", "diskio", "battery"}

// menuBarItems is menu bar item → shown. It is sent and saved with the
// items in menu bar order (menuBarItemKeys), not sorted by name.
type menuBarItems map[string]bool

func (m menuBarItems) MarshalJSON() ([]byte, error) {
	if m == nil {
		return []byte("null"), nil
	}
	var b bytes.Buffer
	b.WriteByte('{')
	n := 0
	add := func(k string, v bool) {
		if n > 0 {
			b.WriteByte(',')
		}
		n++
		key, _ := json.Marshal(k)
		b.Write(key)
		b.WriteByte(':')
		b.WriteString(strconv.FormatBool(v))
	}
	for _, k := range menuBarItemKeys {
		if v, ok := m[k]; ok {
			add(k, v)
		}
	}
	var rest []string
	for k := range m {
		if !slices.Contains(menuBarItemKeys, k) {
			rest = append(rest, k)
		}
	}
	slices.Sort(rest)
	for _, k := range rest {
		add(k, m[k])
	}
	b.WriteByte('}')
	return b.Bytes(), nil
}

// Live interval bounds, in seconds (the liveSec setting).
const (
	minLiveSec     = 1
	maxLiveSec     = 10
	defaultLiveSec = 2
)

// Menu bar choices.
var menuBarChoices = map[string]bool{"disk": true, "cpu": true, "memory": true, "none": true}

// Language choices: "system" follows the macOS language.
var languageChoices = map[string]bool{"system": true, "en": true, "ko": true}

// Popover modes (v0.5): clicking a menu bar item opens that item's own
// popover ("item", the default) or the whole v0.4 popover ("all").
var popoverModeChoices = map[string]bool{"item": true, "all": true}

const defaultPopoverMode = "item"

// DefaultSettings are the shipped settings.
func DefaultSettings() Settings {
	s := Settings{
		DiskWarn:      sys.DefaultThresholds.DiskWarn,
		DiskBad:       sys.DefaultThresholds.DiskBad,
		MemoryAlerts:  sys.DefaultThresholds.MemoryAlerts,
		SampleSec:     60,
		MenuBar:       "disk",
		InstallerDays: clean.DefaultInstallerDays,
		Language:      "system",
		LiveSec:       defaultLiveSec,
		Permanent:     map[string]bool{},
		ModulesOn:     map[string]bool{},
		MenuBarItems:  menuBarItems{},
		WatchNetwork:  sys.DefaultThresholds.WatchNetwork,
		MenuBarGraphs: true,
		MenuBarText:   true,
		PopoverMode:   defaultPopoverMode,
		Rev:           settingsRev,
	}
	for _, k := range menuBarItemKeys {
		s.MenuBarItems[k] = true // v0.3: every item shown; macOS hides the leftmost first when short of room
	}
	for _, m := range clean.Modules() {
		s.ModulesOn[m.ID] = m.DefaultOn
		if m.PermanentAllowed {
			s.Permanent[m.ID] = false
		}
	}
	return s
}

// thresholds is what the monitor needs from the settings.
func (st Settings) thresholds() sys.Thresholds {
	return sys.Thresholds{DiskWarn: st.DiskWarn, DiskBad: st.DiskBad, MemoryAlerts: st.MemoryAlerts, WatchNetwork: st.WatchNetwork}
}

// clone returns a copy that shares no maps with st.
func (st Settings) clone() Settings {
	c := st
	c.Permanent = make(map[string]bool, len(st.Permanent))
	for k, v := range st.Permanent {
		c.Permanent[k] = v
	}
	c.ModulesOn = make(map[string]bool, len(st.ModulesOn))
	for k, v := range st.ModulesOn {
		c.ModulesOn[k] = v
	}
	c.MenuBarItems = make(menuBarItems, len(st.MenuBarItems))
	for k, v := range st.MenuBarItems {
		c.MenuBarItems[k] = v
	}
	return c
}

// normalize keeps the maps to the known keys: a key for every module in
// ModulesOn, one for every PermanentAllowed module in Permanent, one for
// every menu bar item in MenuBarItems, nothing else; a missing key takes
// its default. An empty language (a settings file from an older version)
// means "system".
func (st *Settings) normalize() {
	def := DefaultSettings()
	if st.Language == "" {
		st.Language = def.Language
	}
	if st.Rev < settingsRev {
		st.Rev = settingsRev // what is saved from here on is current
	}
	items := map[string]bool{}
	for _, k := range menuBarItemKeys {
		if v, ok := st.MenuBarItems[k]; ok {
			items[k] = v
		} else {
			items[k] = def.MenuBarItems[k]
		}
	}
	st.MenuBarItems = items
	on := map[string]bool{}
	perm := map[string]bool{}
	for _, m := range clean.Modules() {
		if v, ok := st.ModulesOn[m.ID]; ok {
			on[m.ID] = v
		} else {
			on[m.ID] = def.ModulesOn[m.ID]
		}
		if m.PermanentAllowed {
			perm[m.ID] = st.Permanent[m.ID]
		}
	}
	st.ModulesOn = on
	st.Permanent = perm
}

// validate says what is wrong with the settings, or nil.
func (st Settings) validate() error {
	switch {
	case st.DiskWarn < 50 || st.DiskWarn > 95:
		return errors.New("The disk warning level must be between 50 and 95 percent")
	case st.DiskBad <= st.DiskWarn || st.DiskBad > 99:
		return errors.New("The disk critical level must be above the warning level and at most 99 percent")
	case st.SampleSec < 15 || st.SampleSec > 3600:
		return errors.New("The sample interval must be between 15 and 3600 seconds")
	case st.InstallerDays < 1 || st.InstallerDays > 365:
		return errors.New("The installer age must be between 1 and 365 days")
	case !menuBarChoices[st.MenuBar]:
		return errors.New("The menu bar item must be disk, cpu, memory or none")
	case !languageChoices[st.Language]:
		return errors.New("The language must be system, en or ko")
	case st.LiveSec < minLiveSec || st.LiveSec > maxLiveSec:
		return errors.New("The live interval must be between 1 and 10 seconds")
	case !popoverModeChoices[st.PopoverMode]:
		return errors.New("The popover mode must be item or all")
	}
	return nil
}

func (s *Server) settingsPath() string { return filepath.Join(s.configDir, "settings.json") }

// loadSettings reads the settings file; a missing or broken file gives
// the defaults, and a file from an older version keeps the defaults for
// what it lacks. A file whose rev is below settingsRev is migrated (see
// settingsRev) and saved back, so the migration runs once. A popoverMode
// this version does not know (a newer version's, or an emptied one) reads
// as "item" rather than throwing every other setting away.
func (s *Server) loadSettings() Settings {
	st := DefaultSettings() // a key the file lacks (menuBarGraphs/menuBarText before v0.4, popoverMode before v0.5) keeps its default
	data, err := os.ReadFile(s.settingsPath())
	if err != nil {
		return st
	}
	st.Rev = 0 // a file without "rev" is from before revisions
	if err := json.Unmarshal(data, &st); err != nil {
		return DefaultSettings()
	}
	migrated := false
	if st.Rev < 1 {
		st.MenuBarItems = DefaultSettings().MenuBarItems
		migrated = true
	}
	if !popoverModeChoices[st.PopoverMode] {
		st.PopoverMode = defaultPopoverMode
	}
	st.normalize()
	if st.validate() != nil {
		return DefaultSettings()
	}
	if migrated {
		if err := s.saveSettings(st); err != nil {
			log.Printf("settings: cannot save the migrated file: %v", err)
		}
	}
	return st
}

// saveSettings writes st through a temporary file and a rename.
func (s *Server) saveSettings(st Settings) error {
	data, err := json.MarshalIndent(st, "", " ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(s.configDir, 0o755); err != nil {
		return err
	}
	tmp := s.settingsPath() + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, s.settingsPath())
}

// currentSettings returns a copy of the settings in force.
func (s *Server) currentSettings() Settings {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.settings.clone()
}

func (s *Server) handleSettingsGet(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.currentSettings())
}

// handleSettingsSet takes the whole settings object, or only the fields
// to change: what the request leaves out keeps its value.
func (s *Server) handleSettingsSet(w http.ResponseWriter, r *http.Request) {
	st := s.currentSettings()
	r.Body = http.MaxBytesReader(w, r.Body, 64<<10)
	if err := json.NewDecoder(r.Body).Decode(&st); err != nil {
		writeErr(w, http.StatusBadRequest, "Cannot read the settings")
		return
	}
	st.normalize()
	if err := st.validate(); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	s.mu.Lock()
	if err := s.saveSettings(st); err != nil {
		s.mu.Unlock()
		writeErr(w, http.StatusInternalServerError, "Cannot save the settings")
		return
	}
	restartLive := st.LiveSec != s.settings.LiveSec
	s.settings = st
	s.monitor.SetThresholds(st.thresholds())
	s.mu.Unlock()
	if restartLive {
		// Outside s.mu: stopping the source waits for its children.
		s.setLiveInterval(st.LiveSec)
	}
	writeJSON(w, http.StatusOK, st.clone())
}

// handleHistory lists the cleanups, newest first.
func (s *Server) handleHistory(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"operations": s.log.List()})
}

// lastClean is the dashboard's "last cleanup" card.
type lastClean struct {
	At    time.Time `json:"at"`
	Bytes int64     `json:"bytes"`
	Items int       `json:"items"`
}

func (s *Server) lastClean() *lastClean {
	op, ok := s.log.Last()
	if !ok {
		return nil
	}
	return &lastClean{At: op.At, Bytes: op.Bytes, Items: op.Items}
}

func appendLog(l *clean.OpLog, op clean.Operation) {
	if err := l.Append(op); err != nil {
		fmt.Fprintln(os.Stderr, "operation log:", err)
	}
}
