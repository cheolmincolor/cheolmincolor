// G-Care watches a Mac from the menu bar and cleans the junk it finds,
// never without showing first what it is about to remove.
//
// It runs a small local server and shows its interface in the browser,
// or inside the desktop app's window.
package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"syscall"
	"time"

	"gcare/internal/server"
	"gcare/internal/sys"
)

func main() {
	port := flag.Int("port", 47810, "port (tries the next one if busy)")
	noOpen := flag.Bool("no-open", false, "do not open the browser")
	desktop := flag.Bool("desktop", false, "run as the desktop app's engine (exits when the app closes)")
	probe := flag.Bool("probe", false, "print the raw system readings and exit (for checking a Mac by hand)")
	flag.Parse()

	configDir := os.Getenv("GCARE_CONFIG_DIR")
	if configDir == "" {
		base, err := os.UserConfigDir()
		if err != nil {
			base = os.TempDir()
		}
		configDir = filepath.Join(base, "G-Care")
	}

	if *probe {
		if err := sys.Probe(os.Stdout, filepath.Join(configDir, "volumes.json")); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		return
	}
	if *desktop {
		*noOpen = true
		*port = 0 // any free port; the app window is told the address
		// If the app window dies, our output pipe breaks. Without this, the
		// next line we print would kill us before we could clean up. The
		// signal is *handled* (and dropped), not ignored: SIG_IGN would be
		// inherited by the top/vm_stat/iostat children the live monitor
		// runs, and if we were ever SIGKILLed they would then survive their
		// next write to the dead pipe and keep sampling forever. A handled
		// signal goes back to its default in an exec'd child.
		signal.Notify(make(chan os.Signal, 1), syscall.SIGPIPE)
	}

	// Loopback only: the app is never reachable from the network.
	var ln net.Listener
	var err error
	for p := *port; p < *port+20; p++ {
		if ln, err = net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", p)); err == nil {
			break
		}
	}
	if ln == nil {
		fmt.Fprintln(os.Stderr, "Cannot open a port:", err)
		os.Exit(1)
	}

	srv := server.New(configDir)
	stopMonitor := make(chan struct{})
	go srv.RunMonitor(stopMonitor)
	url := fmt.Sprintf("http://%s/?token=%s", ln.Addr(), srv.Token())
	httpSrv := &http.Server{Handler: srv.Handler(), ReadHeaderTimeout: 10 * time.Second}

	// The desktop app reads the "Open:" line to find us: keep its format.
	fmt.Printf("G-Care %s\n\n  Open: %s\n  Quit: Ctrl+C (or close this window)\n\n", server.Version, url)
	if !*noOpen {
		openBrowser(url)
	}

	stop := make(chan struct{}, 2)
	go func() {
		sig := make(chan os.Signal, 1)
		// SIGHUP: the terminal window was closed.
		signal.Notify(sig, os.Interrupt, syscall.SIGTERM, syscall.SIGHUP)
		<-sig
		stop <- struct{}{}
	}()
	if *desktop {
		// The app window holds our stdin open. When it closes it, or dies,
		// we stop and leave too, so no engine is ever left running unseen.
		go func() {
			_, _ = io.Copy(io.Discard, os.Stdin)
			stop <- struct{}{}
		}()
	}
	go func() {
		<-stop
		close(stopMonitor)
		srv.CancelRunning() // stops a scan or a cleanup in flight
		fmt.Println("\nQuitting.")
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		_ = httpSrv.Shutdown(ctx)
	}()

	if err := httpSrv.Serve(ln); err != nil && err != http.ErrServerClosed {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func openBrowser(url string) {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		cmd = exec.Command("open", url)
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	default:
		cmd = exec.Command("xdg-open", url)
	}
	if err := cmd.Start(); err == nil {
		go func() { _ = cmd.Wait() }()
	}
}
