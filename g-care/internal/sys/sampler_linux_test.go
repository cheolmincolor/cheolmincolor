//go:build !darwin

package sys

import "testing"

func TestLinuxSamplerDegrades(t *testing.T) {
	// A sampler whose files are missing returns a partial Sample and an error.
	s := &linuxSampler{readFile: func(string) ([]byte, error) { return nil, errFake }}
	smp, err := s.Sample()
	if err == nil {
		t.Fatal("want error")
	}
	if smp.At.IsZero() || smp.CPU.Cores == 0 {
		t.Fatalf("partial sample should keep At and Cores: %+v", smp)
	}
	if smp.Memory.Pressure != PressureNormal {
		t.Fatalf("Pressure = %q", smp.Memory.Pressure)
	}
}

func TestLinuxSamplerFixtures(t *testing.T) {
	files := map[string]string{
		"/proc/meminfo":     meminfoFixture,
		"/proc/loadavg":     "0.52 0.58 0.59 1/1024 12345\n",
		"/proc/uptime":      "3600.5 7200.0\n",
		"/proc/self/mounts": "/dev/root / ext4 rw 0 0\n",
	}
	s := &linuxSampler{readFile: func(p string) ([]byte, error) {
		if f, ok := files[p]; ok {
			return []byte(f), nil
		}
		return nil, errFake
	}}
	smp, err := s.Sample()
	if err != nil {
		t.Fatal(err)
	}
	if smp.Memory.Used != (16303360-10485760)*1024 || smp.CPU.Load1 != 0.52 || smp.Uptime.Seconds() != 3600 {
		t.Fatalf("got %+v", smp)
	}
	if len(smp.Disks) != 1 || smp.Disks[0].Kind != KindSystem || smp.Disks[0].Total == 0 {
		t.Fatalf("disks: %+v", smp.Disks)
	}
}
